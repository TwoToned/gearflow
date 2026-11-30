import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { assertPricingUnlocked } from "./lib/projectLocks";
import { computeLineTotal, roundCurrency } from "./lib/lineTotal";
import { inclusiveCalendarDays, computeBlendedCharge, serializePriceBreakdown } from "./lib/billingDerivation";
import { kitChildrenOf } from "./lib/kits";
import { sameValue, undoMarkerId, type FieldValue } from "./lib/fieldEditUndo";
import { assertWithinUndoWindow } from "./lib/undoWindow";

/**
 * A kit line's pricing mode, ITEMIZED <-> KIT_PRICE (owner decision 2026-12-01: "carry the total").
 * `pricingMode` stays immutable on `patchNative`; THIS write is the only path that changes it.
 *
 *  - KIT_PRICE -> ITEMIZED: every member is priced from its model's rates (`computeBlendedCharge`, guarded on a
 *    rate existing: a member with no rate stays BLANK, never a price-looking $0). The kit's own price is cleared;
 *    its `lineTotal` carries the members' total, because member rows never bill on their own.
 *  - ITEMIZED -> KIT_PRICE: the kit's price becomes the members' current `lineTotal` sum (blank when none is
 *    priced) and the member prices clear.
 *
 * One transaction, then `recalcProjectTotals`. Refused on a pricing-locked job (the same lock `patchNative` honours).
 * The Undo takes ids only: it reads the forward audit row (every touched row's before / after), and refuses unless
 * it is the author, inside the server window, the first Undo, the job is still unlocked, and EVERY touched field
 * still holds what the forward write left (a later edit by anyone is never clobbered).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const mode = v.union(v.literal("ITEMIZED"), v.literal("KIT_PRICE"));
type Mode = "ITEMIZED" | "KIT_PRICE";

const PARENT_FIELDS = ["pricingMode", "unitPrice", "discount", "discountMode", "lineTotal"] as const;
const MEMBER_FIELDS = ["unitPrice", "lineTotal", "priceBreakdown"] as const;
type Values = Record<string, FieldValue>;

interface RowChange {
  id: string;
  before: Values;
  after: Values;
}
interface KitPricingSnapshot {
  parent: RowChange;
  members: RowChange[];
  authorId: string;
  serverSavedAt: number;
}

const pick = (doc: object, fields: readonly string[]): Values =>
  Object.fromEntries(fields.map((f) => [f, ((doc as Record<string, unknown>)[f] ?? null) as FieldValue]));

/** A patch that sets each non-null value and clears each null one. */
const toPatch = (values: Values, now: number): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries(values).map(([k, val]) => [k, val === null ? undefined : val])),
  updatedAt: now,
});

async function requireKitLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems">> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
  if (line.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
  if (!line.kitId || line.isKitChild) throw new ConvexError({ code: "NOT_A_KIT", message: "Only a kit line has a pricing mode." });
  return line;
}

async function requireProject(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string): Promise<Doc<"projects">> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).first();
  if (!project || project.organizationId !== orgId) throw new ConvexError("Forbidden: project belongs to another organization.");
  return project;
}

const modeOf = (line: Doc<"projectLineItems">): Mode => (line.pricingMode === "ITEMIZED" ? "ITEMIZED" : "KIT_PRICE");

const sum = (rows: { lineTotal?: number }[]): number => roundCurrency(rows.reduce((s, r) => s + (r.lineTotal ?? 0), 0));

/** One member priced from its model's rates; no rate (or a foreign / missing model) = blank, never $0. */
async function itemizedMemberValues(ctx: MutationCtx, m: Doc<"projectLineItems">, orgId: string, days: number): Promise<Values> {
  const model = m.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", m.modelId as string)).first() : null;
  const priced = !!model && model.organizationId === orgId && (model.dailyRate != null || model.weeklyRate != null);
  if (!priced || !model) return { unitPrice: null, lineTotal: null, priceBreakdown: null };
  const { perUnitCharge, breakdown } = computeBlendedCharge({ chargeableDays: days, dailyRate: model.dailyRate ?? null, weeklyRate: model.weeklyRate ?? null });
  return {
    unitPrice: perUnitCharge,
    lineTotal: computeLineTotal(perUnitCharge, m.quantity ?? 1, 1, undefined),
    priceBreakdown: serializePriceBreakdown(breakdown),
  };
}

/** The kit's own side. ITEMIZED: no kit price, the line carries the members' total. KIT_PRICE: the members' current total. */
function parentAfterValues(to: Mode, line: Doc<"projectLineItems">, carried: number): Values {
  if (to === "ITEMIZED") return { pricingMode: "ITEMIZED", unitPrice: null, discount: null, discountMode: null, lineTotal: carried > 0 ? carried : null };
  const qty = (line.quantity ?? 0) > 0 ? (line.quantity as number) : 1;
  const unitPrice = carried > 0 ? roundCurrency(carried / qty) : null;
  const lineTotal = unitPrice == null ? null : computeLineTotal(unitPrice, qty, line.duration ?? 1, undefined);
  return { pricingMode: "KIT_PRICE", unitPrice, discount: null, discountMode: null, lineTotal };
}

async function planKitPricing(
  ctx: MutationCtx,
  a: { line: Doc<"projectLineItems">; project: Doc<"projects">; members: Doc<"projectLineItems">[]; to: Mode; orgId: string },
): Promise<{ parentAfter: Values; memberAfter: Map<string, Values> }> {
  const days = inclusiveCalendarDays(a.project.rentalStartDate, a.project.rentalEndDate);
  const blank: Values = { unitPrice: null, lineTotal: null, priceBreakdown: null };
  const memberAfter = new Map<string, Values>();
  for (const m of a.members) memberAfter.set(m.id, a.to === "ITEMIZED" ? await itemizedMemberValues(ctx, m, a.orgId, days) : blank);
  const carried = a.to === "ITEMIZED"
    ? roundCurrency([...memberAfter.values()].reduce((s, vals) => s + ((vals.lineTotal as number | null) ?? 0), 0))
    : sum(a.members);
  return { parentAfter: parentAfterValues(a.to, a.line, carried), memberAfter };
}

