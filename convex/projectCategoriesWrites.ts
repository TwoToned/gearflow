import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { requireOrgPermission, resolveActor, type Actor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { assertProjectInOrg } from "./projectLineItems";
import * as enums from "./lib/validators";
import { liveRows, resolveWriteVersionId, versionRows } from "./lib/versionScope";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { checkCategorySubtitle } from "./lib/textLine";

/** Fetch a project by cuid, confirm it's the caller's org. */
async function requireProjectForGuard(ctx: MutationCtx, projectId: string, orgId: string) {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!p || p.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
  return p;
}

/**
 * Native PROJECT-CATEGORY write mutations (Phase 3 browser-direct — replaces the
 * create/update/delete/reorder ProjectCategory server actions in
 * src/server/project-categories.ts). All four gate on `project:manage_line_items`
 * (exact parity with the deleted actions' requirePermission("project","manage_line_items")).
 *
 * These are fully browser-direct with NO server round-trip: the category/group/slot/
 * line-item tables are all Convex-native, so the create-at-end / cascade / reorder that
 * the server actions split across N Convex calls now run as ONE atomic mutation each
 * (serializable across every doc they touch — OCC retries the loser of a write-write
 * race). Standard shape: 4 guards + resolveActor + per-row org re-check on every
 * by_cuid / global-index fetch + atomic writeActivityLog (where the server logActivity'd).
 *
 * The existing `requireService` mirrors in projectCategories.ts (backfill + the
 * deleteAllForProject project-delete cascade) are intentionally UNTOUCHED.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

const NAME_MIN = 1;
const NAME_MAX = 100; // src/lib/validations/project-category.ts

/** Validate a category name (parity with projectCategorySchema: min 1, max 100). */
function assertValidName(name: string) {
  if (name.length < NAME_MIN) throw new ConvexError("Name is required");
  if (name.length > NAME_MAX) throw new ConvexError("Name must be at most 100 characters");
}

// ─── Collaboration colour (deterministic from userId) ────────────────────────
// Inlined from src/lib/collaboration-colors.ts getUserColor so the collab activity
// event written inside updateCategoryNative is byte-identical to the one the server
// action emitted via writeCollabActivityEvent (which derived the colour the same way).
// 12 distinct hues, skipping red/orange (reserved for error/warning semantics).
const COLLAB_COLORS = [
  "#2563eb", "#7c3aed", "#db2777", "#0891b2", "#059669", "#65a30d",
  "#d97706", "#0d9488", "#4f46e5", "#9333ea", "#0284c7", "#16a34a",
] as const;

/** A stored `pricingDisplay` read back with the default applied. Mirrors
 *  `toCategoryPricingDisplay` in src/lib/category-pricing-display.ts — inlined
 *  rather than imported for the same reason `getUserColor` above is: Convex
 *  production modules don't reach across into `src/`. `projectCategoriesPricingDisplay.test.ts`
 *  asserts the two stay byte-identical. */
function storedPricingDisplay(value: unknown): "ITEMISED" | "ROLLUP" {
  return value === "ROLLUP" ? "ROLLUP" : "ITEMISED";
}

function getUserColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

/** Fetch a category by cuid and confirm it belongs to the caller's org (by_cuid is global). */
async function requireCategoryInOrg(ctx: MutationCtx, categoryId: string, orgId: string) {
  const cat = await ctx.db
    .query("projectCategories")
    .withIndex("by_cuid", (q) => q.eq("id", categoryId))
    .first();
  if (!cat || cat.organizationId !== orgId) throw new ConvexError("Category not found");
  return cat;
}

async function logCategoryChange(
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
) {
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

/**
 * Atomic create-at-end: compute max(sortOrder)+1 across the project's categories and
 * insert in one transaction (no read-max-then-insert TOCTOU). Caller supplies the cuid.
 * by_cuid short-circuit keeps it idempotent under a retried/duplicate submit.
 */
export const createCategoryNative = mutation({
  returns: v.object({ id: v.string(), sortOrder: v.number() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    projectId: v.string(),
    name: v.string(),
    // #1221 follow-up (closes Phase 5's Equipment write-side gap) — the
    // version this new category lands on, defaulting to live when absent.
    // Validated against `catProject` (same org + project) by resolveWriteVersionId.
    versionId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { id, orgId, projectId, name, versionId, now, actor: suppliedActor, auditId }) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    assertValidName(name);
    // Client-supplied projectId: prove it's the caller's org before inserting a category
    // that references it (by_cuid/by_projectId are GLOBAL — else a member could attach a
    // category to another org's project).
    await assertProjectInOrg(ctx, projectId, orgId);
    // Creating a category is structural — never gated.
    const catProject = await requireProjectForGuard(ctx, projectId, orgId);
    const targetVersionId = await resolveWriteVersionId(ctx, catProject, versionId);

    // Idempotent: a retried create with the same cuid short-circuits (no dup row,
    // no second audit — the by_cuid index is global so re-check org on a hit).
    const existing = await ctx.db
      .query("projectCategories")
      .withIndex("by_cuid", (q) => q.eq("id", id))
      .first();
    if (existing) {
      if (existing.organizationId !== orgId) throw new ConvexError("Category not found");
      return { id, sortOrder: existing.sortOrder ?? 0 };
    }

    // #1221: org-filter before computing max(sortOrder) within the TARGET
    // version (was LIVE-ONLY, #1228).
    const siblings = (await versionRows(ctx, "projectCategories", targetVersionId)).filter((c) => c.organizationId === orgId);
    const sortOrder = siblings.reduce((m, c) => Math.max(m, c.sortOrder ?? -1), -1) + 1;

    await ctx.db.insert("projectCategories", {
      id,
      organizationId: orgId,
      projectId,
      versionId: targetVersionId,
      lineageId: id,
      name,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });

    await logCategoryChange(ctx, {
      orgId,
      projectId,
      actor,
      auditId,
      now,
      action: "created",
      entityName: name,
      summary: `Created category "${name}"`,
    });

    return { id, sortOrder };
  },
});

/**
 * Patch a category's name / sortOrder / pricing display. Strips organizationId + id
 * (never client-set). When the name changes, ALSO records the collaboration activity
 * event the server action wrote via writeCollabActivityEvent (atomic here instead of
 * a second call).
 *
 * `pricingDisplay` is a DISPLAY + billing-grouping switch, not a money edit: it never
 * changes an amount, only whether the category's members print their own prices or
 * one derived section subtotal. It therefore goes through the same `structural`
 * lifecycle gate the rename/reorder use, not the FINANCIAL unlock-session flow (which
 * exists to guard values, and which no value here moves). It IS client-facing on a
 * quote/invoice, so it is audited like any other category change.
 */
export const updateCategoryNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    name: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    // Category price rollup (src/lib/category-pricing-display.ts). Omitted =
    // leave as-is; "ITEMISED" is written as an explicit value rather than an
    // unset field so switching back is a real, audited edit.
    pricingDisplay: v.optional(enums.CategoryPricingDisplay),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { id, orgId, name, sortOrder, pricingDisplay, now, actor: suppliedActor, auditId }) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    const category = await requireCategoryInOrg(ctx, id, orgId);
    // Rename/reorder/pricingDisplay are all structural — never gated.
    await requireProjectForGuard(ctx, category.projectId, orgId);
    if (name !== undefined) assertValidName(name);

    const patch: {
      name?: string;
      sortOrder?: number;
      pricingDisplay?: "ITEMISED" | "ROLLUP";
      updatedAt: number;
    } = { updatedAt: now };
    if (name !== undefined) patch.name = name;
    if (sortOrder !== undefined) patch.sortOrder = sortOrder;
    if (pricingDisplay !== undefined) patch.pricingDisplay = pricingDisplay;
    await ctx.db.patch(category._id, patch);

    // Parity: the server logged the PRE-patch name (category.name) as entityName +
    // in the summary — replicated verbatim here. A pricing-display change says so
    // explicitly instead: it changes what a client-facing document shows, so
    // "Updated category X" alone would leave no trace of WHAT changed.
    const displayChanged =
      pricingDisplay !== undefined && pricingDisplay !== storedPricingDisplay(category.pricingDisplay);
    await logCategoryChange(ctx, {
      orgId,
      projectId: category.projectId,
      actor,
      auditId,
      now,
      action: "updated",
      entityName: category.name,
      summary: displayChanged
        ? `Updated category "${category.name}" — pricing display ${storedPricingDisplay(category.pricingDisplay)} -> ${pricingDisplay}`
        : `Updated category "${category.name}"`,
      metadata: displayChanged
        ? { pricingDisplay: { from: storedPricingDisplay(category.pricingDisplay), to: pricingDisplay } }
        : undefined,
    });

    // Realtime collaboration feed event (only on a rename) — uses the NEW name,
    // exactly like the server's writeCollabActivityEvent(action: "category_updated").
    if (name !== undefined) {
      await ctx.db.insert("activityEvents", {
        orgId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: category.projectId,
        targetType: "category",
        targetId: id,
        action: "category_updated",
        summary: `renamed a category to "${name}"`,
        createdAt: now,
      });
    }

    return { ok: true };
  },
});

