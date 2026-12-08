import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor, type Actor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { recalcProjectTotals } from "./lib/recalc";
import { guardPlacement, settlePlacement, type PlacementResult } from "./lib/internalLineRead";
import { isInternalFlag } from "./lib/internalLine";
import { computeGroupSuggestedPrice } from "./lib/suggestedPrice";
import { assertPricingUnlocked, afterLockAuditMetadata, defaultsToZeroOnInsert, pricedUnderLockOnInsert } from "./lib/projectLocks";
import { assertStrLen } from "./lib/fieldGuards";
import * as enums from "./lib/validators";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { upsertSlotForLineItem } from "./categorySlotsWrites";
import { resolveVersionId, resolveWriteVersionId, versionRows } from "./lib/versionScope";

/**
 * Native PROJECT-GROUP write mutations (Phase 3 browser-direct — replaces the
 * create/update/updatePrice/delete/reorder/move ProjectGroup server actions in
 * src/server/project-groups.ts). All gate on `project:manage_line_items` (exact
 * parity with the deleted actions' requirePermission("project","manage_line_items")).
 *
 * These are RECALC-COUPLED + money-adjacent: every write that changes booked
 * revenue folds the in-mutation recalcProjectTotals (byte-for-byte the server's
 * recalculateProjectTotals) into the SAME transaction, so a project's totals are
 * always consistent with its groups/lines. The org default tax rate lives in
 * Postgres (no Convex mirror writer) — read inline from the orgSettings mirror.
 *
 * The requireService mirrors in projectGroups.ts (backfill + create/update/reorder/
 * deleteCascade still called by not-yet-converted category-slots/line-items/projects)
 * are intentionally UNTOUCHED.
 *
 * Suggested-price recompute is the shared computeGroupSuggestedPrice port (equipment
 * bundle only). Dropped the two dead accept* actions (acceptSuggestedPrice /
 * acceptAllSuggestedPrices had no live consumers).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

// ─── Validation (parity with src/lib/validations/project-group.ts) ───────────
const TITLE_MIN = 1;
const TITLE_MAX = 200;
const DESC_MAX = 2000;

function assertValidTitle(title: string) {
  if (title.length < TITLE_MIN) throw new ConvexError("Title is required");
  if (title.length > TITLE_MAX) throw new ConvexError("Title must be at most 200 characters");
}
function assertValidDescription(description: string | undefined) {
  if (description != null && description.length > DESC_MAX) {
    throw new ConvexError("Description must be at most 2000 characters");
  }
}
function assertValidQuantity(quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new ConvexError("Quantity must be an integer of at least 1");
  }
}
function assertValidPrice(price: number) {
  // Number.isFinite first — NaN/Infinity both pass `< 0` and then poison recalcProjectTotals
  // (groupRevenue += num(price) * qty → project.total = NaN). Browser-direct bypasses Zod.
  if (!Number.isFinite(price) || price < 0) throw new ConvexError("Price must be a finite number ≥ 0");
}
function assertValidDiscount(discount: number) {
  // Same anti-poisoning guard as assertValidPrice, plus the upper bound
  // src/lib/validations/project-group.ts / line-item.ts discountField enforces.
  if (!Number.isFinite(discount) || discount < 0 || discount > 999999.99) {
    throw new ConvexError("Discount must be a finite number between 0 and 999999.99");
  }
}

// ─── Collaboration colour (deterministic from userId) ────────────────────────
// Inlined from src/lib/collaboration-colors.ts getUserColor (same as
// projectCategoriesWrites.ts) so the collab event this file writes is
// byte-identical to the one the server action emitted via writeCollabActivityEvent.
const COLLAB_COLORS = [
  "#2563eb", "#7c3aed", "#db2777", "#0891b2", "#059669", "#65a30d",
  "#d97706", "#0d9488", "#4f46e5", "#9333ea", "#0284c7", "#16a34a",
] as const;
function getUserColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

// ─── Shared fetch helpers (by_cuid + by_projectId are GLOBAL — org re-check) ──

/** Fetch a group by cuid, confirm it's the caller's org. */
async function requireGroupInOrg(ctx: MutationCtx, groupId: string, orgId: string): Promise<Doc<"projectGroups">> {
  const g = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", groupId)).first();
  if (!g || g.organizationId !== orgId) throw new ConvexError("Group not found");
  return g;
}

