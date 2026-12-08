import { computeBlendedCharge, inclusiveCalendarDays, serializePriceBreakdown } from "./billingDerivation";
import { computeLineTotal, roundCurrency } from "./lineTotal";

/**
 * The pure half of ITEMIZED kit pricing (see `kitItemized.ts` for the rule). Kept apart from it so
 * `kits.ts` can price a member without importing the module that imports `kits.ts`.
 */

type RatedModel = { dailyRate?: number | null; weeklyRate?: number | null };

/** One ITEMIZED member's price; every field `undefined` = unpriced (never a price-looking $0). */
export type ItemizedMemberPricing = { unitPrice?: number; lineTotal?: number; priceBreakdown?: string };

/**
 * An ITEMIZED member is priced "like any gear line" (owner decision 2026-12-01): the date-blended day/week
 * charge (`computeBlendedCharge`) over the job's chargeable days, times the member's quantity, billed at
 * duration 1 (the blended charge already bakes in the whole window). Guarded on the model actually having a
 * rate (`dailyRate != null || weeklyRate != null`): with neither, `computeBlendedCharge` would return `0`,
 * which would write a price-looking $0 plus a `priceBreakdown` that looks auto-priced. A missing / foreign
 * model (the caller passes `null`) is unpriced too.
 */
export function itemizedMemberPricing(model: RatedModel | null | undefined, quantity: number, chargeableDays: number): ItemizedMemberPricing {
  if (!model || (model.dailyRate == null && model.weeklyRate == null)) return {};
  const { perUnitCharge, breakdown } = computeBlendedCharge({
    chargeableDays,
    dailyRate: model.dailyRate ?? null,
    weeklyRate: model.weeklyRate ?? null,
  });
  return {
    unitPrice: perUnitCharge,
    lineTotal: computeLineTotal(perUnitCharge, quantity, 1, undefined) ?? undefined,
    priceBreakdown: serializePriceBreakdown(breakdown),
  };
}

/** The parent's carried total: the members' `lineTotal` sum, or `undefined` when no member is priced (blank, never $0). */
export function itemizedKitTotal(members: readonly { lineTotal?: number | null; status?: string | null; internal?: boolean | null }[]): number | undefined {
  // An Internal member bills nothing (a member only ever follows its parent, so this is belt and braces).
  const priced = members.filter((m) => m.status !== "CANCELLED" && m.internal !== true && m.lineTotal != null);
  if (priced.length === 0) return undefined;
  return roundCurrency(priced.reduce((s, m) => s + (m.lineTotal as number), 0));
}

/** The job's chargeable days, as every auto-priced gear line counts them (missing dates = 1 day). */
export function projectChargeableDays(project: { rentalStartDate?: number | null; rentalEndDate?: number | null } | null | undefined): number {
  return inclusiveCalendarDays(project?.rentalStartDate, project?.rentalEndDate);
}
