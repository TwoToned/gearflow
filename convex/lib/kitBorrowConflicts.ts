import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { liveKitBookings } from "./availabilityCore";
import { loadBorrowedMembers, loadBorrowsForAsset, type KitBorrow } from "./kitBorrow";
import { getProjectWindow } from "./projectWindow";
import { unlimitedBudget } from "./readBudget";

/**
 * Kit-borrow double-bookings for `reservationConflicts.projectConflicts`: the same two facts `findKitConflict` reads
 * (a kit's live bookings, a kit's borrowed members), asked from the job's side. No second clash formula: the booking
 * rule is `liveKitBookings`, the borrow rule is `loadBorrowedMembers` / `loadBorrowsForAsset`.
 */
export type KitBorrowConflict = {
  lineItemId: string;
  assetId: string;
  assetTag: string;
  modelId: string | null;
  conflictingProject: Doc<"projects">;
  conflictingLineItemId: string;
};

const overlaps = (w: { start: number | null; end: number | null }, startMs: number, endMs: number): boolean =>
  w.start === null || w.end === null || (w.start <= endMs && w.end >= startMs);

/** The slice of an asset / kit line these reads need (the org graph carries them as `CAsset` / `CLine`). */
export type HeldAsset = { id: string; assetTag: string; modelId?: string | null; kitId?: string | null };
export type BookedKitLine = { id: string; kitId?: string | null };

type Opts = { orgId: string; projectId: string; startMs: number; endMs: number; now: number };

type Booking = Awaited<ReturnType<typeof liveKitBookings>>[number];

/** Bookings of the borrow's hold window among the kit's live bookings on other jobs. */
const overlappingBookings = (bookings: Booking[], projectId: string, b: KitBorrow): Booking[] =>
  bookings.filter(
    (k) => k.project.id !== projectId && overlaps(getProjectWindow(k.project), b.holdStart ?? Number.NEGATIVE_INFINITY, b.holdEnd ?? Number.POSITIVE_INFINITY),
  );

/** This job borrowed a kit member that its kit's own (other) jobs have booked while the borrow's hold overlaps them. */
async function borrowedHereClashes(ctx: Pick<QueryCtx, "db">, o: Opts, assets: HeldAsset[], res: Result): Promise<void> {
  const bookingsByKit = new Map<string, Booking[]>();
  for (const asset of assets) {
    if (!asset.kitId) continue;
    const borrows = await loadBorrowsForAsset(ctx, o.orgId, asset.id, o.now);
    if (borrows === null) {
      res.cut = true;
      continue;
    }
    const here = borrows.filter((b) => b.projectId === o.projectId);
    if (here.length === 0) continue;
    const bookings = bookingsByKit.get(asset.kitId) ?? (await liveKitBookings(ctx, o.orgId, asset.kitId));
    bookingsByKit.set(asset.kitId, bookings);
    for (const b of here) {
      for (const hit of overlappingBookings(bookings, o.projectId, b)) {
        res.rows.push({ lineItemId: b.lineItemId, assetId: asset.id, assetTag: asset.assetTag, modelId: asset.modelId ?? null, conflictingProject: hit.project, conflictingLineItemId: hit.line.id });
      }
    }
  }
}

/** One borrow of a booked kit's member, as the booked job's conflict row (`null` when the borrowing job is not in the org). */
async function clashOfBorrow(ctx: Pick<QueryCtx, "db">, o: Opts, lineId: string, b: KitBorrow): Promise<KitBorrowConflict | null> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", b.projectId)).first();
  if (!project || project.organizationId !== o.orgId) return null;
  const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", b.assetId)).first();
  const modelId = asset?.organizationId === o.orgId ? (asset.modelId ?? null) : null;
  return { lineItemId: lineId, assetId: b.assetId, assetTag: b.assetTag, modelId, conflictingProject: project, conflictingLineItemId: b.lineItemId };
}

/** This job books a kit whose member is borrowed onto another job whose hold overlaps. */
async function bookedKitClashes(ctx: Pick<QueryCtx, "db">, o: Opts, kitLines: BookedKitLine[], res: Result): Promise<void> {
  for (const line of kitLines) {
    if (!line.kitId) continue;
    const borrows = await loadBorrowedMembers(ctx, o.orgId, line.kitId, unlimitedBudget(), o.now);
    if (borrows === null) {
      res.cut = true;
      continue;
    }
    for (const b of borrows.filter((x) => x.projectId !== o.projectId && overlaps({ start: x.holdStart, end: x.holdEnd }, o.startMs, o.endMs))) {
      const c = await clashOfBorrow(ctx, o, line.id, b);
      if (c) res.rows.push(c);
    }
  }
}

/** `cut`: a read could not cover the kit-borrow answer, so a clean result is UNKNOWN, never "no conflicts". */
type Result = { rows: KitBorrowConflict[]; cut: boolean };

export async function kitBorrowConflicts(
  ctx: Pick<QueryCtx, "db">,
  o: Opts,
  heldAssets: HeldAsset[],
  kitLines: BookedKitLine[],
): Promise<Result> {
  const res: Result = { rows: [], cut: false };
  await borrowedHereClashes(ctx, o, heldAssets, res);
  await bookedKitClashes(ctx, o, kitLines, res);
  return res;
}