export const setKitPricingModeNative = mutation({
  returns: v.object({ projectId: v.string(), auditId: v.string(), pricingMode: mode }),
  args: { id: v.string(), orgId: v.string(), to: mode, actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const line = await requireKitLine(ctx, a.id, a.orgId);
    const project = await requireProject(ctx, line, a.orgId);
    assertPricingUnlocked(project, line.versionId);
    if (modeOf(line) === a.to) throw new ConvexError({ code: "NO_CHANGE", message: `This kit is already ${a.to === "ITEMIZED" ? "itemised" : "priced as one kit price"}.` });

    const members = await kitChildrenOf(ctx, a.orgId, line.id);
    const { parentAfter, memberAfter } = await planKitPricing(ctx, { line, project, members, to: a.to, orgId: a.orgId });

    const snapshot: KitPricingSnapshot = {
      parent: { id: line.id, before: pick(line, PARENT_FIELDS), after: parentAfter },
      members: members.map((m) => ({ id: m.id, before: pick(m, MEMBER_FIELDS), after: memberAfter.get(m.id) as Values })),
      authorId: actor.userId,
      serverSavedAt: Date.now(),
    };
    await ctx.db.patch(line._id, toPatch(parentAfter, a.now));
    for (const m of members) await ctx.db.patch(m._id, toPatch(memberAfter.get(m.id) as Values, a.now));

    await recalcProjectTotals(ctx, line.projectId, a.orgId, await resolveOrgDefaultTaxRate(ctx, a.orgId), a.now);
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Kit line", userId: actor.userId, userName: actor.userName,
      summary: a.to === "ITEMIZED" ? "Priced the kit by its members" : "Priced the kit as one kit price",
      projectId: line.projectId, details: { kitPricing: snapshot }, createdAt: a.now,
    });
    return { projectId: line.projectId, auditId: a.auditId, pricingMode: a.to };
  },
});

function readSnapshot(details: unknown): KitPricingSnapshot {
  const s = (details as { kitPricing?: Partial<KitPricingSnapshot> } | null | undefined)?.kitPricing;
  if (!s?.parent || !Array.isArray(s.members) || typeof s.authorId !== "string" || typeof s.serverSavedAt !== "number") {
    throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  }
  return s as KitPricingSnapshot;
}

const holds = (doc: object, expected: Values): boolean =>
  Object.entries(expected).every(([k, val]) => sameValue((doc as Record<string, unknown>)[k] ?? null, val));

type UndoArgs = { id: string; orgId: string; forwardAuditId: string };

/** The forward audit row, read back: this org's, this line's, the author's, inside the window, not yet undone. */
async function claimForwardSnapshot(ctx: MutationCtx, a: UndoArgs, actorId: string): Promise<KitPricingSnapshot> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.forwardAuditId)).first();
  if (!row || row.organizationId !== a.orgId || row.entityType !== "lineItem" || row.entityId !== a.id) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  const snap = readSnapshot(row.details);
  if (snap.parent.id !== a.id) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.forwardAuditId))).first();
  if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That change was already undone." });
  if (snap.authorId !== actorId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who made a change can undo it." });
  assertWithinUndoWindow(snap.serverSavedAt, Date.now(), "change");
  return snap;
}

/** The forward write's own gates, re-run, and the compare-and-set: every touched field still holds what the forward write left. */
async function loadUndoTargets(ctx: MutationCtx, a: UndoArgs, snap: KitPricingSnapshot) {
  const line = await requireKitLine(ctx, a.id, a.orgId);
  const project = await requireProject(ctx, line, a.orgId);
  assertPricingUnlocked(project, line.versionId);
  const changed = (label: string) => new ConvexError({ code: "NOT_UNDOABLE", message: `${label} changed since, so the pricing can't be put back.` });
  if (!holds(line, snap.parent.after)) throw changed("The kit line");
  const members: Doc<"projectLineItems">[] = [];
  for (const m of snap.members) {
    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", m.id)).first();
    if (!doc || doc.organizationId !== a.orgId || doc.parentLineItemId !== line.id || !holds(doc, m.after)) throw changed("A kit member");
    members.push(doc);
  }
  return { line, members };
}

export const undoKitPricingModeNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const snap = await claimForwardSnapshot(ctx, a, actor.userId);
    const { line, members } = await loadUndoTargets(ctx, a, snap);

    await ctx.db.patch(line._id, toPatch(snap.parent.before, a.now));
    for (const [i, m] of snap.members.entries()) await ctx.db.patch(members[i]._id, toPatch(m.before, a.now));
    await recalcProjectTotals(ctx, line.projectId, a.orgId, await resolveOrgDefaultTaxRate(ctx, a.orgId), a.now);
    await writeActivityLog(ctx, {
      id: undoMarkerId(a.forwardAuditId), organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Kit line", userId: actor.userId, userName: actor.userName,
      summary: "Undid a kit pricing change", projectId: line.projectId, details: { undoOf: a.forwardAuditId }, createdAt: a.now,
    });
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Kit line", userId: actor.userId, userName: actor.userName,
      summary: "Undid a kit pricing change", projectId: line.projectId, createdAt: a.now,
    });
    return { projectId: line.projectId };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Reprices a kit and its members (money), recalculates the job, and has an exact Undo.
  setKitPricingModeNative: { danger: "medium" },
  undoKitPricingModeNative: { danger: "medium" },
};
