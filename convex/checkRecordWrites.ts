import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { assertNoBlockingCommentsInMutation } from "./lib/blockingCommentsGate";
import { runPredictiveMaintenance, type PmPlanEntry } from "./lib/checkPredictiveMaintenanceCore";
import { runFailIncidentReport, type IncidentPlanEntry } from "./lib/checkIncidentReportCore";
import { completeCheckAndDeprepLineCore, prepItemCore } from "./checkRecordOps";
import { maybeAutoAdvanceProjectStatus, autoAdvanceStatus } from "./lib/projectAutoStatus";
import { checkinItemsCore } from "./warehouseOps";
import * as enums from "./lib/validators";
import { getKitByCuid } from "./lib/kits";
import { assertStrLen } from "./lib/fieldGuards";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import {
  applyCheckCondition,
  loadUndoableAdHocCheck,
  requireNewestCheck,
  requireUntouchedCheckRecords,
  type AdHocCheckDetails,
} from "./lib/adHocCheck";
import { deleteMaintenanceWithLinks, existingMaintenanceIds, requireUntouchedMaintenance } from "./lib/undoMaintenance";
import { assertOwnedCheckPhotos } from "./lib/checkPhotos";

/**
 * Browser-direct CHECK-RECORD writes (Phase 3 — the densest warehouse-check state
 * machine). Replaces the 7 composite writes in src/server/check-records.ts
 * (completeCheckAndDeprep / completeCheckAndPack / completeCheckAndFlag /
 * completeCheckAndStore / saveAdHocCheck / saveKitLevelChecks / saveChildItemChecks).
 *
 * Each mutation folds what was 3 separate round-trips — (1) the check-record insert,
 * (2) the line/unit state transition, (3) the predictive-maintenance create — into
 * ONE atomic Convex mutation. Because ctx.db sees the mutation's own writes, the
 * predictive-maintenance read counts the FAIL record written earlier THIS call (the
 * same inclusion the old post-commit sequence had), and a check that flags +
 * auto-creates maintenance can no longer half-commit.
 *
 * Security bar (exact order): assertWritesEnabled(warehouse) → enforceBrowserWriteLimit
 * → requireOrgPermission(warehouse, <action>) → resolveActor. Then a per-row org
 * re-check on EVERY doc fetched by the GLOBAL by_cuid index (line / asset / bulk / kit /
 * records / maintenance). ConvexError only. writeActivityLog is in-transaction (the
 * verb + entityType match the deleted server action). RBAC per write:
 *   deprep / pack / flag → warehouse:check_out
 *   store               → warehouse:check_in
 *   adHoc               → warehouse:scan
 *   kitLevel / childItem → warehouse:check_out (PREP) | warehouse:check_in (RETURN)
 *
 * PARTIAL-KEEP: the requireService `checkRecordOps` / `checkRecords` / `warehouseOps`
 * mutations stay — int-tests + the ~13 OTHER check-records exports drive them. This
 * file only EXTRACTS `*Core` fns from them (prepItemCore / completeCheckAndDeprepLineCore
 * live in checkRecordOps; checkinItemsCore in warehouseOps).
 *
 * Client mints all ids (each check's recordId, each failed-item's maintenance triple,
 * auditId) + passes `now` (a single stamp) as epoch-ms.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const returnCond = v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING"));
const flagType = v.union(v.literal("FLAGGED_FAULTY"), v.literal("FLAGGED_TT_OVERDUE"));
const checkContextPrepReturn = v.union(v.literal("PREP"), v.literal("RETURN"));
/** The ad-hoc check's three condition words' values (D50; `convex/lib/assetCondition.ts`). */
const checkCondition = v.union(v.literal("GOOD"), v.literal("FAIR"), v.literal("DAMAGED"));

/** One submitted check + its client-minted record id. */
const checkArg = v.object({
  recordId: v.string(),
  checkItemId: v.string(),
  result: enums.CheckResult,
  value: v.optional(v.string()),
  notes: v.optional(v.string()),
  photos: v.optional(v.array(v.string())),
});
type CheckArg = {
  recordId: string;
  checkItemId: string;
  result: "PASS" | "FAIL" | "NOTES_ONLY";
  value?: string;
  notes?: string;
  photos?: string[];
};

/** One client-minted maintenance-id bundle per DISTINCT failed check item id. */
const pmEntryArg = v.object({
  checkItemId: v.string(),
  maintenanceId: v.string(),
  maintenanceLinkId: v.string(),
  auditId: v.string(),
});