/**
 * Atomic cascade delete of a category. Folds in the line-item null-out the server
 * action did as a separate step, so the whole thing is one transaction:
 *   1. groups = projectGroups by_categoryId (org-filtered)
 *   2. affected top-level lines = projectLineItems where
 *      (groupId ∈ groupIds) OR (categoryId === categoryId && groupId == null), org-filtered
 *   3. clear categoryId + groupId (+ updatedAt) on each affected line
 *   4. for each group: delete its categorySlots (by_projectGroupId) then the group
 *   5. delete the category's categorySlots (by_projectCategoryId)
 *   6. delete the category
 * N = count of affected lines (goes into the audit summary).
 */
export const deleteCategoryNative = mutation({
  returns: v.object({ ok: v.boolean(), movedLineItems: v.number() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { id, orgId, now, actor: suppliedActor, auditId }) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    const category = await requireCategoryInOrg(ctx, id, orgId);
    // Delete is structural — never gated.
    const delCatProject = await requireProjectForGuard(ctx, category.projectId, orgId);

    // 1. Groups in this category (by_categoryId is global — org-filter).
    const groups = (
      await ctx.db
        // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
        .query("projectGroups")
        .withIndex("by_categoryId", (q) => q.eq("categoryId", id))
        .collect()
    ).filter((g) => g.organizationId === orgId);
    const groupIds = new Set(groups.map((g) => g.id));

    // 2. Affected top-level lines. LIVE-ONLY (#1228).
    const affected = (await liveRows(ctx, delCatProject, "projectLineItems")).filter(
      (li) =>
        li.organizationId === orgId &&
        ((li.groupId != null && groupIds.has(li.groupId)) ||
          (li.categoryId === id && li.groupId == null)),
    );

    // 3. Null out categoryId + groupId on each affected line (moves to uncategorized).
    for (const li of affected) {
      await ctx.db.patch(li._id, { categoryId: undefined, groupId: undefined, updatedAt: now });
    }

    // 4. Delete each group's slots then the group itself.
    for (const g of groups) {
      const gslots = await ctx.db
        // VERSION-SCOPE: safe — categorySlots has no versionId of its own — reached only through an already version-scoped parent row (projectCategoryId/projectGroupId/subHireGroupId/lineItemId); see categorySlots' schema.ts comment.
        .query("categorySlots")
        .withIndex("by_projectGroupId", (q) => q.eq("projectGroupId", g.id))
        .collect();
      for (const s of gslots) await ctx.db.delete(s._id);
      await ctx.db.delete(g._id);
    }

    // 5. Delete the category's own slots.
    const catSlots = await ctx.db
      // VERSION-SCOPE: safe — categorySlots has no versionId of its own — reached only through an already version-scoped parent row (projectCategoryId/projectGroupId/subHireGroupId/lineItemId); see categorySlots' schema.ts comment.
      .query("categorySlots")
      .withIndex("by_projectCategoryId", (q) => q.eq("projectCategoryId", id))
      .collect();
    for (const s of catSlots) await ctx.db.delete(s._id);

    // 6. Delete the category.
    await ctx.db.delete(category._id);

    const n = affected.length;
    await logCategoryChange(ctx, {
      orgId,
      projectId: category.projectId,
      actor,
      auditId,
      now,
      action: "deleted",
      entityName: category.name,
      summary: `Deleted category "${category.name}" — ${n} items moved to uncategorized`,
    });

    return { ok: true, movedLineItems: n };
  },
});

