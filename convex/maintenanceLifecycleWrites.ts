import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { assertBulkSizeOk } from "./lib/rateLimiter";
import { assertNumRange } from "./lib/fieldGuards";
import { MAX_MAINTENANCE_MONEY } from "./lib/maintenanceCost";
import { canSeeJobCost } from "./lib/crewPayVisibility";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { sameValue, undoMarkerId, type FieldValue } from "./lib/fieldEditUndo";
import { isOpenMaintenance } from "./lib/maintenanceOpen";
import { loadMaintenanceRecord, maintenanceWritePrelude } from "./lib/maintenanceRecordAccess";
import * as enums from "./lib/validators";
import { applyAssetDispositions, existingLinks, holdAssets } from "./maintenanceWrites";

/**
 * Complete and Reopen a maintenance job (UX Phase 14, 14b-3, §9n.3). Both are VERBS on the record, not an edit of
 * its fields:
 *
 *  - **Complete** writes the outcome (result, completed date, labour, next due), then applies a per-asset
 *    disposition: the server DEFAULTS each asset from the result (Fail keeps it out of service, anything else
 *    returns it to service) and the caller may override any of them (Retire is terminal). Cost is never written:
 *    it is derived (parts + labour, `lib/maintenanceCost.ts`); `labour` is the one stored number.
 *  - **Reopen** moves a COMPLETED job back to In progress, clearing the completion, and puts the assets it released
 *    back on hold.
 *
 * Both leave ONE audit row holding the record's before/after fields AND exactly the assets the write moved
 * (status before and after). `undoNative` takes ids only and reverses that row, refusing as a whole, changing
 * nothing, unless it is the author, inside the 10-minute server-clock window, the first Undo, and the record and
 * every moved asset are still exactly as the write left them. Retiring an asset is terminal: that Complete is not
 * undoable (`undoable: false`, the toast offers no Undo).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const RECORD_FIELDS = ["status", "result", "completedDate", "cost", "nextDueDate"] as const;

type Fields = Record<string, FieldValue>;
interface AssetChange {
  assetId: string;
  statusBefore: string | null;
  updatedAtBefore: number | null;
  statusAfter: string | null;
  updatedAtAfter: number | null;
}
interface LifecycleDetails {
  op: "complete" | "reopen" | "start" | "qa" | "cancel";
  before: Fields;
  after: Fields;
  /** The record's `updatedAt` after the write: any later write to the record moves it. */
  stamp: number;
  assets: AssetChange[];
  undoable: boolean;
  serverSavedAt: number;
  authorId: string;
}

const statusOf = (r: { status?: string | null }) => r.status ?? "SCHEDULED";
const fieldsOf = (r: Record<string, unknown>): Fields => Object.fromEntries(RECORD_FIELDS.map((f) => [f, (r[f] ?? null) as FieldValue]));
const refuse = (code: string, message: string) => new ConvexError({ code, message });

type AssetState = { status: string | null; updatedAt: number | null };

async function readAssets(ctx: MutationCtx, orgId: string, ids: string[]): Promise<Map<string, AssetState>> {
  const out = new Map<string, AssetState>();
  for (const id of ids) {
    const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (a && a.organizationId === orgId) out.set(id, { status: a.status ?? null, updatedAt: a.updatedAt ?? null });
  }
  return out;
}

/** The assets whose status or stamp the write moved. */
function changedAssets(before: Map<string, AssetState>, after: Map<string, AssetState>): AssetChange[] {
  const out: AssetChange[] = [];
  for (const [assetId, b] of before) {
    const n = after.get(assetId);
    if (!n || (n.status === b.status && n.updatedAt === b.updatedAt)) continue;
    out.push({ assetId, statusBefore: b.status, updatedAtBefore: b.updatedAt, statusAfter: n.status, updatedAtAfter: n.updatedAt });
  }
  return out;
}

type Disposition = "RETURN_TO_SERVICE" | "KEEP_OUT_OF_SERVICE" | "RETIRE";

/** Every linked asset gets a disposition: the caller's choice, else the default the result implies. A named asset that is not linked is refused. */
function resolveDispositions(assetIds: string[], given: { assetId: string; disposition: Disposition }[], result: string): { assetId: string; disposition: Disposition }[] {
  const linked = new Set(assetIds);
  const chosen = new Map<string, Disposition>();
  for (const d of given) {
    if (!linked.has(d.assetId)) throw refuse("INVALID_FIELD", "That asset is not on this job.");
    chosen.set(d.assetId, d.disposition);
  }
  const fallback: Disposition = result === "FAIL" ? "KEEP_OUT_OF_SERVICE" : "RETURN_TO_SERVICE";
  return assetIds.map((assetId) => ({ assetId, disposition: chosen.get(assetId) ?? fallback }));
}

