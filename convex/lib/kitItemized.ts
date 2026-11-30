import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { kitChildrenOf } from "./kits";
import { itemizedKitTotal } from "./kitMemberPricing";
import { isLiveVersionRow } from "./projectLocks";

/**
 * ITEMIZED kit money: ONE rule, ONE home (BK-E3).
 *
 * `recalcProjectTotals` never counts an `isKitChild` row (it would double-count a KIT_PRICE kit's
 * contents), so the members of an ITEMIZED kit bill ONLY through the kit's own parent line. The rule
 * that makes that true:
 *
 *   an ITEMIZED kit parent's `lineTotal` = the sum of its members' `lineTotal`s, blank when no member is priced.
 *
 * It is DERIVED, never typed. `itemizedKitTotal` is the pure sum; `syncItemizedKitTotal` /
 * `syncItemizedKitForLine` write it onto the parent and are the ONLY way it gets written, called by
 * kit add (`createKitLineItemCore`), the pricing-mode toggle (`kitPricingWrites`), member resync
 * (`reconcileKitLineChildren`), a patch of the parent or a member (`patchNative`) and the stale-rate
 * recalculation (`recalcAutoPricedLinesNative`). Add a new path that changes a member's price = call this.
 *
 * Members are priced from their model's day rate (`itemizedMemberPricing`): the same figure FEATUREDOCS/09
 * has always documented for an ITEMIZED member (`defaultRentalPrice`, which a model's `dailyRate` keeps in
 * sync), one day, times the member's quantity. No rate = BLANK, never a price-looking $0.
 */

/** True when the carried total must not move: the project is missing / foreign, or its pricing is locked on this (live) version. */
async function totalIsFrozen(ctx: MutationCtx, parent: Doc<"projectLineItems">): Promise<boolean> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", parent.projectId)).first();
  if (!project || project.organizationId !== parent.organizationId) return true;
  return project.pricingLocked === true && isLiveVersionRow(project, parent.versionId);
}

/**
 * Write the derived total onto one ITEMIZED kit parent (a no-op for any other line, and when it already holds).
 * `members` may be passed when the caller has just read them; otherwise they are read here, org-checked.
 */
async function syncItemizedKitTotal(
  ctx: MutationCtx,
  parent: Doc<"projectLineItems">,
  now: number,
  members?: readonly { lineTotal?: number | null }[],
): Promise<boolean> {
  if (!parent.kitId || parent.isKitChild || parent.pricingMode !== "ITEMIZED") return false;
  // THE PRICING LOCK holds here, in the one place the carried total is written: on a locked LIVE version a
  // member's quantity edit is structural (patchNative never gates it) but it must not move the kit's billed
  // total, so the total stays frozen until the lock is cleared (the same rule `assertPricingUnlocked` states).
  // A non-live version is exempt, exactly as everywhere else.
  if (await totalIsFrozen(ctx, parent)) return false;
  const rows = members ?? (await kitChildrenOf(ctx, parent.organizationId, parent.id));
  const total = itemizedKitTotal(rows);
  // An ITEMIZED parent carries no price of its own: its members are the price.
  const settled = parent.lineTotal === total && parent.unitPrice === undefined && parent.discount === undefined;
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