/** One client-minted maintenance-id bundle per DISTINCT failed check item id,
 * for the IMMEDIATE incident-report record (distinct ids from pmEntryArg's
 * predictive-maintenance bundle — see checkIncidentReportCore.ts). */
const incidentEntryArg = v.object({
  checkItemId: v.string(),
  maintenanceId: v.string(),
  maintenanceLinkId: v.string(),
  auditId: v.string(),
});

// ─── boundary FK/org validators (by_cuid is GLOBAL — must org-re-check) ──────────

/** Fetch a line, org- + project-scoped. Returns the doc (groupId / assetId / bulkAssetId). */
async function requireLineInProject(
  ctx: MutationCtx,
  lineItemId: string,
  orgId: string,
  projectId: string,
): Promise<Doc<"projectLineItems">> {
  const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineItemId)).unique();
  if (!l || l.organizationId !== orgId || l.projectId !== projectId) {
    throw new ConvexError("Line item not found in project");
  }
  return l;
}

/** Fetch a line, org-scoped only (parity: saveChildItemChecks validates org, not project). */
async function requireLineInOrg(ctx: MutationCtx, lineItemId: string, orgId: string): Promise<Doc<"projectLineItems">> {
  const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineItemId)).unique();
  if (!l || l.organizationId !== orgId) throw new ConvexError("Line item not found");
  return l;
}

async function requireAssetDoc(ctx: MutationCtx, assetId: string, orgId: string): Promise<Doc<"assets">> {
  const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).unique();
  if (!a || a.organizationId !== orgId) throw new ConvexError("Asset not found");
  return a;
}

async function assertAssetInOrg(ctx: MutationCtx, assetId: string, orgId: string): Promise<void> {
  await requireAssetDoc(ctx, assetId, orgId);
}

async function assertBulkAssetInOrg(ctx: MutationCtx, bulkAssetId: string, orgId: string): Promise<void> {
  const b = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bulkAssetId)).unique();
  if (!b || b.organizationId !== orgId) throw new ConvexError("Bulk asset not found");
}

async function assertKitInOrg(ctx: MutationCtx, kitId: string, orgId: string): Promise<void> {
  const k = await getKitByCuid(ctx, kitId);
  if (!k || k.organizationId !== orgId) throw new ConvexError("Kit not found");
}

/**
 * Mirrors `checkRecordSchema`'s (src/lib/validations/check-item.ts) `notes` bound —
 * `v.optional(v.string())` only enforces type, not the 2000-char business constraint.
 * None of the check-record hooks (src/hooks/use-check-record-writes.ts) actually run
 * `checkRecordSchema.parse()` before calling these mutations (it's imported only for
 * its TS type), so this is the ONLY enforcement point, not a redundant mirror
 * (R-8.6.2). Applied once here rather than duplicated across all 7 mutation handlers,
 * since every one of them routes its `checks` through `insertCheckRecords`.
 */
function assertCheckRecordsFields(checks: CheckArg[]): void {
  for (const c of checks) {
    assertStrLen(c.notes, "notes", { max: 2000 });
  }
}

/**
 * Insert the submitted check records at their client-minted ids (idempotent per
 * cuid). Port of `saveCheckRecords` + `checkRecords.createManyIfMissing`:
 *   • label/type snapshots come from the org's check items (Convex — CheckItem is
 *     Convex-only since Phase B). A submitted check whose item isn't in the org
 *     rejects (matches the server's "Check item … not found").
 *   • dup-guard on by_cuid (GLOBAL): a record id owned by ANOTHER org is rejected
 *     (the recurring cross-tenant class); a same-org id is an idempotent retry → skip.
 */