async function recordLifecycle(
  ctx: MutationCtx,
  a: { rec: Doc<"maintenanceRecords">; actor: { userId: string; userName: string }; auditId: string; now: number; summary: string; d: Omit<LifecycleDetails, "serverSavedAt" | "authorId"> },
): Promise<void> {
  await assertAuditIdFree(ctx, a.auditId);
  const details: LifecycleDetails = { ...a.d, serverSavedAt: Date.now(), authorId: a.actor.userId };
  await writeActivityLog(ctx, {
    id: a.auditId, organizationId: a.rec.organizationId, action: "UPDATE", entityType: "maintenance", entityId: a.rec.id, entityName: a.rec.title,
    userId: a.actor.userId, userName: a.actor.userName, summary: a.summary, details: { lifecycle: details }, createdAt: a.now,
  });
}

const nullableNumber = v.optional(v.union(v.number(), v.null()));

// ─── complete ────────────────────────────────────────────────────────────────
/** The distinct assets a job holds (its LINK rows; check-off progress rows are not holds). */
async function linkedAssetIds(ctx: MutationCtx, recordId: string): Promise<string[]> {
  const links = await existingLinks(ctx, recordId);
  return [...new Set(links.map((l) => l.assetId).filter((x): x is string => x != null))];
}

/** A doc with its `undefined` fields dropped (an absent field and an `undefined` one are the same state). */
function withoutUndefined<T extends Record<string, unknown>>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([, val]) => val !== undefined)) as T;
}

/**
 * What a completion writes on the record: the outcome, plus labour only for a caller who sees job cost (absent
 * leaves it, `null` clears it) and next due (absent leaves it, `null` clears it).
 */
function completionPatch(a: { result: string; completedDate: number; now: number; labour?: number | null; nextDueDate?: number | null }, seesCost: boolean): Record<string, unknown> {
  const patch: Record<string, unknown> = { status: "COMPLETED", result: a.result, completedDate: a.completedDate, updatedAt: a.now };
  if (a.labour !== undefined && seesCost) patch.cost = a.labour ?? undefined;
  if (a.nextDueDate !== undefined) patch.nextDueDate = a.nextDueDate ?? undefined;
  return patch;
}

export const completeNative = mutation({
  returns: v.object({ id: v.string(), undoable: v.boolean() }),
  args: {
    orgId: v.string(),
    id: v.string(),
    result: enums.MaintenanceResult,
    completedDate: v.number(),
    /** The stored labour: absent leaves it, `null` clears it (blank is not $0). Ignored for a caller who cannot see job cost. */
    labour: nullableNumber,
    /** Absent leaves it, `null` clears it. */
    nextDueDate: nullableNumber,
    dispositions: v.optional(v.array(v.object({ assetId: v.string(), disposition: enums.MaintenanceAssetDisposition }))),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    return await completeRecord(ctx, a, actor);
  },
});

interface CompleteArgs {
  orgId: string; id: string; result: string; completedDate: number; labour?: number | null; nextDueDate?: number | null;
  dispositions?: { assetId: string; disposition: Disposition }[]; auditId: string; now: number;
}

/** The ONE completion (shared by `completeNative` and the bulk `bulkCompleteNative`): outcome, dispositions, one audit row holding what it moved. */
async function completeRecord(ctx: MutationCtx, a: CompleteArgs, actor: { userId: string; userName: string }): Promise<{ id: string; undoable: boolean }> {
  const rec = await loadMaintenanceRecord(ctx, a.orgId, a.id);
  if (!isOpenMaintenance(statusOf(rec))) throw refuse("NOT_OPEN", "Only an open job can be completed.");
  assertNumRange(a.completedDate, "completed date", {});
  assertNumRange(a.labour ?? undefined, "labour", { min: 0, max: MAX_MAINTENANCE_MONEY });
  assertNumRange(a.nextDueDate ?? undefined, "next due", {});

  const assetIds = await linkedAssetIds(ctx, a.id);
  const dispositions = resolveDispositions(assetIds, a.dispositions ?? [], a.result);
  const before = await readAssets(ctx, a.orgId, assetIds);
  await applyAssetDispositions(ctx, a.orgId, dispositions, a.id, a.now, actor, a.auditId);
  const assets = changedAssets(before, await readAssets(ctx, a.orgId, assetIds));

  const patch = completionPatch(a, await canSeeJobCost(ctx, a.orgId));
  await ctx.db.patch(rec._id, patch);
  const after = withoutUndefined({ ...rec, ...patch });
  const undoable = !dispositions.some((d) => d.disposition === "RETIRE");
  await recordLifecycle(ctx, {
    rec, actor, auditId: a.auditId, now: a.now, summary: `Completed maintenance record: ${rec.title}`,
    d: { op: "complete", before: fieldsOf(rec), after: fieldsOf(after), stamp: a.now, assets, undoable },
  });
  return { id: a.id, undoable };
}

