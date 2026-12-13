import { isKitParent, modelDisplayName, type LineItem } from "@/components/warehouse/warehouse-types";

/**
 * Receiving part of ONE line on the warehouse job page's Out stage (10 mic belts out, 9 back): the
 * count is split across Good / Damaged / Missing and whatever is not counted stays Out. Pure: the
 * dialog validates with it and the stage action turns it into the existing `checkInItems` items
 * (one per non-zero condition; the server honours `quantity`). No new write.
 */
export interface SplitCounts { good: number; damaged: number; missing: number }
/** `offStock`: a standalone bulk line, whose Damaged / Missing counts come off stock (bulkOffStock.ts on the server). */
export interface SplitTarget { lineItemId: string; assetId?: string; name: string; out: number; offStock: boolean }

const SPLIT_CONDITIONS = [
  ["good", "GOOD"],
  ["damaged", "DAMAGED"],
  ["missing", "MISSING"],
] as const;

/** The one line a Receive can be split on: every key is a unit key (`id:i`) of the same line, more than one
 *  of them, and the line is not a kit parent (a kit returns whole, through its own path). Else null. */
export function returnSplitTarget(lineItems: readonly LineItem[], keys: readonly string[]): SplitTarget | null {
  if (keys.length < 2 || keys.some((k) => !k.includes(":"))) return null;
  const ids = new Set(keys.map((k) => k.split(":")[0]));
  if (ids.size !== 1) return null;
  const li = lineItems.find((l) => l.id === [...ids][0]);
  if (!li || isKitParent(li)) return null;
  return { lineItemId: li.id, assetId: li.assetId || undefined, name: modelDisplayName(li), out: keys.length, offStock: !!li.bulkAssetId && !li.isKitChild };
}

const total = (c: SplitCounts) => c.good + c.damaged + c.missing;

/** Units the split leaves Out for later. */
export const splitStillOut = (out: number, c: SplitCounts) => out - total(c);

/** Whole, non-negative counts; at least one received; never more than is out. */
export function splitValid(out: number, c: SplitCounts): boolean {
  const parts = [c.good, c.damaged, c.missing];
  return parts.every((n) => Number.isInteger(n) && n >= 0) && total(c) >= 1 && total(c) <= out;
}

/** The `checkInItems` items for a split: one per non-zero condition, notes on Damaged / Missing only. */
export function splitReturnItems(
  target: { lineItemId: string; assetId?: string },
  c: SplitCounts,
  notes?: string,
): Array<{ lineItemId: string; assetId?: string; returnCondition: "GOOD" | "DAMAGED" | "MISSING"; quantity: number; notes?: string }> {
  return SPLIT_CONDITIONS.flatMap(([key, returnCondition]) => {
    const quantity = c[key];
    if (quantity <= 0) return [];
    const note = returnCondition !== "GOOD" && notes ? { notes } : {};
    return [{ lineItemId: target.lineItemId, assetId: target.assetId, returnCondition, quantity, ...note }];
  });
}
