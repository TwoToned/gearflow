/**
 * Ctx-side reads for Internal lines (the pure rule is `internalLine.ts`). The version's rows are loaded
 * org + project checked (`by_versionId` is not org-scoped), then handed to `buildInternalIndex`.
 */
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { versionRows } from "./versionScope";
import {
  assertInternalChangeAllowed,
  buildInternalIndex,
  canBeMarkedInternal,
  mayLiveInInternalSection,
  planInternalFlip,
  type InternalMarkable,
} from "./internalLine";
import { isLiveVersionRow } from "./projectLocks";
import { isTextLine } from "./textLine";
import { isItemizedKitParent, syncItemizedKitTotal } from "./kitItemized";

export interface VersionRows {
  lines: Doc<"projectLineItems">[];
  groups: Doc<"projectGroups">[];
  categories: Doc<"projectCategories">[];
}

export async function loadVersionRows(ctx: QueryCtx | MutationCtx, versionId: string, orgId: string, projectId: string): Promise<VersionRows> {
  const mine = <T extends { organizationId: string; projectId: string }>(r: T) => r.organizationId === orgId && r.projectId === projectId;
  const [lines, groups, categories] = await Promise.all([
    versionRows(ctx, "projectLineItems", versionId),
    versionRows(ctx, "projectGroups", versionId),
    versionRows(ctx, "projectCategories", versionId),
  ]);
  return { lines: lines.filter(mine), groups: groups.filter(mine), categories: categories.filter(mine) };
}

export const internalIndexOf = (r: VersionRows) => buildInternalIndex(r.lines, r.groups, r.categories);

/** Is this line Internal by ANY source (own flag, group, category, kit parent)? Reads the line's version. */
export async function isLineEffectivelyInternal(ctx: QueryCtx | MutationCtx, line: Doc<"projectLineItems">): Promise<boolean> {
  if (line.internal === true) return true;
  if (!line.versionId) return false;
  const rows = await loadVersionRows(ctx, line.versionId, line.organizationId, line.projectId);
  return internalIndexOf(rows).line(line.id).internal;
}

/** An Optional line is offered to the client, so it can't be Internal (one refusal, `INTERNAL_OPTIONAL_CONFLICT`). */
export async function assertMayBeOptional(ctx: QueryCtx | MutationCtx, line: Doc<"projectLineItems">): Promise<void> {
  if (!(await isLineEffectivelyInternal(ctx, line))) return;
  throw new ConvexError({
    code: "INTERNAL_OPTIONAL_CONFLICT",
    message: "An Internal item is never offered to the client, so it can't be Optional. Make it client-facing first.",
  });
}

/** The names of up to five rows, then "and n more". */
function nameList(names: string[]): string {
  return names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
}