const MAX_BULK_COMPLETE = 100;

/**
 * Bulk `Mark done n` (the asset page's Maintenance tab): the SAME completion as `completeNative` for each open job, with
 * the DEFAULT disposition its result implies (Fail keeps the asset out of service, anything else returns it) and no
 * labour or next-due change: a completion that needs those goes through the one-record dialog. A job that is not open,
 * or that cannot be completed, is SKIPPED and named (the rest still complete). Each job has its own audit row, so the
 * Undo (`undoBulkCompleteNative`, ids only) is the existing exact one-record Undo applied to each, as a whole.
 */
export const bulkCompleteNative = mutation({
  returns: v.object({
    done: v.array(v.object({ id: v.string(), auditId: v.string(), undoable: v.boolean() })),
    skipped: v.array(v.object({ id: v.string(), reason: v.string() })),
  }),
  args: {
    orgId: v.string(),
    items: v.array(v.object({ id: v.string(), auditId: v.string() })),
    result: enums.MaintenanceResult,
    completedDate: v.number(),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    await assertBulkSizeOk(ctx, a.items.length);
    if (a.items.length === 0 || a.items.length > MAX_BULK_COMPLETE) throw refuse("INVALID_FIELD", `Choose 1 to ${MAX_BULK_COMPLETE} records.`);
    if (new Set(a.items.map((i) => i.id)).size !== a.items.length) throw refuse("INVALID_FIELD", "A record is listed twice.");
    const done: { id: string; auditId: string; undoable: boolean }[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const item of a.items) {
      const rec = await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", item.id)).first();
      if (!rec || rec.organizationId !== a.orgId) { skipped.push({ id: item.id, reason: "Not found" }); continue; }
      if (!isOpenMaintenance(statusOf(rec))) { skipped.push({ id: item.id, reason: "Already done" }); continue; }
      const r = await completeRecord(ctx, { orgId: a.orgId, id: item.id, result: a.result, completedDate: a.completedDate, auditId: item.auditId, now: a.now }, actor);
      done.push({ id: item.id, auditId: item.auditId, undoable: r.undoable });
    }
    return { done, skipped };
  },
});