async function insertCheckRecords(
  ctx: MutationCtx,
  a: {
    orgId: string;
    context: "PREP" | "RETURN" | "AD_HOC";
    lineItemId?: string;
    assetId?: string;
    bulkAssetId?: string;
    kitId?: string;
    checks: CheckArg[];
    performedById: string;
    now: number;
  },
): Promise<string[]> {
  if (a.checks.length === 0) return [];
  assertCheckRecordsFields(a.checks);
  const inserted: string[] = [];
  const wanted = new Set(a.checks.map((c) => c.checkItemId));
  const orgCheckItems = await ctx.db
    .query("checkItems")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)) // r9.8-ok: bounded per-org config/catalog set — see docs/exceptions.md R-8.3.3
    .collect();
  const itemMap = new Map(
    orgCheckItems.filter((ci) => wanted.has(ci.id)).map((ci) => [ci.id, { label: ci.label, type: ci.type ?? "PASS_FAIL" }]),
  );

  for (const check of a.checks) {
    const dup = await ctx.db.query("checkRecords").withIndex("by_cuid", (q) => q.eq("id", check.recordId)).unique();
    if (dup) {
      if (dup.organizationId !== a.orgId) throw new ConvexError("Check record id collision");
      continue; // same-org idempotent retry
    }
    const ci = itemMap.get(check.checkItemId);
    if (!ci) throw new ConvexError(`Check item ${check.checkItemId} not found`);
    await ctx.db.insert("checkRecords", {
      id: check.recordId,
      organizationId: a.orgId,
      context: a.context,
      ...(a.lineItemId ? { lineItemId: a.lineItemId } : {}),
      ...(a.assetId ? { assetId: a.assetId } : {}),
      ...(a.bulkAssetId ? { bulkAssetId: a.bulkAssetId } : {}),
      ...(a.kitId ? { kitId: a.kitId } : {}),
      checkItemId: check.checkItemId,
      checkItemLabelSnapshot: ci.label,
      checkItemTypeSnapshot: ci.type,
      result: check.result,
      ...(check.value ? { value: check.value } : {}),
      ...(check.notes ? { notes: check.notes } : {}),
      ...(check.photos && check.photos.length ? { photos: check.photos } : {}),
      performedById: a.performedById,
      performedAt: a.now,
    });
    inserted.push(check.recordId);
  }
  // Only the rows THIS call inserted (a same-org idempotent retry is skipped above) —
  // the ad-hoc check's Undo deletes exactly these.
  return inserted;
}

// ─── completeCheckAndDeprep (parity: completeCheckAndDeprep) ─── warehouse:check_out
export const completeCheckAndDeprep = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    lineItemId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    checks: v.array(checkArg),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_out");
    const actor = await resolveActor(ctx, a.actor);

    const line = await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);

    const resolvedAssetId = a.assetId || line.assetId || "";
    const resolvedBulkAssetId = a.bulkAssetId || line.bulkAssetId || undefined;
    // Validate the RESOLVED ids (client id OR the line fallback) — the reused cores
    // scope/patch by the resolved asset with no org check of their own.
    if (resolvedAssetId) await assertAssetInOrg(ctx, resolvedAssetId, a.orgId);
    if (resolvedBulkAssetId) await assertBulkAssetInOrg(ctx, resolvedBulkAssetId, a.orgId);

    // 1. RETURN-context check records.
    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: "RETURN", lineItemId: a.lineItemId,
      assetId: resolvedAssetId || undefined, bulkAssetId: resolvedBulkAssetId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // 2. Reset line prepStatus PENDING + scoped ACCESSORY child cascade (re-validates
    //    RETURNED status + PACKED/PENDING prepStatus). NO predictive maintenance.
    await completeCheckAndDeprepLineCore(ctx, {
      organizationId: a.orgId, projectId: a.projectId, lineItemId: a.lineItemId,
      ...(resolvedAssetId ? { resolvedAssetId } : {}), now: a.now,
    });

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "asset",
      entityId: a.lineItemId, entityName: "Line item", userId: actor.userId, userName: actor.userName,
      summary: "Deprep return check complete — item returned to inventory",
      projectId: a.projectId, ...(resolvedAssetId ? { assetId: resolvedAssetId } : {}), createdAt: a.now,
    });

    return { success: true as const };
  },
});