/** Fetch a project by cuid, confirm it's the caller's org (org-filter — recalc/
 *  suggested-price sweep by projectId with no org filter, so a foreign project
 *  here would corrupt another org's data). Returns null when absent. */
async function getProjectInOrg(
  ctx: MutationCtx,
  projectId: string,
  orgId: string,
  cache: Map<string, Doc<"projects"> | null>,
): Promise<Doc<"projects"> | null> {
  const cached = cache.get(projectId);
  if (cached !== undefined) return cached;
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  const resolved = p && p.organizationId === orgId ? p : null;
  cache.set(projectId, resolved);
  return resolved;
}

/** Confirm a category cuid is the caller's org (by_cuid is global). Returns the doc. */
async function requireCategoryInOrg(ctx: MutationCtx, categoryId: string, orgId: string): Promise<Doc<"projectCategories">> {
  const c = await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", categoryId)).first();
  if (!c || c.organizationId !== orgId) throw new ConvexError("Category not found");
  return c;
}

/**
 * Validate the caller-supplied MOVE/create destination references. A target group or
 * category must belong to the caller's org (by_cuid is global — no org filter) AND resolve
 * to a single project; the caller can't assign a foreign-tenant or cross-project reference
 * onto a line/group. Returns the destination projectId (null when both targets are null =
 * moving to top-level standalone). Callers additionally assert it matches the row's project.
 */
async function resolveDestinationProject(
  ctx: MutationCtx,
  orgId: string,
  targetGroupId: string | null | undefined,
  targetCategoryId: string | null | undefined,
): Promise<string | null> {
  let projectId: string | null = null;
  if (targetGroupId != null) {
    const g = await requireGroupInOrg(ctx, targetGroupId, orgId);
    projectId = g.projectId;
  }
  if (targetCategoryId != null) {
    const c = await requireCategoryInOrg(ctx, targetCategoryId, orgId);
    if (projectId != null && c.projectId !== projectId) {
      throw new ConvexError("Target group and category are in different projects");
    }
    projectId = c.projectId;
  }
  return projectId;
}

/** Org default tax rate from the orgSettings mirror (Postgres-authoritative). */
async function orgDefaultTaxRate(ctx: MutationCtx, orgId: string): Promise<number | null> {
  const row = await ctx.db
    .query("orgSettings")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId))
    .first();
  return row?.defaultTaxRate ?? null;
}

/**
 * Recompute + persist a group's suggested price by id (org-checked). Prices
 * from the PROJECT's rentalStartDate/rentalEndDate via the shared
 * computeGroupSuggestedPrice best-price-capped derivation (#943) — no more
 * group-level rentalPeriod/rentalQuantity override (retired). No-op if the
 * group is gone / cross-org.
 */
async function recomputeGroupSuggestedById(
  ctx: MutationCtx,
  groupId: string,
  orgId: string,
  projectCache: Map<string, Doc<"projects"> | null>,
  now: number,
): Promise<void> {
  const group = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", groupId)).first();
  if (!group || group.organizationId !== orgId) return;
  const project = await getProjectInOrg(ctx, group.projectId, orgId, projectCache);
  const suggested = await computeGroupSuggestedPrice(ctx, {
    projectId: group.projectId,
    groupId,
    orgId,
    rentalStartDate: project?.rentalStartDate ?? undefined,
    rentalEndDate: project?.rentalEndDate ?? undefined,
  });
  await ctx.db.patch(group._id, { suggestedPrice: suggested, updatedAt: now });
}