// ─── reopen ──────────────────────────────────────────────────────────────────
export const reopenNative = mutation({
  returns: v.object({ id: v.string(), undoable: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    const rec = await loadMaintenanceRecord(ctx, a.orgId, a.id);
    if (statusOf(rec) !== "COMPLETED") throw refuse("NOT_COMPLETED", "Only a completed job can be reopened.");
    const assetIds = await linkedAssetIds(ctx, a.id);
    const before = await readAssets(ctx, a.orgId, assetIds);
    await holdAssets(ctx, a.orgId, assetIds, a.now);
    const assets = changedAssets(before, await readAssets(ctx, a.orgId, assetIds));

    await ctx.db.patch(rec._id, { status: "IN_PROGRESS", completedDate: undefined, result: undefined, updatedAt: a.now });
    const after = { ...rec, status: "IN_PROGRESS" } as Record<string, unknown>;
    delete after.completedDate;
    delete after.result;
    await recordLifecycle(ctx, {
      rec, actor, auditId: a.auditId, now: a.now, summary: `Reopened maintenance record: ${rec.title}`,
      d: { op: "reopen", before: fieldsOf(rec), after: fieldsOf(after), stamp: a.now, assets, undoable: true },
    });
    return { id: a.id, undoable: true };
  },
});

// ─── start / send to QA / cancel ─────────────────────────────────────────────
/**
 * The shop verbs the sheet's free Status select was replaced by (FEATUREDOCS/15: no status field): `START` (Scheduled
 * to In progress: the assets go on hold), `QA` (In progress to QA: still holding), `CANCEL` (any open job to Cancelled:
 * every asset it was holding returns to service unless another holding job still has it). Each is a VERB with one legal
 * source status, one audit row and the SAME exact Undo as Complete and Reopen (`undoNative`).
 */
const STEP_RULES = {
  START: { from: ["SCHEDULED"], to: "IN_PROGRESS", op: "start", verb: "Started", refusal: "Only a scheduled job can be started." },
  QA: { from: ["IN_PROGRESS"], to: "QA", op: "qa", verb: "Sent to QA", refusal: "Only a job in progress can be sent to QA." },
  CANCEL: { from: ["SCHEDULED", "AWAITING_PARTS", "IN_PROGRESS", "QA"], to: "CANCELLED", op: "cancel", verb: "Cancelled", refusal: "Only an open job can be cancelled." },
} as const;

export const stepNative = mutation({
  returns: v.object({ id: v.string(), undoable: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), step: v.union(v.literal("START"), v.literal("QA"), v.literal("CANCEL")), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    const rec = await loadMaintenanceRecord(ctx, a.orgId, a.id);
    const rule = STEP_RULES[a.step];
    if (!(rule.from as readonly string[]).includes(statusOf(rec))) throw refuse("INVALID_TRANSITION", rule.refusal);
    const assetIds = await linkedAssetIds(ctx, a.id);
    const before = await readAssets(ctx, a.orgId, assetIds);
    if (a.step === "START") await holdAssets(ctx, a.orgId, assetIds, a.now);
    if (a.step === "CANCEL") {
      await applyAssetDispositions(ctx, a.orgId, assetIds.map((assetId) => ({ assetId, disposition: "RETURN_TO_SERVICE" as const })), a.id, a.now, actor, a.auditId);
    }
    const assets = changedAssets(before, await readAssets(ctx, a.orgId, assetIds));
    await ctx.db.patch(rec._id, { status: rule.to, updatedAt: a.now });
    await recordLifecycle(ctx, {
      rec, actor, auditId: a.auditId, now: a.now, summary: `${rule.verb} maintenance record: ${rec.title}`,
      d: { op: rule.op, before: fieldsOf(rec), after: fieldsOf({ ...rec, status: rule.to }), stamp: a.now, assets, undoable: true },
    });
    return { id: a.id, undoable: true };
  },
});

// ─── undo ────────────────────────────────────────────────────────────────────
function readLifecycle(details: unknown): LifecycleDetails | null {
  const d = (details as { lifecycle?: Partial<LifecycleDetails> } | null | undefined)?.lifecycle;
  if (!d || typeof d.authorId !== "string" || typeof d.serverSavedAt !== "number" || !d.before || !d.after || !Array.isArray(d.assets)) return null;
  return d as LifecycleDetails;
}

/** Reads only: throws unless the record and every moved asset are exactly as the write left them. */
async function assertUnchangedSince(ctx: MutationCtx, orgId: string, rec: Doc<"maintenanceRecords">, d: LifecycleDetails): Promise<void> {
  if (rec.updatedAt !== d.stamp || !sameValue(fieldsOf(rec), d.after)) throw refuse("CHANGED_SINCE", "Can't undo: the job changed since.");
  const now = await readAssets(ctx, orgId, d.assets.map((x) => x.assetId));
  for (const c of d.assets) {
    const cur = now.get(c.assetId);
    if (!cur || cur.status !== c.statusAfter || cur.updatedAt !== c.updatedAtAfter) throw refuse("CHANGED_SINCE", "Can't undo: an asset on the job changed since.");
  }
}

/**
 * The forward row this Undo reverses, proven undoable by `actorUserId` (this org's, this record's, not undone, the
 * author, undoable, inside the window) and the record and every moved asset still exactly as it left them. Reads only.
 */
async function loadUndoableLifecycle(ctx: MutationCtx, a: { orgId: string; id: string; auditId: string; actorUserId: string }, rec: Doc<"maintenanceRecords">): Promise<LifecycleDetails> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
  if (!row || row.organizationId !== a.orgId || row.entityType !== "maintenance" || row.entityId !== a.id) throw refuse("NOT_FOUND", "That change was not found, so it can't be undone.");
  const d = readLifecycle(row.details);
  if (!d) throw refuse("NOT_UNDOABLE", "That change can't be undone.");
  if (await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.auditId))).first()) throw refuse("ALREADY_UNDONE", "That change was already undone.");
  if (d.authorId !== a.actorUserId) throw refuse("NOT_AUTHOR", "Only the person who made a change can undo it.");
  if (!d.undoable) throw refuse("NOT_UNDOABLE", "Retiring an asset can't be undone.");
  assertWithinUndoWindow(d.serverSavedAt, Date.now(), "change");
  await assertUnchangedSince(ctx, a.orgId, rec, d);
  return d;
}