/** A group / category may not be Internal while it holds a line the client is offered (Optional, extra, sale...). */
export function assertSectionHoldsOnlyInternalSafe(rows: VersionRows, kind: "group" | "category", id: string): void {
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

const sectionMixed = (what: string) =>
  new ConvexError({
    code: "INTERNAL_SECTION_MIXED",
    message: `${what} can't go in an Internal section: the client is offered or billed for it. Put it somewhere client-facing.`,
  });

/** The money a line carries: gone for an Internal line (it is never billed, so it holds no price at all). */
export const INTERNAL_LINE_MONEY_FIELDS = ["unitPrice", "lineTotal", "discount", "discountMode", "taxRate"] as const;

export function withoutLineMoney<T extends Record<string, unknown>>(fields: T): T {
  const out: Record<string, unknown> = { ...fields };
  for (const f of INTERNAL_LINE_MONEY_FIELDS) delete out[f];
  return out as T;
}

/** In-place form of `withoutLineMoney` for add paths that mutate their `fields` arg. */
export function clearLineMoney(fields: object): void {
  for (const f of INTERNAL_LINE_MONEY_FIELDS) delete (fields as Record<string, unknown>)[f];
}

export interface AddInternalVerdict {
  /** The line's OWN flag to store (`true` or absent, never false). */
  own: true | undefined;
  /** Internal by any source (own arg or the destination group / category). */
  effective: boolean;
}

/**
 * The ONE decision for an ADD: is the new line Internal, and is it allowed to be? `internal: true` on a type
 * that can't carry the flag refuses with `canBeMarkedInternal`'s code; a line that can't live in an Internal
 * section (sale, service, optional, extra, billed sub-hire) refuses `INTERNAL_SECTION_MIXED`. Reads the target
 * version's rows only when a destination or the flag asks.
 */
export async function resolveInternalOnAdd(
  ctx: QueryCtx | MutationCtx,
  a: {
    orgId: string;
    projectId: string;
    versionId: string;
    line: InternalMarkable;
    categoryId?: string | null;
    groupId?: string | null;
    internal?: boolean;
  },
): Promise<AddInternalVerdict> {
  const own = a.internal === true;
  if (own) assertMarkable(a.line);
  if (!own && !a.categoryId && !a.groupId) return { own: undefined, effective: false };
  const rows = await loadVersionRows(ctx, a.versionId, a.orgId, a.projectId);
  const probe = { id: "__new__", internal: own ? (true as const) : undefined, groupId: a.groupId, categoryId: a.categoryId };
  const effective = buildInternalIndex([...rows.lines, probe], rows.groups, rows.categories).line(probe.id).internal;
  if (effective && !own && !mayLiveInInternalSection(a.line)) throw sectionMixed("This item");
  return { own: own ? true : undefined, effective };
}

/** Refuses `internal: true` on a line type that can't carry the flag (`canBeMarkedInternal`'s own code). */
function assertMarkable(line: InternalMarkable): void {
  const check = canBeMarkedInternal(line);
  if (!check.ok) throw new ConvexError({ code: check.code, message: check.message });
}

export interface PlacementEdit {
  /** Lines moving to a new category / group (null clears the field). */
  lines?: { line: Doc<"projectLineItems">; categoryId: string | null; groupId: string | null }[];
  /** Groups moving to a new category. */
  groups?: { group: Doc<"projectGroups">; categoryId: string | null }[];
}

export interface PlacementResult {
  /** The rows whose EFFECTIVE verdict flips because of the move. */
  plan: { lines: Doc<"projectLineItems">[]; groups: Doc<"projectGroups">[] };
  /** Lines that become billable by this move on a locked LIVE version with no stored total: stamped `pricedUnderLock`. */
  stamp: Doc<"projectLineItems">[];
}

/** The version's rows with the edit's new placement applied to a COPY (nothing is written). */
function applyPlacement(rows: { lines: Doc<"projectLineItems">[]; groups: Doc<"projectGroups">[] }, edit: PlacementEdit) {
  const movedLine = new Map((edit.lines ?? []).map((m) => [m.line.id, m]));
  const movedGroup = new Map((edit.groups ?? []).map((m) => [m.group.id, m]));
  const lines = rows.lines.map((l) => {
    const m = movedLine.get(l.id);
    return m ? { ...l, categoryId: m.categoryId ?? undefined, groupId: m.groupId ?? undefined } : l;
  });
  const groups = rows.groups.map((g) => {
    const m = movedGroup.get(g.id);
    return m ? { ...g, categoryId: m.categoryId ?? undefined } : g;
  });
  return { lines, groups };
}

type InternalIndex = ReturnType<typeof buildInternalIndex>;

/** A line that flips INTO an Internal section must be allowed to live there (`INTERNAL_SECTION_MIXED`). */
function assertFlipsMayLiveInternal(flipped: Doc<"projectLineItems">[], after: InternalIndex): void {
  for (const l of flipped) {
    if (after.line(l.id).internal && !mayLiveInInternalSection(l)) throw sectionMixed(l.description || "This item");
  }
}

/** Flipped lines that become billable on a locked LIVE version with no stored total (they get `pricedUnderLock`). */
function linesBecomingBillable(
  project: Doc<"projects">,
  versionId: string,
  flipped: Doc<"projectLineItems">[],
  before: InternalIndex,
  after: InternalIndex,
): Doc<"projectLineItems">[] {
  if (!(project.pricingLocked === true && isLiveVersionRow(project, versionId))) return [];
  return flipped.filter((l) => before.line(l.id).internal && !after.line(l.id).internal && !l.lineTotal && !l.isKitChild && !l.parentLineItemId && !isTextLine(l));
}

/**
 * The ONE placement guard (move one / many, patch `categoryId` / `groupId`, group re-categorise), run BEFORE the
 * write: the version's rows are read, the moved rows' new placement is applied to a COPY, and the effective
 * verdicts before / after decide (1) a line that can't live in an Internal section is refused
 * `INTERNAL_SECTION_MIXED`, (2) `assertInternalChangeAllowed` refuses a flip that would move a priced row on a
 * locked live version (`PRICING_LOCKED`). Call `settlePlacement` after the write.
 */
export async function guardPlacement(
  ctx: MutationCtx,
  a: { orgId: string; projectId: string; versionId: string | null | undefined; edit: PlacementEdit },
): Promise<PlacementResult> {
  const none: PlacementResult = { plan: { lines: [], groups: [] }, stamp: [] };
  if (!a.versionId) return none;
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).first();
  if (!project || project.organizationId !== a.orgId) return none;
  const rows = await loadVersionRows(ctx, a.versionId, a.orgId, a.projectId);
  const before = internalIndexOf(rows);
  const { lines, groups } = applyPlacement(rows, a.edit);
  const after = buildInternalIndex(lines, groups, rows.categories);
  const plan = planInternalFlip(before, after, rows.lines, rows.groups);
  assertFlipsMayLiveInternal(plan.lines, after);
  assertInternalChangeAllowed(project, a.versionId, plan);
  const stamp = linesBecomingBillable(project, a.versionId, plan.lines, before, after);
  return { plan, stamp };
}

/** After the placement write: stamp the lines that just became billable and re-sync ITEMIZED kits that flipped. The caller recalcs. */
export async function settlePlacement(ctx: MutationCtx, r: PlacementResult, now: number): Promise<void> {
  for (const l of r.stamp) await ctx.db.patch(l._id, { pricedUnderLock: true });
  await syncFlippedKits(ctx, r.plan.lines, now);
}

/** Re-sync every ITEMIZED kit whose Internal verdict flipped (fresh rows). */
export async function syncFlippedKits(ctx: MutationCtx, flipped: Doc<"projectLineItems">[], now: number): Promise<void> {
  for (const l of flipped) {
    if (!isItemizedKitParent(l)) continue;
    const fresh = await ctx.db.get(l._id);
    if (fresh) await syncItemizedKitTotal(ctx, fresh, now);
  }
}