async function logGroupChange(
  ctx: MutationCtx,
  args: {
    orgId: string;
    projectId: string;
    actor: Actor;
    auditId: string;
    now: number;
    action: string;
    entityName: string;
    summary: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await writeActivityLog(ctx, {
    id: args.auditId,
    organizationId: args.orgId,
    action: args.action,
    entityType: "project",
    entityId: args.projectId,
    projectId: args.projectId,
    entityName: args.entityName,
    userId: args.actor.userId,
    userName: args.actor.userName,
    summary: args.summary,
    metadata: args.metadata,
    createdAt: args.now,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// createGroupNative — atomic create-at-end within the (projectId, categoryId)
// bucket: max(sortOrder)+1, org-filtered. suggestedPrice:0. NO recalc (a fresh
// empty group books no revenue). Parity: createProjectGroup.
// ─────────────────────────────────────────────────────────────────────────────
export const createGroupNative = mutation({
  returns: v.object({ id: v.string(), sortOrder: v.number() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    projectId: v.string(),
    categoryId: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    price: v.optional(v.number()),
    discount: v.optional(v.number()),
    // #1012 — entry shape of the discount above ($ off vs % of `price × quantity`).
    // Display only; `discount` stays the resolved flat dollar amount.
    discountMode: v.optional(enums.DiscountMode),
    // #1221 follow-up (closes Phase 5's Equipment write-side gap) — the
    // version this new group lands on, defaulting to live when absent.
    // Validated against `project` (same org + project) by resolveWriteVersionId.
    versionId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    // The client supplies projectId + categoryId; verify both are the caller's org (and
    // the category is in that project) — else a member could hang a group off another
    // org's/project's id, a cross-tenant dangling reference.
    const project = await getProjectInOrg(ctx, a.projectId, a.orgId, new Map());
    if (!project) throw new ConvexError("Project not found");
    const targetVersionId = await resolveWriteVersionId(ctx, project, a.versionId);

    // Creating is structural — never gated (#1230: only a MONEY write against
    // the LIVE version's already-set price is gated). While pricing is locked,
    // a new group still defaults to $0/unpriced instead of any auto-price.
    // #1221: never gated for a non-live target version.
    // A group in an INTERNAL category is Internal by inheritance: it holds no price at all (the category's
    // verdict is what matters, so no per-add lock stamp either).
    // (A non-throwing peek: the category's own validation below keeps its original order.)
    const peekCat = a.categoryId != null ? await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", a.categoryId!)).first() : null;
    const inInternalCategory = !!peekCat && peekCat.organizationId === a.orgId && peekCat.projectId === a.projectId && isInternalFlag(peekCat.internal);
    if (inInternalCategory) {
      a.price = undefined;
      a.discount = undefined;
      a.discountMode = undefined;
    }
    const defaultToZero = !inInternalCategory && defaultsToZeroOnInsert(project, targetVersionId);
    if (defaultToZero) {
      a.price = undefined;
      a.discount = undefined;
      a.discountMode = undefined; // #1012: no amount, no entry shape
    }

    assertValidTitle(a.title);
    assertValidDescription(a.description);
    const quantity = a.quantity ?? 1;
    assertValidQuantity(quantity);
    if (a.price != null) assertValidPrice(a.price);
    if (a.discount != null) assertValidDiscount(a.discount);

    if (a.categoryId != null) {
      const cat = await requireCategoryInOrg(ctx, a.categoryId, a.orgId);
      if (cat.projectId !== a.projectId) throw new ConvexError("Category not found");
    }

    // Idempotent: a retried create with the same cuid short-circuits (no dup row,
    // no second audit — by_cuid is global + non-unique so re-check org on a hit).
    const existing = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (existing) {
      if (existing.organizationId !== a.orgId) throw new ConvexError("Group not found");
      return { id: a.id, sortOrder: existing.sortOrder ?? 0 };
    }

    // #1221: max(sortOrder)+1 within the (TARGET version, category) bucket
    // (was LIVE-ONLY, #1228) — null category is its own bucket.
    const bucket = a.categoryId ?? null;
    const siblings = (await versionRows(ctx, "projectGroups", targetVersionId)).filter(
      (g) => g.organizationId === a.orgId && (g.categoryId ?? null) === bucket,
    );
    const sortOrder = siblings.reduce((m, g) => Math.max(m, g.sortOrder ?? -1), -1) + 1;

    // Capture the inserted _id (patch THIS directly if ever needed — never re-query
    // the global cuid to mutate a doc we just inserted).
    await ctx.db.insert("projectGroups", {
      id: a.id,
      organizationId: a.orgId,
      projectId: a.projectId,
      versionId: targetVersionId,
      lineageId: a.id,
      categoryId: a.categoryId || undefined,
      title: a.title,
      description: a.description || undefined,
      quantity,
      price: a.price != null ? a.price : undefined,
      discount: a.discount != null ? a.discount : undefined,
      discountMode: a.discount != null ? a.discountMode : undefined,
      // Record the ACTUAL cause of a $0/unset price at create time, so the
      // Unpriced badge stops inferring it from "currently locked" (see the
      // schema comment on `pricedUnderLock`).
      pricedUnderLock: pricedUnderLockOnInsert(defaultToZero),
      suggestedPrice: 0,
      sortOrder,
      createdAt: a.now,
      updatedAt: a.now,
    });

    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: a.projectId,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "created",
      entityName: a.title,
      summary: `Created group "${a.title}"`,
      metadata: afterLockAuditMetadata(defaultToZero),
    });

    return { id: a.id, sortOrder };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// updateGroupNative — patch title/description/quantity/sortOrder, then recalc
// project totals. Collab `group_updated` UNLESS only sortOrder changed. Audit uses
// the PRE-patch title. Parity: updateProjectGroup.
//
// #943: group-level rentalPeriod/rentalQuantity retired — suggestedPrice is now
// derived purely from the PROJECT's rentalStartDate/rentalEndDate (best-price
// capped, convex/lib/billingDerivation.ts), so nothing on this mutation can
// make it stale anymore. It's recomputed when a line is added/merged into the
// group (recomputeGroupSuggestedNative in lineItemWrites.ts) and when the
// project's rental dates change (recalcAutoPricedLinesNative — the "stale
// price" recalculate flow).
// ─────────────────────────────────────────────────────────────────────────────
export const updateGroupNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    sortOrder: v.optional(v.number()),
    xeroAccountCode: v.optional(v.string()),
    xeroTaxType: v.optional(v.string()),
    // Category price rollup, per-item reveal — prints this group's collapsed
    // bundle price on client-facing documents even inside a `ROLLUP` category.
    // Structural, not financial: it moves no amount, it only decides whether an
    // amount the group already has is printed. See
    // src/lib/category-pricing-display.ts.
    revealPriceInRollup: v.optional(v.boolean()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    const group = await requireGroupInOrg(ctx, a.id, a.orgId);

    // #1230: this mutation's only fields are title/description/quantity/
    // sortOrder/xero*/revealPriceInRollup — all structural (revealPriceInRollup
    // moves no amount, it only decides whether an amount the group already has
    // is printed — see src/lib/category-pricing-display.ts). Never gated.
    const groupProject = await getProjectInOrg(ctx, group.projectId, a.orgId, new Map());
    if (!groupProject) throw new ConvexError("Project not found");

    if (a.title !== undefined) assertValidTitle(a.title);
    if (a.description !== undefined) assertValidDescription(a.description || undefined);
    if (a.quantity !== undefined) assertValidQuantity(Number(a.quantity));
    assertStrLen(a.xeroAccountCode, "xeroAccountCode", { max: 50 });
    assertStrLen(a.xeroTaxType, "xeroTaxType", { max: 50 });

    // Patch semantics mirror the server: "" / falsy clears the optional field.
    const patch: Record<string, unknown> = { updatedAt: a.now };
    if (a.title !== undefined) patch.title = a.title;
    if (a.description !== undefined) patch.description = a.description || undefined;
    if (a.quantity !== undefined) patch.quantity = Number(a.quantity);
    if (a.sortOrder !== undefined) patch.sortOrder = Number(a.sortOrder);
    if (a.xeroAccountCode !== undefined) patch.xeroAccountCode = a.xeroAccountCode || undefined;
    if (a.xeroTaxType !== undefined) patch.xeroTaxType = a.xeroTaxType || undefined;
    // `false` is stored as an ABSENT field (the default reading), so "hidden"
    // has exactly one representation — same rule patchNative applies to the
    // line-item flag.
    if (a.revealPriceInRollup !== undefined) {
      patch.revealPriceInRollup = a.revealPriceInRollup || undefined;
    }
    await ctx.db.patch(group._id, patch);

    // Audit uses the PRE-patch title (parity with the server action).
    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: group.projectId,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "updated",
      entityName: group.title,
      summary: `Updated group "${group.title}"`,
    });

    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, group.projectId, a.orgId, taxRate, a.now);

    // Collab feed — skip pure drag-reorders (sortOrder-only). Fire when any
    // provided domain field other than sortOrder changed.
    const providedNonSortOrder =
      a.title !== undefined ||
      a.description !== undefined ||
      a.quantity !== undefined ||
      a.xeroAccountCode !== undefined ||
      a.xeroTaxType !== undefined;
    if (providedNonSortOrder) {
      await ctx.db.insert("activityEvents", {
        orgId: a.orgId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: group.projectId,
        targetType: "group",
        targetId: a.id,
        action: "group_updated",
        summary: `updated group "${group.title}"`,
        createdAt: a.now,
      });
    }

    return { ok: true };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// updateGroupPriceNative — set a group's flat price, then recalc project totals.
// Parity: updateGroupPrice.
// ─────────────────────────────────────────────────────────────────────────────
export const updateGroupPriceNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    price: v.number(),
    // Optional — omit to leave the existing discount untouched; pass 0/undefined
    // via the caller's "clear" convention (client always sends a resolved number
    // or leaves the arg out entirely, mirroring how discount already works for
    // patchNative on line items).
    discount: v.optional(v.number()),
    // #1012 — entry shape of the discount above. Only meaningful when `discount`
    // is also supplied; omitted alongside an omitted discount ("leave untouched").
    discountMode: v.optional(enums.DiscountMode),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    assertValidPrice(a.price);
    if (a.discount != null) assertValidDiscount(a.discount);
    const group = await requireGroupInOrg(ctx, a.id, a.orgId);

    // #1230: a group's flat price/discount is a MONEY write — gated by
    // `pricingLocked` on the LIVE version only (a non-live version's own
    // group is always writable regardless of the flag).
    const priceProject = await getProjectInOrg(ctx, group.projectId, a.orgId, new Map());
    if (!priceProject) throw new ConvexError("Project not found");
    assertPricingUnlocked(priceProject, group.versionId);

    // Reaching here means the guard passed (pricing isn't locked, or this is a
    // non-live version) — a deliberate price set, never `defaultToZero`.
    // Clears any stale `pricedUnderLock` from an earlier locked add — the
    // price is no longer a lock artifact once a human has explicitly set it.
    const patch: Record<string, unknown> = { price: a.price, pricedUnderLock: false, updatedAt: a.now };
    if (a.discount !== undefined) {
      patch.discount = a.discount;
      // #1012: the mode is written with the amount it describes — a discount set
      // back to 0 (or with no mode supplied) drops the stale mode rather than
      // leaving the previous entry shape hanging off a different number.
      patch.discountMode = a.discount > 0 ? a.discountMode : undefined;
    }
    await ctx.db.patch(group._id, patch);

    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: group.projectId,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "updated",
      entityName: group.title,
      summary: `Set price on group "${group.title}" to $${a.price.toFixed(2)}`,
    });

    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, group.projectId, a.orgId, taxRate, a.now);

    return { ok: true };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// deleteGroupNative — NULL-OUT groupId on every child line (preserve categoryId →
// items go standalone-in-category), delete the group's categorySlots, delete the
// group, then recalc. Parity: deleteProjectGroup. N = lines moved (in the audit).
// ─────────────────────────────────────────────────────────────────────────────
export const deleteGroupNative = mutation({
  returns: v.object({ ok: v.boolean(), movedLineItems: v.number() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    const group = await requireGroupInOrg(ctx, a.id, a.orgId);
    const deleteGroupProject = await getProjectInOrg(ctx, group.projectId, a.orgId, new Map());
    if (!deleteGroupProject) throw new ConvexError("Project not found");
    // Delete is structural — never gated.

    // Lines in this group — in the GROUP'S OWN version, not necessarily the live
    // one: deleting a group while working in a non-live version must release that
    // version's lines, or they keep a dangling groupId (hidden in the equipment tab,
    // yet resurfacing on the quote as ungrouped items). Clear groupId only (keep
    // categoryId so items land standalone in the same category).
    const lines = (await versionRows(ctx, "projectLineItems", resolveVersionId(deleteGroupProject, group.versionId))).filter(
      (li) => li.organizationId === a.orgId && li.groupId === a.id,
    );
    for (const li of lines) {
      await ctx.db.patch(li._id, { groupId: undefined, updatedAt: a.now });
    }

    // Cascade: the group's category slots, then the group itself.
    const slots = await ctx.db
      // VERSION-SCOPE: safe — categorySlots has no versionId of its own — reached only through an already version-scoped parent row (projectCategoryId/projectGroupId/subHireGroupId/lineItemId); see categorySlots' schema.ts comment.
      .query("categorySlots")
      .withIndex("by_projectGroupId", (q) => q.eq("projectGroupId", a.id))
      .collect();
    for (const s of slots) await ctx.db.delete(s._id);
    await ctx.db.delete(group._id);

    const n = lines.length;
    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: group.projectId,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "deleted",
      entityName: group.title,
      summary: `Deleted group "${group.title}" — ${n} items moved to standalone`,
    });

    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, group.projectId, a.orgId, taxRate, a.now);

    return { ok: true, movedLineItems: n };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// reorderGroupsNative — sortOrder = index per id, per-id by_cuid org re-check,
// patch by _id. NO recalc, NO audit (parity: reorderProjectGroups never logged).
// ─────────────────────────────────────────────────────────────────────────────
export const reorderGroupsNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    orderedIds: v.array(v.string()),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    await resolveActor(ctx, a.actor);

    // Reordering is structural (sortOrder-only, no money touched) — never gated.
    for (let i = 0; i < a.orderedIds.length; i++) {
      const doc = await ctx.db
        .query("projectGroups")
        .withIndex("by_cuid", (q) => q.eq("id", a.orderedIds[i]))
        .first();
      if (doc && doc.organizationId === a.orgId) {
        await ctx.db.patch(doc._id, { sortOrder: i, updatedAt: a.now });
      }
    }
    return { ok: true };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// moveLineItemNative (single) — move one line to a group/category (null clears the
// field). Sub-hire write-back: persist the placement back onto the originating
// sub-hire group/item's target* fields (generateSubHireLineItems reads ONLY those,
// so without this the manual move is silently reverted on the next regenerate).
// Recompute suggested price for BOTH the old and target groups, then recalc.
// Parity: moveLineItemToGroup.
// ─────────────────────────────────────────────────────────────────────────────
export const moveLineItemNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    lineItemId: v.string(),
    orgId: v.string(),
    targetGroupId: v.union(v.string(), v.null()),
    targetCategoryId: v.union(v.string(), v.null()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.lineItemId)).first();
    if (!line || line.organizationId !== a.orgId) throw new ConvexError("Line item not found");

    const moveProject = await getProjectInOrg(ctx, line.projectId, a.orgId, new Map());
    if (!moveProject) throw new ConvexError("Project not found");
    // Moving a line between groups/categories is structural — never gated.

    // Validate the destination refs are the caller's org + THIS line's project (no
    // cross-tenant / cross-project dangling reference).
    const destProject = await resolveDestinationProject(ctx, a.orgId, a.targetGroupId, a.targetCategoryId);
    if (destProject != null && destProject !== line.projectId) {
      throw new ConvexError("Target is in a different project");
    }

    const oldGroupId = line.groupId ?? null;

    // Internal lines: the move may flip the line's verdict (refused by the Internal section / the pricing lock).
    const placement = await guardPlacement(ctx, {
      orgId: a.orgId, projectId: line.projectId, versionId: line.versionId,
      edit: { lines: [{ line, categoryId: a.targetCategoryId, groupId: a.targetGroupId }] },
    });

    // Apply the move: groupId + categoryId, null → clear (undefined removes the field).
    await ctx.db.patch(line._id, {
      groupId: a.targetGroupId != null ? a.targetGroupId : undefined,
      categoryId: a.targetCategoryId != null ? a.targetCategoryId : undefined,
      updatedAt: a.now,
    });

    // A line item only occupies a categorySlot while it's a STANDALONE
    // top-level member of a category (shares the combined groups+line-items
    // order there) — landing inside a group, or leaving every category,
    // clears any existing slot instead. See upsertSlotForLineItem's doc
    // comment (categorySlotsWrites.ts).
    await upsertSlotForLineItem(
      ctx,
      a.lineItemId,
      a.targetGroupId == null ? a.targetCategoryId : null,
      createId(),
      a.now,
    );

    // ── Sub-hire write-back (mirrors moveSubHireGroupToCategory) ───────────────
    // The sub-hire group/item tables carry no organizationId — re-check org via the
    // parent subHire (which does), so a doctored line can't cross-tenant-write.
    const subHireGroupId = line.subHireGroupId ?? null;
    const subHireItemId = line.subHireItemId ?? null;
    if (subHireGroupId) {
      const shg = await ctx.db.query("subHireGroups").withIndex("by_cuid", (q) => q.eq("id", subHireGroupId)).first();
      if (!shg) throw new ConvexError("Sub-hire group not found");
      const parent = await ctx.db.query("subHires").withIndex("by_cuid", (q) => q.eq("id", shg.subHireId)).first();
      if (!parent || parent.organizationId !== a.orgId) throw new ConvexError("Sub-hire group not found");
      await ctx.db.patch(shg._id, {
        targetGroupId: a.targetGroupId != null ? a.targetGroupId : undefined,
        targetCategoryId: a.targetCategoryId != null ? a.targetCategoryId : undefined,
      });
    } else if (subHireItemId) {
      const shi = await ctx.db.query("subHireItems").withIndex("by_cuid", (q) => q.eq("id", subHireItemId)).first();
      if (!shi) throw new ConvexError("Sub-hire item not found");
      const parent = await ctx.db.query("subHires").withIndex("by_cuid", (q) => q.eq("id", shi.subHireId)).first();
      if (!parent || parent.organizationId !== a.orgId) throw new ConvexError("Sub-hire item not found");
      await ctx.db.patch(shi._id, {
        targetGroupId: a.targetGroupId != null ? a.targetGroupId : undefined,
        targetCategoryId: a.targetCategoryId != null ? a.targetCategoryId : undefined,
      });
    }

    await settlePlacement(ctx, placement, a.now);

    // Recompute suggested price for BOTH the old and the target group.
    const projectCache = new Map<string, Doc<"projects"> | null>();
    if (oldGroupId) await recomputeGroupSuggestedById(ctx, oldGroupId, a.orgId, projectCache, a.now);
    if (a.targetGroupId) await recomputeGroupSuggestedById(ctx, a.targetGroupId, a.orgId, projectCache, a.now);

    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: line.projectId,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "updated",
      entityName: line.description ?? "Line item",
      summary: `Moved line item to ${a.targetGroupId ? "group" : "standalone"}`,
    });

    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, line.projectId, a.orgId, taxRate, a.now);

    return { ok: true };
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// moveLineItemsNative (bulk) — move many lines to the same destination. SKIP
// isKitChild lines. NO sub-hire write-back (asymmetry vs the single move — the
// server bulk path deliberately omitted it). Recompute suggested price for every
// distinct source group + the destination, then recalc EACH affected project once
// (a bulk selection can span projects). Parity: moveLineItemsToGroup.
// ─────────────────────────────────────────────────────────────────────────────
export const moveLineItemsNative = mutation({
  returns: v.object({ moved: v.number(), skipped: v.number() }),
  args: {
    lineItemIds: v.array(v.string()),
    orgId: v.string(),
    targetGroupId: v.union(v.string(), v.null()),
    targetCategoryId: v.union(v.string(), v.null()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectGroup");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    // Validate the destination refs are the caller's org (+ resolve their project) once.
    // A line whose project doesn't match the destination is skipped (can't move a line
    // into another project's group — a cross-project dangling reference).
    const destProject = await resolveDestinationProject(ctx, a.orgId, a.targetGroupId, a.targetCategoryId);

    const affectedGroupIds = new Set<string>();
    const affectedProjectIds = new Set<string>();
    let skipped = 0;
    let moved = 0;

    // Moving lines between groups/categories is structural — never gated.
    const eligible: Doc<"projectLineItems">[] = [];
    for (const id of a.lineItemIds) {
      const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      // Missing / cross-org rows are skipped (parity with listByIdsForOrg dropping them).
      if (!line || line.organizationId !== a.orgId) {
        skipped++;
        continue;
      }
      if (line.isKitChild) {
        skipped++;
        continue;
      }
      if (destProject != null && line.projectId !== destProject) {
        skipped++;
        continue;
      }
      eligible.push(line);
    }

    // Internal lines: the move may flip verdicts (refused by an Internal section / the pricing lock), checked per
    // version BEFORE any write.
    const byVersion = new Map<string, Doc<"projectLineItems">[]>();
    for (const line of eligible) {
      const key = `${line.projectId}|${line.versionId ?? ""}`;
      byVersion.set(key, [...(byVersion.get(key) ?? []), line]);
    }
    const placements: PlacementResult[] = [];
    for (const group of byVersion.values()) {
      placements.push(await guardPlacement(ctx, {
        orgId: a.orgId, projectId: group[0].projectId, versionId: group[0].versionId,
        edit: { lines: group.map((line) => ({ line, categoryId: a.targetCategoryId, groupId: a.targetGroupId })) },
      }));
    }

    for (const line of eligible) {
      const id = line.id;
      if (line.groupId) affectedGroupIds.add(line.groupId);
      await ctx.db.patch(line._id, {
        groupId: a.targetGroupId != null ? a.targetGroupId : undefined,
        categoryId: a.targetCategoryId != null ? a.targetCategoryId : undefined,
        updatedAt: a.now,
      });
      // Same slot bookkeeping as the single-item move above — a bulk move
      // out of a category (or into a group) must not leave a stale slot
      // behind pointing at the old category.
      await upsertSlotForLineItem(
        ctx,
        id,
        a.targetGroupId == null ? a.targetCategoryId : null,
        createId(),
        a.now,
      );
      affectedProjectIds.add(line.projectId);
      moved++;
    }

    if (moved === 0) return { moved: 0, skipped };
    for (const p of placements) await settlePlacement(ctx, p, a.now);

    if (a.targetGroupId) affectedGroupIds.add(a.targetGroupId);

    // Refresh suggested price for every touched group (sources + destination).
    const projectCache = new Map<string, Doc<"projects"> | null>();
    for (const gid of affectedGroupIds) {
      await recomputeGroupSuggestedById(ctx, gid, a.orgId, projectCache, a.now);
    }

    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    for (const pid of affectedProjectIds) {
      await recalcProjectTotals(ctx, pid, a.orgId, taxRate, a.now);
    }

    const firstProject = affectedProjectIds.values().next().value ?? a.lineItemIds[0];
    await logGroupChange(ctx, {
      orgId: a.orgId,
      projectId: firstProject,
      actor,
      auditId: a.auditId,
      now: a.now,
      action: "updated",
      entityName: `${moved} line item${moved === 1 ? "" : "s"}`,
      summary: `Moved ${moved} line item${moved === 1 ? "" : "s"} to ${a.targetGroupId ? "group" : "standalone"}`,
    });

    return { moved, skipped };
  },
});

/** Phase 4 danger classification (docs/designs/api-mcp-reimplementation.md §9). */
export const agentOps: AgentOpsAnnotations = {
  createGroupNative: { danger: "medium" },
  // Delete = high (§9), even though its lines are only unlinked, not deleted.
  deleteGroupNative: { danger: "high" },
  moveLineItemNative: { danger: "medium" },
  moveLineItemsNative: { danger: "medium" },
  reorderGroupsNative: { danger: "low" },
  updateGroupNative: { danger: "medium" },
  updateGroupPriceNative: { danger: "medium" },
};
