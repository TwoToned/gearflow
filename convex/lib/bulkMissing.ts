import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { bumpBulkCounters } from "./counters";
import { bulkStatusForTotal } from "./saleStock";

/**
 * Bulk stock reported MISSING on a job return — the ONE writer of `bulkAssets.missingQuantity`.
 *
 * A missing count never came back, so it comes OFF `totalQuantity` (availability reads the total)
 * and is never released to `availableQuantity`. It goes back on the total only by a reverse of that
 * return (Move to Out / Move to Prepped, which put it back where the return took it from) or by
 * `Mark found…` (`bulkAssetsWrites.markFoundNative`, which also puts it on the shelf).
 *
 * Standalone bulk lines only: a kit member's or accessory's bulk is restored by its own path.
 */

async function loadBulk(ctx: MutationCtx, orgId: string, bulkAssetId: string) {
  const doc = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bulkAssetId)).first();
  // `by_cuid` is global: a row of another org is treated as absent.
  if (!doc || doc.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: `Bulk asset ${bulkAssetId} not found` });
  return doc;
}

/** Absent = 0: a zero count is stored as an absent field so "none missing" has one representation. */
const stored = (n: number) => (n > 0 ? n : undefined);

async function moveTotal(ctx: MutationCtx, orgId: string, bulkAssetId: string, delta: { total: number; missing: number; available: number }) {
  const doc = await loadBulk(ctx, orgId, bulkAssetId);
  const totalBefore = doc.totalQuantity ?? 0;
  const totalAfter = Math.max(0, totalBefore + delta.total);
  const patch: Record<string, unknown> = {
    totalQuantity: totalAfter,
    missingQuantity: stored(Math.max(0, (doc.missingQuantity ?? 0) + delta.missing)),
    availableQuantity: Math.max(0, (doc.availableQuantity ?? 0) + delta.available),
  };
  // A RETIRED row keeps its status: stock movement never reinstates it.
  if (doc.status !== "RETIRED" && (totalAfter <= 0 || doc.status === "OUT_OF_STOCK")) patch.status = bulkStatusForTotal(totalAfter);
  await ctx.db.patch(doc._id, patch);
  await bumpBulkCounters(ctx, orgId, { isActive: doc.isActive, totalQuantity: totalBefore }, { isActive: doc.isActive, totalQuantity: totalAfter });
}

/** A return reported `n` of this bulk MISSING: total −n (floored at 0), missing +n, available untouched. */
export async function takeBulkOffStockAsMissing(ctx: MutationCtx, orgId: string, bulkAssetId: string, n: number): Promise<void> {
  if (n <= 0) return;
  await moveTotal(ctx, orgId, bulkAssetId, { total: -n, missing: n, available: 0 });
}

/**
 * Put `n` missing back on the total (missing −n). `toShelf` also makes them available: true when the
 * units are now in the building (Move to Prepped, Mark found), false when they are back on the job
 * (Move to Out, where they count as deployed again).
 */
export async function restoreBulkMissing(ctx: MutationCtx, orgId: string, bulkAssetId: string, n: number, opts: { toShelf: boolean }): Promise<void> {
  if (n <= 0) return;
  await moveTotal(ctx, orgId, bulkAssetId, { total: n, missing: -n, available: opts.toShelf ? n : 0 });
}