/**
 * Atomic reorder: sortOrder = index for each id, in one transaction. Per-id by_cuid
 * fetch + org re-check (by_cuid is global). NO audit — parity with the server reorder,
 * which never called logActivity.
 */
export const reorderCategoriesNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    orderedIds: v.array(v.string()),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, { orgId, orderedIds, now, actor: suppliedActor }) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    await resolveActor(ctx, suppliedActor);

    // Reordering is structural — never gated.
    for (let i = 0; i < orderedIds.length; i++) {
      const doc = await ctx.db
        .query("projectCategories")
        .withIndex("by_cuid", (q) => q.eq("id", orderedIds[i]))
        .first();
      if (doc && doc.organizationId === orgId) {
        await ctx.db.patch(doc._id, { sortOrder: i, updatedAt: now });
      }
    }
    return { ok: true };
  },
});

// ─── Category subtitle (FEATUREDOCS/10 "Category subtitles") ─────────────────
//
// `projectCategories.subtitle` is a short muted line under the category head (Equipment tab, quote / invoice
// section heading). Display only, so structural: never lock-gated, no recalc. ONE write with an exact Undo
// (`recordFieldEdit` / `undoFieldEdit`, ids only): blank clears the field (absent = no subtitle, one representation).

const SUBTITLE_ENTITY = "projectCategory";

