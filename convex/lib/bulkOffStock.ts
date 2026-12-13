import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { bumpBulkCounters } from "./counters";
import { bulkStatusForTotal } from "./saleStock";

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
