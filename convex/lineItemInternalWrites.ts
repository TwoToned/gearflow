import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { assertSectionHoldsOnlyInternalSafe, internalIndexOf, loadVersionRows, syncFlippedKits } from "./lib/internalLineRead";
import type { VersionRows } from "./lib/internalLineRead";
import {
  assertInternalChangeAllowed,
  buildInternalIndex,
  canBeMarkedInternal,
  isInternalFlag,
  planInternalFlip,
} from "./lib/internalLine";

/**
 * Internal lines (FEATUREDOCS/10 "Internal lines"): the ONE writer of the `internal` flag on a line, a Project
 * Group or a category. What Internal means and who inherits it: convex/lib/internalLine.ts.
 *
 * One call writes the flag on `ids` of ONE `target` (all on one version of one job), then:
 *  - the pricing-lock guard runs on the rows whose EFFECTIVE verdict flips (a group / category flag flips every
 *    line it covers): on a locked LIVE version a flip that would move a priced row is refused `PRICING_LOCKED`;
 *  - every ITEMIZED kit whose verdict flipped re-syncs its carried total, then the job recalcs ONCE.
 *
 * Audit / Undo: ONE call is ONE `auditId`. That id is a header row (entries + per-entity audit ids); each changed
 * entity also gets its own `recordFieldEdit` row (before / after of `internal` only) under `<auditId>:<n>`.
 * `undoInternalNative` takes ids only: it runs the exact `undoFieldEdit` (author, server window, once via the
 * `undo:` marker, compare-and-set) on every entry inside ONE transaction, so any refusal rolls the whole Undo
 * back, then re-runs the lock guard on the reverse flip, re-syncs kit totals and recalcs.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const MAX_IDS = 500;
const FIELD = "internal";

type Target = "lines" | "group" | "category";
type Kind = "line" | "group" | "category";
const KIND_OF: Record<Target, Kind> = { lines: "line", group: "group", category: "category" };
const ENTITY_OF: Record<Kind, string> = { line: "lineItem", group: "projectGroup", category: "category" };

interface Entry { kind: Kind; id: string; auditId: string }

async function guards(ctx: MutationCtx, orgId: string, count: number, supplied: { userId: string; userName: string }) {
  if (count > MAX_IDS) throw new ConvexError({ code: "BULK_TOO_LARGE", message: `Too many at once (max ${MAX_IDS}).` });
  await assertWritesEnabled(ctx, "lineItem");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
  await assertBulkSizeOk(ctx, count);
  return await resolveActor(ctx, supplied);
}

async function requireProject(ctx: MutationCtx, projectId: string, orgId: string): Promise<Doc<"projects">> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Job not found." });
  return project;
}

type AnyRow = Doc<"projectLineItems"> | Doc<"projectGroups"> | Doc<"projectCategories">;

/** A row by cuid, org-checked (`by_cuid` is global). */
async function loadRow(ctx: MutationCtx, kind: Kind, id: string, orgId: string): Promise<AnyRow | null> {
  const row: AnyRow | null =
    kind === "line" ? await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first()
    : kind === "group" ? await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", id)).first()
    : await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return row && row.organizationId === orgId ? row : null;
}

const rowName = (r: AnyRow): string | undefined => ("description" in r ? r.description : "title" in r ? r.title : "name" in r ? r.name : undefined);

/** After a flip: re-sync every ITEMIZED kit whose verdict changed (fresh rows), then recalc the job once. */
async function settle(ctx: MutationCtx, orgId: string, projectId: string, flippedLines: Doc<"projectLineItems">[], now: number) {
  await syncFlippedKits(ctx, flippedLines, now);
  await recalcProjectTotals(ctx, projectId, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), now);
}

/** Every target by cuid, org-checked and on this job (`NOT_FOUND` if any was deleted). */
async function loadTargets(ctx: MutationCtx, kind: Kind, ids: string[], orgId: string, projectId: string): Promise<AnyRow[]> {
  const targets: AnyRow[] = [];
  for (const id of ids) {
    const row = await loadRow(ctx, kind, id, orgId);
    if (!row || row.projectId !== projectId) throw new ConvexError({ code: "NOT_FOUND", message: "An item was deleted by someone else. Refresh the page." });
    targets.push(row);
  }
  return targets;
}

