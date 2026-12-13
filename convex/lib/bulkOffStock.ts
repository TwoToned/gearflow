import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { bumpBulkCounters } from "./counters";
import { bulkStatusForTotal } from "./saleStock";
import { adjustBulkAvailability } from "./inventory";

/**
 * Bulk stock that came back MISSING or DAMAGED on a job return — the ONE writer of
 * `bulkAssets.missingQuantity` / `damagedQuantity` (and the job unit's matching counts are written
 * next to each call).
 *
 * Neither can be booked: a missing count never came back, a damaged one is not fit to go out. So
 * both come OFF `totalQuantity` (availability reads the total) and are never released to
 * `availableQuantity`. They go back on the total only by a reverse of that return (Move to Out /
 * Move to Prepped, which put them back where the return took them from) or by `Mark found…` /
 * `Mark repaired…` (`bulkAssetsWrites`, which also put them on the shelf).
 *
 * Standalone bulk lines only: a kit member's or accessory's bulk is restored by its own path.
 */

export type OffStockBucket = "missing" | "damaged";

/** The stored count for each bucket, on `bulkAssets` and `projectLineItemUnits` alike. */
export const OFF_STOCK_FIELD = { missing: "missingQuantity", damaged: "damagedQuantity" } as const satisfies Record<OffStockBucket, string>;

/** Which bucket a return condition puts bulk into; GOOD (or none) goes to the shelf. */
export function offStockBucketFor(condition: string | undefined): OffStockBucket | null {
  if (condition === "MISSING") return "missing";
  if (condition === "DAMAGED") return "damaged";
  return null;
}

async function loadBulk(ctx: MutationCtx, orgId: string, bulkAssetId: string) {
  const doc = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bulkAssetId)).first();
  // `by_cuid` is global: a row of another org is treated as absent.
  if (!doc || doc.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: `Bulk asset ${bulkAssetId} not found` });
  return doc;
}

/** Absent = 0: a zero count is stored as an absent field so "none" has one representation. */
const stored = (n: number) => (n > 0 ? n : undefined);

async function moveTotal(ctx: MutationCtx, orgId: string, bulkAssetId: string, bucket: OffStockBucket, delta: { total: number; bucket: number; available: number }) {
  const doc = await loadBulk(ctx, orgId, bulkAssetId);
  const field = OFF_STOCK_FIELD[bucket];
  const totalBefore = doc.totalQuantity ?? 0;
  const totalAfter = Math.max(0, totalBefore + delta.total);
  const patch: Record<string, unknown> = {
    totalQuantity: totalAfter,
    [field]: stored(Math.max(0, (doc[field] ?? 0) + delta.bucket)),
    availableQuantity: Math.max(0, (doc.availableQuantity ?? 0) + delta.available),
  };
  // A RETIRED row keeps its status: stock movement never reinstates it.
  if (doc.status !== "RETIRED" && (totalAfter <= 0 || doc.status === "OUT_OF_STOCK")) patch.status = bulkStatusForTotal(totalAfter);
  await ctx.db.patch(doc._id, patch);
  await bumpBulkCounters(ctx, orgId, { isActive: doc.isActive, totalQuantity: totalBefore }, { isActive: doc.isActive, totalQuantity: totalAfter });
}

/** A return reported `n` of this bulk missing / damaged: total −n (floored at 0), bucket +n, available untouched. */
export async function takeBulkOffStock(ctx: MutationCtx, orgId: string, bulkAssetId: string, n: number, bucket: OffStockBucket): Promise<void> {
  if (n <= 0) return;
  await moveTotal(ctx, orgId, bulkAssetId, bucket, { total: -n, bucket: n, available: 0 });
}

/**
 * Put `n` of a bucket back on the total (bucket −n). `toShelf` also makes them available: true when
 * the units are now in the building and usable (Move to Prepped, Mark found, Mark repaired), false
 * when they are back on the job (Move to Out, where they count as deployed again).
 */
export async function restoreBulkOffStock(ctx: MutationCtx, orgId: string, bulkAssetId: string, n: number, bucket: OffStockBucket, opts: { toShelf: boolean }): Promise<void> {
  if (n <= 0) return;
  await moveTotal(ctx, orgId, bulkAssetId, bucket, { total: n, bucket: -n, available: opts.toShelf ? n : 0 });
}

type ReturnedBulkUnit = { quantity?: number; returnedQuantity?: number; missingQuantity?: number; damagedQuantity?: number };
type Condition = "GOOD" | "DAMAGED" | "MISSING";

/**
 * The single condition a returned bulk unit's WHOLE returned quantity came back in, or null when it was
 * received as a mixed count (9 good + 1 missing): such a unit has no one condition to correct.
 */
export function uniformReturnCondition(u: ReturnedBulkUnit): Condition | null {
  const returned = u.returnedQuantity ?? 0;
  const missing = u.missingQuantity ?? 0;
  const damaged = u.damagedQuantity ?? 0;
  if (missing === returned && damaged === 0) return "MISSING";
  if (damaged === returned && missing === 0) return "DAMAGED";
  if (missing === 0 && damaged === 0) return "GOOD";
  return null;
}

/**
 * A post-hoc condition correction on a returned standalone bulk unit (`returnsWrites.correctReturnConditionNative`):
 * the WHOLE returned quantity moves to `to` — between the shelf and the missing / damaged buckets — so correcting
 * back to the previous condition (the floor's Undo) is exact. Refuses a unit received as a mixed count
 * (`RETURN_SPLIT_BY_COUNT`), changing nothing. Returns the unit's new bucket counts for the caller's patch.
 */
export async function rebucketReturnedBulkUnit(
  ctx: MutationCtx,
  orgId: string,
  bulkAssetId: string,
  unit: ReturnedBulkUnit,
  to: Condition,
): Promise<{ missingQuantity: number | undefined; damagedQuantity: number | undefined }> {
  const from = uniformReturnCondition(unit);
  if (from === null) {
    throw new ConvexError({
      code: "RETURN_SPLIT_BY_COUNT",
      message: "This was received by count (some good, some not), so it has no single outcome to change. Move it back to Out and receive it again with the right counts.",
    });
  }
  const n = unit.returnedQuantity ?? 0;
  const bucketTo = offStockBucketFor(to);
  if (from !== to && n > 0) await moveWholeCount(ctx, orgId, bulkAssetId, n, offStockBucketFor(from), bucketTo);
  const held = (b: OffStockBucket) => (bucketTo === b && n > 0 ? n : undefined);
  return { missingQuantity: held("missing"), damagedQuantity: held("damaged") };
}

/** Move `n` from one place to another (null = the shelf): off the old bucket onto the total, then into the new one
 *  off the total; the shelf moves only to or from GOOD. */
async function moveWholeCount(ctx: MutationCtx, orgId: string, bulkAssetId: string, n: number, from: OffStockBucket | null, to: OffStockBucket | null) {
  if (from) await restoreBulkOffStock(ctx, orgId, bulkAssetId, n, from, { toShelf: to === null });
  if (!to) return;
  if (!from) await adjustBulkAvailability(ctx, orgId, [{ bulkAssetId, delta: -n }]);
  await takeBulkOffStock(ctx, orgId, bulkAssetId, n, to);
}