// ─── completeCheckAndPack (parity: completeCheckAndPack) ─── warehouse:check_out
export const completeCheckAndPack = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    lineItemId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    containerId: v.optional(v.union(v.string(), v.null())),
    prepContainer: v.optional(v.union(v.string(), v.null())),
    includeAccessoryIds: v.optional(v.array(v.string())),
    /** The packer confirmed taking a kit's serialised unit onto this line (the server guards still decide). */
    borrowFromKit: v.optional(v.boolean()),
    checks: v.array(checkArg),
    maintenancePlan: v.array(pmEntryArg),
    incidentPlan: v.array(incidentEntryArg),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_out");
    const actor = await resolveActor(ctx, a.actor);

    const line = await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);

    // Blocking-comment gate BEFORE the transition (parity: assertNoBlockingComments
    // scoped to this line + its group).
    await assertNoBlockingCommentsInMutation(ctx, a.orgId, a.projectId, {
      lineItemId: a.lineItemId, groupId: line.groupId, actionLabel: "complete the check & pack",
    });

    const resolvedAssetId = a.assetId || line.assetId || "";
    const resolvedBulkAssetId = a.bulkAssetId || line.bulkAssetId || undefined;
    // Validate the RESOLVED ids (client id OR the line fallback) — the reused cores
    // scope/patch by the resolved asset with no org check of their own.
    if (resolvedAssetId) await assertAssetInOrg(ctx, resolvedAssetId, a.orgId);
    if (resolvedBulkAssetId) await assertBulkAssetInOrg(ctx, resolvedBulkAssetId, a.orgId);

    // 1. PREP-context check records.
    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: "PREP", lineItemId: a.lineItemId,
      assetId: resolvedAssetId || undefined, bulkAssetId: resolvedBulkAssetId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // 2. Prep — create/mark the unit (matches the server's prepItem call: assetId only,
    //    bulk derived from the line when no serialised asset).
    await prepItemCore(ctx, {
      organizationId: a.orgId, projectId: a.projectId, lineItemId: a.lineItemId,
      ...(a.assetId ? { assetId: a.assetId } : {}),
      containerId: a.containerId,
      prepContainer: a.prepContainer ?? undefined,
      ...(a.includeAccessoryIds ? { includeAccessoryIds: a.includeAccessoryIds } : {}),
      ...(a.borrowFromKit ? { borrowFromKit: true } : {}),
    });

    // 3. Predictive maintenance on FAIL (atomic — no swallow).
    await runFailPredictiveMaintenance(ctx, a.orgId, actor, resolvedAssetId, a.checks, a.maintenancePlan, a.now);

    // 4. Immediate incident report on FAIL (additional to the predictive trigger).
    await runFailIncidentReportForChecks(ctx, a.orgId, actor, resolvedAssetId, a.projectId, a.lineItemId, a.checks, a.incidentPlan, a.now);

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "asset",
      entityId: resolvedAssetId || a.lineItemId, entityName: `Line item ${a.lineItemId}`,
      userId: actor.userId, userName: actor.userName, summary: "Completed checks and prepped item",
      projectId: a.projectId, ...(resolvedAssetId ? { assetId: resolvedAssetId } : {}), createdAt: a.now,
    });

    // #1160 — first pack on a CONFIRMED job moves it to PREPPING. Returned so the
    // warehouse screen can say so instead of the status silently changing under it.
    const autoStatus = autoAdvanceStatus(
      await maybeAutoAdvanceProjectStatus(ctx, {
        orgId: a.orgId, projectId: a.projectId, trigger: "PREP_STARTED", actor, now: a.now,
      }),
    );

    return { success: true as const, autoStatus };
  },
});

// ─── completeCheckAndFlag (parity: completeCheckAndFlag) ─── warehouse:check_out
export const completeCheckAndFlag = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    lineItemId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    flagType,
    checks: v.array(checkArg),
    maintenancePlan: v.array(pmEntryArg),
    incidentPlan: v.array(incidentEntryArg),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_out");
    const actor = await resolveActor(ctx, a.actor);

    const line = await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);

    const resolvedAssetId = a.assetId || line.assetId || "";
    const resolvedBulkAssetId = a.bulkAssetId || line.bulkAssetId || undefined;
    // Validate the RESOLVED ids (client id OR the line fallback) — the reused cores
    // scope/patch by the resolved asset with no org check of their own.
    if (resolvedAssetId) await assertAssetInOrg(ctx, resolvedAssetId, a.orgId);
    if (resolvedBulkAssetId) await assertBulkAssetInOrg(ctx, resolvedBulkAssetId, a.orgId);

    // 1. PREP-context check records.
    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: "PREP", lineItemId: a.lineItemId,
      assetId: resolvedAssetId || undefined, bulkAssetId: resolvedBulkAssetId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // 2. Flag the line (inline patch — the line was org-checked above).
    await ctx.db.patch(line._id, { prepStatus: a.flagType, updatedAt: a.now });

    // 3. Predictive maintenance on FAIL.
    await runFailPredictiveMaintenance(ctx, a.orgId, actor, resolvedAssetId, a.checks, a.maintenancePlan, a.now);

    // 4. Immediate incident report on FAIL — this is the primary FAIL path (flag),
    //    so it's the main site this trigger fires from in practice.
    await runFailIncidentReportForChecks(ctx, a.orgId, actor, resolvedAssetId, a.projectId, a.lineItemId, a.checks, a.incidentPlan, a.now);

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "asset",
      entityId: resolvedAssetId || a.lineItemId, entityName: `Line item ${a.lineItemId}`,
      userId: actor.userId, userName: actor.userName,
      summary: `Flagged item as ${a.flagType === "FLAGGED_FAULTY" ? "faulty" : "T&T overdue"}`,
      projectId: a.projectId, ...(resolvedAssetId ? { assetId: resolvedAssetId } : {}), createdAt: a.now,
    });

    return { success: true as const };
  },
});