/** The one version every target sits on (`MIXED_VERSIONS` otherwise). */
function commonVersionId(targets: AnyRow[]): string {
  const versionId = targets[0].versionId;
  if (!versionId || targets.some((r) => r.versionId !== versionId)) {
    throw new ConvexError({ code: "MIXED_VERSIONS", message: "Those items are not all on the same version of the job." });
  }
  return versionId;
}

/** Turning ON: a line must be markable; a group / category must hold only Internal-safe lines. */
function assertMayMarkInternal(rows: VersionRows, kind: Kind, changing: AnyRow[]): void {
  for (const r of changing) {
    if (kind !== "line") {
      assertSectionHoldsOnlyInternalSafe(rows, kind, r.id);
      continue;
    }
    const check = canBeMarkedInternal(r as Doc<"projectLineItems">);
    if (!check.ok) throw new ConvexError({ code: check.code, message: check.message });
  }
}

const INHERITED_FROM: Record<string, string> = { group: "group", category: "category" };

/** Turning OFF a line whose verdict comes from elsewhere can't be done on the line itself. */
function assertNotInherited(lines: Doc<"projectLineItems">[], before: ReturnType<typeof internalIndexOf>): void {
  for (const l of lines) {
    const verdict = before.line(l.id);
    if (isInternalFlag(l.internal) || !verdict.internal) continue;
    const from = INHERITED_FROM[verdict.source ?? ""] ?? "kit";
    throw new ConvexError({
      code: "INTERNAL_INHERITED",
      message: `${l.description || "This item"} is Internal because of its ${from}. Move it out of the Internal ${from} instead.`,
    });
  }
}

/** Patch the flag on every changing row and record each one's own field-edit audit row; returns the entries for the header. */
async function writeFlags(
  ctx: MutationCtx,
  a: { kind: Kind; changing: AnyRow[]; next: true | undefined; internal: boolean; orgId: string; projectId: string; auditId: string; actor: { userId: string; userName: string }; now: number },
): Promise<Entry[]> {
  const { kind, next } = a;
  const entries: Entry[] = [];
  for (const r of a.changing) {
    const auditId = `${a.auditId}:${entries.length}`;
    const name = rowName(r);
    await ctx.db.patch(r._id, kind === "line" ? { internal: next, updatedAt: a.now } : { internal: next });
    const diff = diffFields(r, { ...r, internal: next }, [FIELD]);
    if (!diff) continue;
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: ENTITY_OF[kind], entityId: r.id, entityName: name || ENTITY_OF[kind], auditId, actor: a.actor, now: a.now, diff,
      summary: a.internal ? `Marked ${name || "an item"} Internal` : `Made ${name || "an item"} client-facing again`,
      links: { projectId: a.projectId },
    });
    entries.push({ kind, id: r.id, auditId });
  }
  return entries;
}

export const setInternalNative = mutation({
  returns: v.object({ auditId: v.string(), changed: v.number() }),
  args: {
    orgId: v.string(),
    projectId: v.string(),
    target: v.union(v.literal("lines"), v.literal("group"), v.literal("category")),
    ids: v.array(v.string()),
    internal: v.boolean(),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.ids.length, a.actor);
    const project = await requireProject(ctx, a.projectId, a.orgId);
    const kind = KIND_OF[a.target];
    const ids = [...new Set(a.ids)];
    if (ids.length === 0) return { auditId: a.auditId, changed: 0 };

    const targets = await loadTargets(ctx, kind, ids, a.orgId, a.projectId);
    const versionId = commonVersionId(targets);
    const rows = await loadVersionRows(ctx, versionId, a.orgId, a.projectId);
    const before = internalIndexOf(rows);
    const next = a.internal ? true : undefined; // off is an ABSENT field, never `false`

    // Which targets actually change, with every refusal decided before any write.
    const changing = targets.filter((r) => isInternalFlag(r.internal) !== a.internal);
    if (a.internal) assertMayMarkInternal(rows, kind, changing);
    else if (kind === "line") assertNotInherited(targets as Doc<"projectLineItems">[], before);
    if (changing.length === 0) return { auditId: a.auditId, changed: 0 };

    // The effective flip, computed on a copy of the version's rows.
    const changingIds = new Set(changing.map((r) => r.id));
    const flag = <T extends { id: string }>(list: T[], k: Kind) => (k === kind ? list.map((r) => (changingIds.has(r.id) ? { ...r, internal: next } : r)) : list);
    const after = buildInternalIndex(flag(rows.lines, "line"), flag(rows.groups, "group"), flag(rows.categories, "category"));
    const plan = planInternalFlip(before, after, rows.lines, rows.groups);
    assertInternalChangeAllowed(project, versionId, plan);

    await assertAuditIdFree(ctx, a.auditId);
    const entries = await writeFlags(ctx, { kind, changing, next, internal: a.internal, orgId: a.orgId, projectId: a.projectId, auditId: a.auditId, actor, now: a.now });
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "project", entityId: a.projectId, entityName: project.name,
      userId: actor.userId, userName: actor.userName, projectId: a.projectId, createdAt: a.now,
      summary: `${a.internal ? "Marked" : "Un-marked"} ${entries.length} ${kind === "line" ? "line(s)" : kind} Internal`,
      details: { internalBatch: { entries, projectId: a.projectId, versionId, authorId: actor.userId } },
    });
    await settle(ctx, a.orgId, a.projectId, plan.lines, a.now);
    return { auditId: a.auditId, changed: entries.length };
  },
});

