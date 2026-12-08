import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { kitChildrenOf } from "./kits";
import { itemizedKitTotal } from "./kitMemberPricing";
import { buildInternalIndex } from "./internalLine";
import { isLiveVersionRow } from "./projectLocks";

/**
 * ITEMIZED kit money: ONE rule, ONE home.
 *
 * `recalcProjectTotals` never counts an `isKitChild` row (it would double-count a KIT_PRICE kit's
 * contents), so the members of an ITEMIZED kit bill ONLY through the kit's own parent line. The rule
 * that makes that true:
 *
 *   an ITEMIZED kit parent's `lineTotal` = the sum of its non-cancelled members' `lineTotal`s,
 *   BLANK (absent) when no member is priced, never $0.
 *
 * It is DERIVED, never typed. `itemizedKitTotal` (kitMemberPricing) is the pure sum;
 * `syncItemizedKitTotal` / `syncItemizedKitForLine` write it onto the parent and are the ONLY way it gets
 * written, called by kit add (`createKitLineItemCore`), kit resync (`resyncProjectKitsNative`), a patch of
 * the parent or a member (`patchNative`, `patchManyNative`), the stale-rate recalculation
 * (`recalcAutoPricedLinesNative`) and the owner-run backfill. A new path that changes a member's price or
 * quantity = call this, then `recalcProjectTotals`.
 *
 * THE PRICING LOCK holds in here, in the one place the carried total is written (callers need no check of
 * their own): on a locked LIVE version this is a no-op, so the total stays frozen until the lock is
 * cleared. A non-live version is exempt, exactly as everywhere else (`isLiveVersionRow`).
 */

/** An ITEMIZED kit's own parent line (not a member, not a KIT_PRICE kit). */
export function isItemizedKitParent(line: Pick<Doc<"projectLineItems">, "kitId" | "isKitChild" | "pricingMode">): boolean {
  return !!line.kitId && !line.isKitChild && line.pricingMode === "ITEMIZED";
}

/**
 * `patchNative` derives `lineTotal` from the row's own unit price; an ITEMIZED parent has none, so that would blank
 * the carried total (on a locked job too, where nothing may move it). For such a parent the patch's own `lineTotal`
 * is dropped instead and the carried total is left to `syncItemizedKitTotal`. Returns true when it handled the row.
 */
export function leaveCarriedTotalAlone(
  line: Pick<Doc<"projectLineItems">, "kitId" | "isKitChild" | "pricingMode">,
  set: Record<string, unknown>,
  clear: string[],
): boolean {
  if (!isItemizedKitParent(line)) return false;
  delete set.lineTotal;
  const at = clear.indexOf("lineTotal");
  if (at !== -1) clear.splice(at, 1);
  return true;
}

/**
 * Is this parent line Internal, by its own flag or through its group / category? Reads only the parent's own
 * group and category rows (org-checked: `by_cuid` is global), not the whole project.
 */
async function parentIsInternal(ctx: MutationCtx, parent: Doc<"projectLineItems">): Promise<boolean> {
  if (parent.internal === true) return true;
  const group = parent.groupId
    ? await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", parent.groupId as string)).first()
    : null;
  const ownGroup = group && group.organizationId === parent.organizationId ? group : null;
  const categoryIds = [...new Set([parent.categoryId, ownGroup?.categoryId].filter((c): c is string => !!c))];
  const categories = [];
  for (const id of categoryIds) {
    const c = await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (c && c.organizationId === parent.organizationId) categories.push(c);
  }
  return buildInternalIndex([parent], ownGroup ? [ownGroup] : [], categories).line(parent.id).internal;
}

async function carriedTotal(ctx: MutationCtx, parent: Doc<"projectLineItems">): Promise<number | undefined> {
  if (await parentIsInternal(ctx, parent)) return undefined;
  return itemizedKitTotal(await kitChildrenOf(ctx, parent.organizationId, parent.id));
}

/**
 * Write the derived total onto one ITEMIZED kit parent (a no-op for any other line, on a locked live version,
 * and when it already holds). Members are read here, org-checked.
 */
export async function syncItemizedKitTotal(ctx: MutationCtx, parent: Doc<"projectLineItems">, now: number): Promise<boolean> {
  if (!isItemizedKitParent(parent)) return false;
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", parent.projectId)).first();
  if (!project || project.organizationId !== parent.organizationId) return false;
  if (project.pricingLocked === true && isLiveVersionRow(project, parent.versionId)) return false;
  // An Internal kit bills nothing: its carried total is BLANK (absent, never $0), however its members are priced.
  const total = await carriedTotal(ctx, parent);
  // An ITEMIZED parent carries no price of its own: its members are the price.
  const settled = parent.lineTotal === total && parent.unitPrice === undefined && parent.discount === undefined && parent.discountMode === undefined;
  if (settled) return false;
  await ctx.db.patch(parent._id, { lineTotal: total, unitPrice: undefined, discount: undefined, discountMode: undefined, updatedAt: now });
  return true;
}

/** Sync the ITEMIZED kit a line belongs to: the line itself when it is the parent, its parent when it is a member. */
export async function syncItemizedKitForLine(ctx: MutationCtx, lineId: string, orgId: string, now: number): Promise<boolean> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineId)).first();
  if (!line || line.organizationId !== orgId) return false;
  if (line.isKitChild && line.parentLineItemId && line.childKind !== "ACCESSORY") {
    const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", line.parentLineItemId as string)).first();
    return !!parent && parent.organizationId === orgId && (await syncItemizedKitTotal(ctx, parent, now));
  }
  return syncItemizedKitTotal(ctx, line, now);
}