// ─── completeCheckAndStore (parity: completeCheckAndStore) ─── warehouse:check_in
export const completeCheckAndStore = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    lineItemId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    condition: returnCond,
    notes: v.optional(v.string()),
    checks: v.array(checkArg),
    maintenancePlan: v.array(pmEntryArg),
    incidentPlan: v.array(incidentEntryArg),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_in");
    const actor = await resolveActor(ctx, a.actor);
    // Mirrors completeCheckAndStoreSchema's `notes` bound (src/lib/validations/check-item.ts)
    // — same rationale as assertCheckRecordsFields above, this is the only enforcement point.
    assertStrLen(a.notes, "notes", { max: 2000 });

    const line = await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);

    const resolvedAssetId = a.assetId || line.assetId || "";
    const resolvedBulkAssetId = a.bulkAssetId || line.bulkAssetId || undefined;
    // checkinItemsCore → returnLineUnits → setAssetStatus patches the RESOLVED asset
    // (falling back to line.assetId) with no org check of its own. Validate the resolved
    // ids here so a line carrying a foreign asset/bulk ref can't flip another org's status.
    if (resolvedAssetId) await assertAssetInOrg(ctx, resolvedAssetId, a.orgId);
    if (resolvedBulkAssetId) await assertBulkAssetInOrg(ctx, resolvedBulkAssetId, a.orgId);

    // 1. RETURN-context check records.
    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: "RETURN", lineItemId: a.lineItemId,
      assetId: resolvedAssetId || undefined, bulkAssetId: resolvedBulkAssetId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // 2. Return via the canonical check-in core (returnLineUnits + rollup + accessory
    //    cascade + scan log + asset status). Matches the server: assetId only, quantity 1.
    await checkinItemsCore(ctx, {
      organizationId: a.orgId, projectId: a.projectId, userId: actor.userId,
      items: [{
        lineItemId: a.lineItemId,
        ...(a.assetId ? { assetId: a.assetId } : {}),
        returnCondition: a.condition, quantity: 1,
        ...(a.notes ? { notes: a.notes } : {}),
      }],
      now: a.now,
    });

    // 3. Predictive maintenance on FAIL.
    await runFailPredictiveMaintenance(ctx, a.orgId, actor, resolvedAssetId, a.checks, a.maintenancePlan, a.now);

    // 4. Immediate incident report on FAIL.
    await runFailIncidentReportForChecks(ctx, a.orgId, actor, resolvedAssetId, a.projectId, a.lineItemId, a.checks, a.incidentPlan, a.now);

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "CHECK_IN", entityType: "asset",
      entityId: resolvedAssetId || a.lineItemId, entityName: `Line item ${a.lineItemId}`,
      userId: actor.userId, userName: actor.userName,
      summary: `Completed check and stored item (condition: ${a.condition})`,
      projectId: a.projectId, ...(resolvedAssetId ? { assetId: resolvedAssetId } : {}), createdAt: a.now,
    });

    return { success: true as const };
  },
});

// ─── saveAdHocCheck (parity: saveAdHocCheck) ─── warehouse:scan
//
// Phase 16 (D50): an ad-hoc check also records the asset's CONDITION (Good / Worn /
// Damaged — `convex/lib/assetCondition.ts`), forced to Damaged by any FAIL whatever
// the caller sent, and written only when the word changes. Its own audit row's
// `details` (server-written, same transaction) is the "before" snapshot the exact Undo
// below reads (overseer Q2): the condition before/after and exactly the check records
// and maintenance records THIS call created.
/** The most form-level photos one check carries (the form's picker caps at the same number). */
const MAX_FORM_PHOTOS = 10;

function assertFormPhotoCount(photos: string[] | undefined): void {
  if ((photos?.length ?? 0) > MAX_FORM_PHOTOS) throw new ConvexError(`A check can carry at most ${MAX_FORM_PHOTOS} photos`);
}

/** The check form's own notes and photos, kept on the audit row's `details` (absent when empty). */
function formExtras(notes: string | undefined, photos: string[] | undefined): { notes?: string; photos?: string[] } {
  return { ...(notes ? { notes } : {}), ...(photos?.length ? { photos } : {}) };
}