/** Put the record's fields and exactly the moved assets back to what the write found. */
async function restoreLifecycle(ctx: MutationCtx, rec: Doc<"maintenanceRecords">, d: LifecycleDetails, now: number): Promise<void> {
  const patch: Record<string, unknown> = { updatedAt: now };
  for (const f of RECORD_FIELDS) patch[f] = d.before[f] === null ? undefined : d.before[f];
  await ctx.db.patch(rec._id, patch);
  for (const c of d.assets) {
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", c.assetId)).first();
    if (asset) await ctx.db.patch(asset._id, { status: (c.statusBefore ?? undefined) as never, updatedAt: c.updatedAtBefore ?? undefined });
  }
}

const UNDO_WORDS: Record<LifecycleDetails["op"], string> = { complete: "completing", reopen: "reopening", start: "starting", qa: "sending to QA", cancel: "cancelling" };

export const undoNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    return await undoRecord(ctx, a, actor);
  },
});

/** The ONE lifecycle Undo (shared by `undoNative` and `undoBulkCompleteNative`). */
async function undoRecord(ctx: MutationCtx, a: { orgId: string; id: string; auditId: string; now: number }, actor: { userId: string; userName: string }): Promise<{ id: string }> {
  const rec = await loadMaintenanceRecord(ctx, a.orgId, a.id);
  const d = await loadUndoableLifecycle(ctx, { orgId: a.orgId, id: a.id, auditId: a.auditId, actorUserId: actor.userId }, rec);
  await restoreLifecycle(ctx, rec, d, a.now);
  await writeActivityLog(ctx, {
    id: undoMarkerId(a.auditId), organizationId: a.orgId, action: "UPDATE", entityType: "maintenance", entityId: a.id, entityName: rec.title,
    userId: actor.userId, userName: actor.userName, summary: `Undid ${UNDO_WORDS[d.op]} ${rec.title}`, details: { undoOf: a.auditId }, createdAt: a.now,
  });
  return { id: a.id };
}

/** Exactly reverses a `bulkCompleteNative` as a whole: each job's own exact Undo, and if ANY refuses (changed since, not yours, too late) NOTHING is undone. */
export const undoBulkCompleteNative = mutation({
  returns: v.object({ restored: v.number() }),
  args: { orgId: v.string(), items: v.array(v.object({ id: v.string(), auditId: v.string() })), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    const actor = await maintenanceWritePrelude(ctx, a.actor, () => requireOrgPermission(ctx, a.orgId, "maintenance", "update"));
    await assertBulkSizeOk(ctx, a.items.length);
    if (a.items.length === 0 || a.items.length > MAX_BULK_COMPLETE) throw refuse("INVALID_FIELD", `Choose 1 to ${MAX_BULK_COMPLETE} records.`);
    for (const item of a.items) await undoRecord(ctx, { orgId: a.orgId, id: item.id, auditId: item.auditId, now: a.now }, actor);
    return { restored: a.items.length };
  },
});

export const agentOps: AgentOpsAnnotations = {
  completeNative: { danger: "high", summary: "Complete a maintenance job: result, date, labour, next due, and a per-asset disposition (defaults from the result; Retire is terminal)." },
  reopenNative: { danger: "medium", summary: "Reopen a completed maintenance job (back to In progress; released assets go back on hold)." },
  stepNative: { danger: "medium", summary: "Start work (Scheduled to In progress), Send to QA, or Cancel an open maintenance job; cancelling returns held assets to service. Exact Undo: undoNative." },
  undoNative: { danger: "high", summary: "Exactly undo a recent Complete, Reopen, Start, Send to QA or Cancel by its audit id (refuses if the job or an asset it moved changed since)." },
  bulkCompleteNative: { danger: "high", summary: "Complete many open maintenance jobs at once with the default disposition for the result (Fail keeps the asset out of service); jobs that are not open are skipped and named." },
  undoBulkCompleteNative: { danger: "high", summary: "Exactly undo a bulk Complete by its audit ids, as a whole (refuses if any job or asset changed since)." },
};
