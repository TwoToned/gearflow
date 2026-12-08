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
import { internalIndexOf, loadVersionRows, type VersionRows } from "./lib/internalLineRead";
import { isItemizedKitParent, syncItemizedKitTotal } from "./lib/kitItemized";
import {
  assertInternalChangeAllowed,
  buildInternalIndex,
  canBeMarkedInternal,
  isInternalFlag,
  mayLiveInInternalSection,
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

/** The names of up to five rows, then "and n more". */
function nameList(names: string[]): string {
  return names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
}

/** After a flip: re-sync every ITEMIZED kit whose verdict changed (fresh rows), then recalc the job once. */
async function settle(ctx: MutationCtx, orgId: string, projectId: string, flippedLines: Doc<"projectLineItems">[], now: number) {
  for (const l of flippedLines) {
    if (!isItemizedKitParent(l)) continue;
    const fresh = await ctx.db.get(l._id);
    if (fresh) await syncItemizedKitTotal(ctx, fresh, now);
  }
  await recalcProjectTotals(ctx, projectId, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), now);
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

    const targets: AnyRow[] = [];
    for (const id of ids) {
      const row = await loadRow(ctx, kind, id, a.orgId);
      if (!row || row.projectId !== a.projectId) throw new ConvexError({ code: "NOT_FOUND", message: "An item was deleted by someone else. Refresh the page." });
      targets.push(row);
    }
    const versionId = targets[0].versionId;
    if (!versionId || targets.some((r) => r.versionId !== versionId)) {
      throw new ConvexError({ code: "MIXED_VERSIONS", message: "Those items are not all on the same version of the job." });
    }
    const rows = await loadVersionRows(ctx, versionId, a.orgId, a.projectId);
    const before = internalIndexOf(rows);
    const next = a.internal ? true : undefined; // off is an ABSENT field, never `false`

    // Which targets actually change, with every refusal decided before any write.
    const changing = targets.filter((r) => isInternalFlag(r.internal) !== a.internal);
    for (const r of changing) {
      if (kind === "line") {
        const line = r as Doc<"projectLineItems">;
        if (a.internal) {
          const check = canBeMarkedInternal(line);
          if (!check.ok) throw new ConvexError({ code: check.code, message: check.message });
        }
      }
      if (kind !== "line" && a.internal) assertSectionHoldsOnlyInternalSafe(rows, kind, r.id);
    }
    // Turning OFF a line whose verdict comes from elsewhere can't be done on the line itself.
    if (!a.internal && kind === "line") {
      for (const l of targets as Doc<"projectLineItems">[]) {
        if (!isInternalFlag(l.internal) && before.line(l.id).internal) {
          const src = before.line(l.id).source;
          const from = src === "group" ? "group" : src === "category" ? "category" : "kit";
          throw new ConvexError({
            code: "INTERNAL_INHERITED",
            message: `${l.description || "This item"} is Internal because of its ${from}. Move it out of the Internal ${from} instead.`,
          });
        }
      }
    }
    if (changing.length === 0) return { auditId: a.auditId, changed: 0 };

    // The effective flip, computed on a copy of the version's rows.
    const changingIds = new Set(changing.map((r) => r.id));
    const flag = <T extends { id: string }>(list: T[], k: Kind) => (k === kind ? list.map((r) => (changingIds.has(r.id) ? { ...r, internal: next } : r)) : list);
    const after = buildInternalIndex(flag(rows.lines, "line"), flag(rows.groups, "group"), flag(rows.categories, "category"));
    const plan = planInternalFlip(before, after, rows.lines, rows.groups);
    assertInternalChangeAllowed(project, versionId, plan);

    await assertAuditIdFree(ctx, a.auditId);
    const entries: Entry[] = [];
    for (const r of changing) {
      const auditId = `${a.auditId}:${entries.length}`;
      const name = rowName(r);
      await ctx.db.patch(r._id, kind === "line" ? { internal: next, updatedAt: a.now } : { internal: next });
      const diff = diffFields(r, { ...r, internal: next }, [FIELD]);
      if (!diff) continue;
      await recordFieldEdit(ctx, {
        orgId: a.orgId, entityType: ENTITY_OF[kind], entityId: r.id, entityName: name || ENTITY_OF[kind], auditId, actor, now: a.now, diff,
        summary: a.internal ? `Marked ${name || "an item"} Internal` : `Made ${name || "an item"} client-facing again`,
        links: { projectId: a.projectId },
      });
      entries.push({ kind, id: r.id, auditId });
    }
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

/** A group / category may not be Internal while it holds a line the client is offered (Optional, extra, sale...). */
function assertSectionHoldsOnlyInternalSafe(rows: VersionRows, kind: Kind, id: string): void {
  let covered: Doc<"projectLineItems">[];
  if (kind === "group") covered = rows.lines.filter((l) => l.groupId === id);
  else {
    const groupIds = new Set(rows.groups.filter((g) => g.categoryId === id).map((g) => g.id));
    covered = rows.lines.filter((l) => l.categoryId === id || (l.groupId && groupIds.has(l.groupId)));
  }
  const bad = covered.filter((l) => !mayLiveInInternalSection(l));
  if (bad.length === 0) return;
  throw new ConvexError({
    code: "INTERNAL_SECTION_MIXED",
    message: `Can't make this ${kind} Internal while it holds items the client is offered or billed for: ${nameList(bad.map((l) => l.description || "Line item"))}. Move them out first.`,
  });
}

export const undoInternalNative = mutation({
  returns: v.object({ restored: v.number() }),
  args: { orgId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, 1, a.actor);
    const header = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
    const batch = (header?.details as { internalBatch?: { entries?: Entry[]; projectId?: string; versionId?: string } } | undefined)?.internalBatch;
    if (!header || header.organizationId !== a.orgId || header.entityType !== "project" || !batch?.entries || !batch.projectId || !batch.versionId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
    }
    const project = await requireProject(ctx, batch.projectId, a.orgId);
    const beforeRows = await loadVersionRows(ctx, batch.versionId, a.orgId, batch.projectId);
    const before = internalIndexOf(beforeRows);

    for (const e of batch.entries) {
      const row = await loadRow(ctx, e.kind, e.id, a.orgId);
      await undoFieldEdit(ctx, {
        orgId: a.orgId, entityType: ENTITY_OF[e.kind], entityId: e.id, entityName: (row && rowName(row)) || ENTITY_OF[e.kind],
        auditId: e.auditId, actor, now: a.now,
        load: async () => loadRow(ctx, e.kind, e.id, a.orgId) as Promise<Record<string, unknown> | null>,
        apply: async (doc, plan) => {
          const touched = [...Object.keys(plan.set), ...plan.clear];
          if (touched.length === 0 || touched.some((f) => f !== FIELD)) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
          const flag = plan.set[FIELD] === true ? true : undefined;
          const id = (doc as { _id: never })._id;
          await ctx.db.patch(id, e.kind === "line" ? { internal: flag, updatedAt: a.now } : { internal: flag });
        },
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
