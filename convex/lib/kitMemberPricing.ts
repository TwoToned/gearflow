import { roundCurrency } from "./lineTotal";

/**
 * The pure half of ITEMIZED kit pricing (see `kitItemized.ts` for the rule). Kept apart from it so
 * `kits.ts` can price a member without importing the module that imports `kits.ts`.
 */

/** A model's rate for one day of one unit, or `undefined` when it has none. */
export function memberDayRate(model: { defaultRentalPrice?: number | null; dailyRate?: number | null } | null | undefined): number | undefined {
  const rate = model?.defaultRentalPrice ?? model?.dailyRate;
  return rate == null ? undefined : Number(rate);
}

/** One ITEMIZED member's price: its unit price and its line total (both `undefined` when its model has no rate). */
export function itemizedMemberPricing(
  model: { defaultRentalPrice?: number | null; dailyRate?: number | null } | null | undefined,
  quantity: number,
): { unitPrice: number | undefined; lineTotal: number | undefined } {
  const rate = memberDayRate(model);
  if (rate === undefined) return { unitPrice: undefined, lineTotal: undefined };
  return { unitPrice: rate, lineTotal: roundCurrency(rate * quantity) };
}

/** The parent's carried total: the members' `lineTotal` sum, or `undefined` when no member is priced. */
export function itemizedKitTotal(members: readonly { lineTotal?: number | null }[]): number | undefined {
  const priced = members.filter((m) => m.lineTotal != null);
  if (priced.length === 0) return undefined;
  return roundCurrency(priced.reduce((s, m) => s + (m.lineTotal as number), 0));
}

