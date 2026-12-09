import type { QueryCtx } from "../_generated/server";

/** How many bulk rows one count reads before it prints `n+` instead of an exact number. */
export const BULK_ROW_READ_CAP = 1000;

/**
 * The Assets page's own figure (owner 2026-12-09): one per active serialised asset plus one per active BULK ROW,
 * never the bulk rows' quantities (`147` on the page, not the `320` units). The More sheet's Assets row and Home's
 * Gear deployed tile read it, so neither disagrees with the page they open.
 *
 * `activeAssets` is the live O(1) counter; bulk rows have no counter, so they are counted from the org index,
 * capped at `BULK_ROW_READ_CAP` (a cut sets `truncated`, the caller prints `n+`).
 */
export async function activeBulkRowCount(ctx: QueryCtx, orgId: string): Promise<{ count: number; truncated: boolean }> {
  const rows = await ctx.db
    .query("bulkAssets")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId))
    .take(BULK_ROW_READ_CAP + 1);
  const truncated = rows.length > BULK_ROW_READ_CAP;
  const read = truncated ? rows.slice(0, BULK_ROW_READ_CAP) : rows;
  // The Assets list's own active test (`isActive ?? true`).
  return { count: read.filter((b) => b.isActive !== false).length, truncated };
}

/** The stats bundle's two fields: rows (serialised counter + bulk rows), and whether the bulk read was cut. Zero until seeded. */
export async function assetRowStats(
  ctx: QueryCtx,
  orgId: string,
  activeAssets: number,
  ready: boolean,
): Promise<{ assetRows: number; assetRowsTruncated: boolean }> {
  if (!ready) return { assetRows: 0, assetRowsTruncated: false };
  const bulk = await activeBulkRowCount(ctx, orgId);
  return { assetRows: activeAssets + bulk.count, assetRowsTruncated: bulk.truncated };
}