interface UndoBatch { entries: Entry[]; projectId: string; versionId: string }

/** The header row's recorded batch, org-checked (`NOT_FOUND` for anything that isn't an Internal batch of this org). */
async function loadUndoBatch(ctx: MutationCtx, orgId: string, auditId: string): Promise<UndoBatch> {
  const header = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", auditId)).first();
  const batch = (header?.details as { internalBatch?: { entries?: Entry[]; projectId?: string; versionId?: string } } | undefined)?.internalBatch;
  if (!header || header.organizationId !== orgId || header.entityType !== "project" || !batch?.entries || !batch.projectId || !batch.versionId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  return { entries: batch.entries, projectId: batch.projectId, versionId: batch.versionId };
}

/** Restore the `internal` flag from the forward edit's plan; anything beyond that one field is `NOT_UNDOABLE`. */
async function applyUndoFlag(ctx: MutationCtx, kind: Kind, doc: unknown, plan: { set: Record<string, unknown>; clear: string[] }, now: number): Promise<void> {
  const touched = [...Object.keys(plan.set), ...plan.clear];
  if (touched.length === 0 || touched.some((f) => f !== FIELD)) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const flag = plan.set[FIELD] === true ? true : undefined;
  const id = (doc as { _id: never })._id;
  await ctx.db.patch(id, kind === "line" ? { internal: flag, updatedAt: now } : { internal: flag });
}

export const undoInternalNative = mutation({
  returns: v.object({ restored: v.number() }),
  args: { orgId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, 1, a.actor);
    const batch = await loadUndoBatch(ctx, a.orgId, a.auditId);
    const project = await requireProject(ctx, batch.projectId, a.orgId);
    const beforeRows = await loadVersionRows(ctx, batch.versionId, a.orgId, batch.projectId);
    const before = internalIndexOf(beforeRows);

    for (const e of batch.entries) {
      const row = await loadRow(ctx, e.kind, e.id, a.orgId);
      await undoFieldEdit(ctx, {
        orgId: a.orgId, entityType: ENTITY_OF[e.kind], entityId: e.id, entityName: (row && rowName(row)) || ENTITY_OF[e.kind],
        auditId: e.auditId, actor, now: a.now,
        load: async () => loadRow(ctx, e.kind, e.id, a.orgId) as Promise<Record<string, unknown> | null>,
        apply: async (doc, plan) => applyUndoFlag(ctx, e.kind, doc, plan, a.now),
      });
    }

    // The reverse flip's own lock check (a throw rolls every restore back).
    const afterRows = await loadVersionRows(ctx, batch.versionId, a.orgId, batch.projectId);
    const plan = planInternalFlip(before, internalIndexOf(afterRows), afterRows.lines, afterRows.groups);
    assertInternalChangeAllowed(project, batch.versionId, plan);
    await settle(ctx, a.orgId, batch.projectId, plan.lines, a.now);
    return { restored: batch.entries.length };
  },
});

export const agentOps: AgentOpsAnnotations = {
  setInternalNative: { summary: "Mark lines, a group or a category Internal (never shown to or billed to the client), or put them back; returns an audit id for Undo.", danger: "medium" },
  undoInternalNative: { summary: "Reverse a setInternalNative from its audit id; refuses if anything it changed has changed since.", danger: "low" },
};