export const saveAdHocCheck = mutation({
  args: {
    orgId: v.string(),
    assetId: v.string(),
    bulkAssetId: v.optional(v.string()),
    checks: v.array(checkArg),
    maintenancePlan: v.array(pmEntryArg),
    incidentPlan: v.array(incidentEntryArg),
    /** D50: the condition word's value. Omitted = record no condition (unless a FAIL forces Damaged). */
    condition: v.optional(checkCondition),
    /** Check-level notes (Q8) — kept on this check's audit row, shown in the asset's activity. */
    notes: v.optional(v.string()),
    /** The check form's own Photos (not tied to one item): kept on this check's audit row beside the notes. */
    photos: v.optional(v.array(v.string())),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "scan");
    const actor = await resolveActor(ctx, a.actor);
    assertStrLen(a.notes, "notes", { max: 2000 });
    assertFormPhotoCount(a.photos);

    const asset = await requireAssetDoc(ctx, a.assetId, a.orgId);
    if (a.bulkAssetId) await assertBulkAssetInOrg(ctx, a.bulkAssetId, a.orgId);
    // Every photo must be this actor's fresh check-photo upload in this org, so a check can
    // never point at someone else's file (review B1). The Undo never deletes a file.
    await assertOwnedCheckPhotos(ctx, { orgId: a.orgId, actorUserId: actor.userId, serverNow: Date.now(), checks: [...a.checks, { photos: a.photos }] });

    // Which plan ids already name a row BEFORE the cores run — anything that exists
    // afterwards and didn't before is a record this save created (PM can dedup-skip).
    const planIds = [...a.maintenancePlan, ...a.incidentPlan].map((e) => e.maintenanceId);
    const preExisting = await existingMaintenanceIds(ctx, planIds);

    // 1. AD_HOC check records (no line item, no state transition).
    const recordIds = await insertCheckRecords(ctx, {
      orgId: a.orgId, context: "AD_HOC", assetId: a.assetId,
      ...(a.bulkAssetId ? { bulkAssetId: a.bulkAssetId } : {}),
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // 2. Predictive maintenance on FAIL.
    await runFailPredictiveMaintenance(ctx, a.orgId, actor, a.assetId, a.checks, a.maintenancePlan, a.now);

    // 3. Immediate incident report on FAIL (no project/line item — ad-hoc check).
    await runFailIncidentReportForChecks(ctx, a.orgId, actor, a.assetId, undefined, undefined, a.checks, a.incidentPlan, a.now);

    const createdMaintenanceIds = (await existingMaintenanceIds(ctx, planIds, a.orgId)).filter((id) => !preExisting.includes(id));

    // 4. Condition (D50) — server authority: any FAIL forces DAMAGED.
    const condition = await applyCheckCondition(ctx, {
      asset, chosen: a.condition, anyFail: a.checks.some((c) => c.result === "FAIL"),
      orgId: a.orgId, actor, auditId: a.auditId, now: a.now,
    });

    const details: AdHocCheckDetails = {
      kind: "adHocCheck", assetId: a.assetId, ...condition, recordIds, createdMaintenanceIds,
      // The SERVER clock (Date.now() is fine in a mutation): the Undo window is measured on it.
      serverSavedAt: Date.now(),
      ...formExtras(a.notes, a.photos),
    };
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "CREATE", entityType: "checkRecord",
      entityId: a.checks[0]?.recordId || a.assetId, entityName: "Ad-hoc check on asset",
      userId: actor.userId, userName: actor.userName,
      summary: `Performed ad-hoc check (${a.checks.length} items)`,
      details, assetId: a.assetId, createdAt: a.now,
    });

    return { success: true as const, recordIds, auditId: a.auditId, condition: condition.conditionAfter };
  },
});