export const setCategorySubtitleNative = mutation({
  returns: v.object({ changed: v.boolean(), auditId: v.union(v.string(), v.null()) }),
  args: {
    id: v.string(),
    orgId: v.string(),
    // Blank / null clears it.
    subtitle: v.union(v.string(), v.null()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    const checked = checkCategorySubtitle(a.subtitle);
    if (!checked.ok) throw new ConvexError({ code: "INVALID_SUBTITLE", message: checked.message });
    const category = await requireCategoryInOrg(ctx, a.id, a.orgId);
    await requireProjectForGuard(ctx, category.projectId, a.orgId);
    const diff = diffFields(category, { ...category, subtitle: checked.value ?? undefined }, ["subtitle"]);
    if (!diff) return { changed: false, auditId: null };
    await ctx.db.patch(category._id, { subtitle: checked.value ?? undefined, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId,
      entityType: SUBTITLE_ENTITY,
      entityId: a.id,
      entityName: category.name,
      auditId: a.auditId,
      actor,
      summary: checked.value ? `Set the subtitle of category "${category.name}"` : `Cleared the subtitle of category "${category.name}"`,
      diff,
      now: a.now,
      links: { projectId: category.projectId },
    });
    return { changed: true, auditId: a.auditId };
  },
});

export const undoSetCategorySubtitleNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { id: v.string(), orgId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectCategory");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    const category = await requireCategoryInOrg(ctx, a.id, a.orgId);
    await undoFieldEdit(ctx, {
      orgId: a.orgId,
      entityType: SUBTITLE_ENTITY,
      entityId: a.id,
      entityName: category.name,
      auditId: a.auditId,
      actor,
      now: a.now,
      load: async () => requireCategoryInOrg(ctx, a.id, a.orgId),
      apply: async (doc, plan) => {
        const restored = plan.set.subtitle;
        if (restored !== undefined && typeof restored !== "string") {
          throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
        }
        await ctx.db.patch(doc._id, { subtitle: plan.clear.includes("subtitle") ? undefined : restored, updatedAt: a.now });
      },
    });
    return { ok: true };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Display only (a muted line under the category head), exactly reversible.
  setCategorySubtitleNative: { danger: "low" },
  undoSetCategorySubtitleNative: { danger: "low" },
  createCategoryNative: { danger: "medium" },
  // Cascade-deletes the category's groups + all categorySlots, and un-categorizes
  // every affected line item — delete/archive tier (§9).
  deleteCategoryNative: { danger: "high" },
  reorderCategoriesNative: { danger: "low" },
  updateCategoryNative: { danger: "medium" },
};