// ─── undoAdHocCheckNative ─── warehouse:scan (Phase 16, overseer Q2/Q9/Q13)
//
// The EXACT reverse of one `saveAdHocCheck`, for the Scan page's single Undo closure
// (toast + Last scans row). Takes only ids: everything it restores comes from the
// forward save's own server-written audit row, never from the caller. Refuses as a
// whole — changing nothing — outside the 10-minute server-clock window, when the asset
// was checked again since (its newest check record isn't this save's), its condition
// moved since, any check record is gone, any maintenance record it opened has been
// touched, it was already undone, or a different user saved it. Otherwise deletes
// exactly that save's check records and the maintenance records (+ asset links) it
// created, restores the condition exactly (unsetting it when it was absent) and appends
// an UNDO activity row; audit rows themselves are append-only (R-8.11.4). It NEVER
// deletes a stored file (overseer ruling 2026-11-24): the photos stay where they are,
// and the Scan page puts them back on the restored draft (`convex/lib/checkPhotos.ts`).
export const undoAdHocCheckNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    forwardAuditId: v.string(),
    auditId: v.string(),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "scan");
    const actor = await resolveActor(ctx, a.actor);

    const { forward, details } = await loadUndoableAdHocCheck(ctx, {
      orgId: a.orgId, forwardAuditId: a.forwardAuditId, actorUserId: actor.userId, serverNow: Date.now(),
    });
    const asset = await requireAssetDoc(ctx, details.assetId, a.orgId);
    if ((asset.condition ?? null) !== details.conditionAfter) throw new ConvexError("The asset's condition changed since: this check can't be undone");
    if (details.conditionChanged && asset.updatedAt !== forward.createdAt) throw new ConvexError("The asset was edited since: this check can't be undone");
    await requireNewestCheck(ctx, a.orgId, details);
    const records = await requireUntouchedCheckRecords(ctx, a.orgId, details);
    const maintenance = await requireUntouchedMaintenance(ctx, a.orgId, details.createdMaintenanceIds, forward.createdAt);

    for (const r of records) await ctx.db.delete(r._id);
    for (const m of maintenance) await deleteMaintenanceWithLinks(ctx, m);
    if (details.conditionChanged) {
      await ctx.db.patch(asset._id, { condition: details.conditionBefore ?? undefined, updatedAt: details.updatedAtBefore ?? undefined });
    }

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UNDO", entityType: "checkRecord",
      entityId: forward.entityId, entityName: forward.entityName, userId: actor.userId, userName: actor.userName,
      summary: `Undid ad-hoc check (${records.length} items)`,
      details: { undoOf: forward.id }, assetId: details.assetId, createdAt: a.now,
    });
    return { ok: true };
  },
});

// ─── saveKitLevelChecks (parity: saveKitLevelChecks) ─── check_out (PREP) | check_in (RETURN)
// No state transition (deploy/return handled elsewhere), NO predictive maintenance, NO audit.
export const saveKitLevelChecks = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    kitId: v.string(),
    lineItemId: v.string(),
    context: checkContextPrepReturn,
    checks: v.array(checkArg),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", a.context === "PREP" ? "check_out" : "check_in");
    const actor = await resolveActor(ctx, a.actor);

    // The check record carries kitId + lineItemId — org-check both (cross-tenant guard).
    await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);
    await assertKitInOrg(ctx, a.kitId, a.orgId);

    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: a.context, lineItemId: a.lineItemId, kitId: a.kitId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    return { success: true as const };
  },
});

// ─── saveChildItemChecks (parity: saveChildItemChecks) ─── check_out (PREP) | check_in (RETURN)
// No state transition (checkout/checkin handled elsewhere), NO audit. Predictive
// maintenance runs on FAIL (parity).
export const saveChildItemChecks = mutation({
  args: {
    orgId: v.string(),
    projectId: v.string(),
    lineItemId: v.string(),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    context: checkContextPrepReturn,
    checks: v.array(checkArg),
    maintenancePlan: v.array(pmEntryArg),
    incidentPlan: v.array(incidentEntryArg),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", a.context === "PREP" ? "check_out" : "check_in");
    const actor = await resolveActor(ctx, a.actor);

    // Parity: the server validates ORG only for the child line (kit children carry the
    // same projectId, so this is safe; matching the server avoids a false rejection).
    const line = await requireLineInOrg(ctx, a.lineItemId, a.orgId);
    if (a.assetId) await assertAssetInOrg(ctx, a.assetId, a.orgId);
    if (a.bulkAssetId) await assertBulkAssetInOrg(ctx, a.bulkAssetId, a.orgId);

    const resolvedAssetId = a.assetId || line.assetId || "";
    const resolvedBulkAssetId = a.bulkAssetId || line.bulkAssetId || undefined;

    await insertCheckRecords(ctx, {
      orgId: a.orgId, context: a.context, lineItemId: a.lineItemId,
      assetId: resolvedAssetId || undefined, bulkAssetId: resolvedBulkAssetId,
      checks: a.checks, performedById: actor.userId, now: a.now,
    });

    // Predictive maintenance + immediate incident report on FAIL (only when a
    // specific asset resolved).
    if (resolvedAssetId) {
      await runFailPredictiveMaintenance(ctx, a.orgId, actor, resolvedAssetId, a.checks, a.maintenancePlan, a.now);
      await runFailIncidentReportForChecks(ctx, a.orgId, actor, resolvedAssetId, a.projectId, a.lineItemId, a.checks, a.incidentPlan, a.now);
    }

    return { success: true as const };
  },
});

/**
 * Shared predictive-maintenance trigger: filter the submitted checks to FAILs, pair
 * each distinct failed check item id with its client-minted maintenance triple, and
 * run the core. A no-op when there are no fails or no resolved asset.
 */
async function runFailPredictiveMaintenance(
  ctx: MutationCtx,
  orgId: string,
  actor: { userId: string; userName: string },
  assetId: string,
  checks: CheckArg[],
  plan: PmPlanEntry[],
  now: number,
): Promise<void> {
  if (!assetId) return;
  const failed = new Set(checks.filter((c) => c.result === "FAIL").map((c) => c.checkItemId));
  if (failed.size === 0) return;
  // EVERY distinct failed check item MUST carry a client-minted maintenance plan entry.
  // Deriving `failed` server-side (from the submitted checks) and requiring a matching
  // entry stops a caller from silently disabling mandatory predictive maintenance by
  // omitting the plan — the ids are client-minted for determinism, but WHICH items get
  // a PM chance is authoritative here, not client-controlled.
  const planByItem = new Map(plan.map((e) => [e.checkItemId, e]));
  const entries: PmPlanEntry[] = [];
  for (const checkItemId of failed) {
    const entry = planByItem.get(checkItemId);
    if (!entry) {
      throw new ConvexError("Missing maintenance plan entry for failed check item: " + checkItemId);
    }
    entries.push(entry);
  }
  await runPredictiveMaintenance(ctx, {
    orgId, userId: actor.userId, userName: actor.userName, assetId, plan: entries, now,
  });
}

/**
 * Shared IMMEDIATE incident-report trigger (checkIncidentReportCore.ts) — same
 * "every distinct failed item MUST carry a client-minted entry" contract as
 * runFailPredictiveMaintenance above, using a separate incidentPlan (distinct ids;
 * the two triggers create two distinct maintenance records per FAIL).
 */
async function runFailIncidentReportForChecks(
  ctx: MutationCtx,
  orgId: string,
  actor: { userId: string; userName: string },
  assetId: string,
  projectId: string | undefined,
  lineItemId: string | undefined,
  checks: CheckArg[],
  plan: IncidentPlanEntry[],
  now: number,
): Promise<void> {
  if (!assetId) return;
  const failed = new Set(checks.filter((c) => c.result === "FAIL").map((c) => c.checkItemId));
  if (failed.size === 0) return;
  const planByItem = new Map(plan.map((e) => [e.checkItemId, e]));
  const entries: IncidentPlanEntry[] = [];
  for (const checkItemId of failed) {
    const entry = planByItem.get(checkItemId);
    if (!entry) {
      throw new ConvexError("Missing incident plan entry for failed check item: " + checkItemId);
    }
    entries.push(entry);
  }
  await runFailIncidentReport(ctx, {
    orgId, userId: actor.userId, userName: actor.userName, assetId, projectId, lineItemId,
    checks, plan: entries, now,
  });
}

// See docs/designs/api-mcp-reimplementation.md §9 for the classification rubric.
// deprep/pack/flag/store all drive a real warehouse state transition on physical
// stock (return-to-inventory, staging for dispatch, quarantine-as-faulty, or
// check-in) on top of recording the check — `high`, not the `medium` an ordinary
// "complete a check" op would be. saveAdHocCheck records a check with no line/kit
// state transition (just possible predictive-maintenance/incident side effects) —
// `medium`.
export const agentOps: AgentOpsAnnotations = {
  completeCheckAndDeprep: { danger: "high" }, // resets prepStatus, returns item to inventory
  completeCheckAndPack: { danger: "high" }, // preps/stages the physical unit for dispatch
  completeCheckAndFlag: { danger: "high" }, // quarantines the asset (faulty / T&T overdue)
  completeCheckAndStore: { danger: "high" }, // check-in: physical stock re-enters the warehouse
  saveAdHocCheck: { danger: "medium" },
  // Deletes check records and the maintenance records the save opened, and rewrites the
  // asset's condition: a delete, so "high" (overseer Q13).
  undoAdHocCheckNative: { danger: "high" },
};
