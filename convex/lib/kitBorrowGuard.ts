import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { findKitConflict, kitBookedOnAnotherJob, liveKitBookings } from "./availabilityCore";
import { lineIsUnderKit, loadBorrowsForAsset } from "./kitBorrow";
import { getProjectWindow, type ProjectWindow } from "./projectWindow";

type Ctx = Pick<QueryCtx, "db">;

/** THE `ASSET_IN_KIT` refusal (one code, message and shape for every path that may not put a kit member on a line). */
export function assetInKitError(kitTag: string): ConvexError<{ code: string; title: string; message: string; hint: string }> {
  return new ConvexError({
    code: "ASSET_IN_KIT",
    title: "Asset is in a kit",
    message: `This asset belongs to Kit ${kitTag}.`,
    hint: "Add the Kit to the project instead, or remove the asset from the Kit first.",
  });
}

const gateError = (code: string, title: string, message: string, hint: string) => new ConvexError({ code, title, message, hint });

async function kitOf(ctx: Ctx, orgId: string, kitId: string): Promise<Doc<"kits"> | null> {
  const kit = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", kitId)).first();
  return kit && kit.organizationId === orgId ? kit : null;
}

const UNAVAILABLE_KIT_STATUSES = new Set(["RETIRED", "CHECKED_OUT", "IN_MAINTENANCE"]);

async function bookedElsewhere(ctx: Ctx, orgId: string, kit: Doc<"kits">, projectId: string, window: ProjectWindow, now: number): Promise<Doc<"projects"> | null | "unknown" | "dateless"> {
  const { start, end } = window;
  if (start == null || end == null) return (await kitBookedOnAnotherJob(ctx, orgId, kit.id, projectId)) ? "dateless" : null;
  const clash = await findKitConflict(ctx, { kitId: kit.id, orgId, excludeProjectId: projectId, rentalStart: start, rentalEnd: end, now });
  if (!clash || clash.via === "borrow") return null;
  return clash.via === "unknown" ? "unknown" : clash.project;
}

/** Another job already holds THIS unit (a borrow elsewhere) over this job's window (or either side is dateless). */
async function assertNotBorrowedElsewhere(
  ctx: Ctx,
  a: { orgId: string; projectId: string; asset: Doc<"assets">; kit: Doc<"kits">; window: ProjectWindow; now: number },
): Promise<void> {
  const borrows = await loadBorrowsForAsset(ctx, a.orgId, a.asset.id, a.now);
  const refuse = (message: string) => gateError("KIT_MEMBER_BORROWED", "Unit is on another job", message, "Return the unit from that job, or take a unit from another kit.");
  if (borrows === null) throw refuse(`Kit ${a.kit.assetTag}: could not check borrowed members, try again`);
  const { start, end } = a.window;
  const other = borrows.find(
    (b) => b.projectId !== a.projectId && (start == null || end == null || b.holdStart === null || b.holdEnd === null || (b.holdStart <= end && b.holdEnd >= start)),
  );
  if (other) throw refuse(`Kit ${a.kit.assetTag}: ${a.asset.assetTag} is on job #${other.projectNumber}`);
}

/** Packing a kit's OWN member into the kit: refused while that unit is borrowed onto a job (a cut read fails CLOSED). */
export async function assertKitMemberNotBorrowed(ctx: Ctx, a: { orgId: string; assetId: string; now: number }): Promise<void> {
  const borrows = await loadBorrowsForAsset(ctx, a.orgId, a.assetId, a.now);
  const refuse = (message: string) => gateError("KIT_MEMBER_BORROWED", "Unit is on another job", message, "Return the unit from that job, or take a unit from another kit.");
  if (borrows === null) throw refuse("Could not check borrowed members, try again");
  if (borrows[0]) throw refuse(`${borrows[0].assetTag} is on job #${borrows[0].projectNumber}`);
}

/**
 * Borrowing `asset` (a kit member) onto `line` at pick. The model must match the line, the kit must be on the shelf, and the
 * kit must not be booked on another live job over this job's dates (a dateless job: on any). A cut read fails CLOSED.
 * This unit already borrowed by another job over the window refuses KIT_MEMBER_BORROWED; another member borrowed elsewhere does not.
 */
export async function assertMayBorrow(
  ctx: Ctx,
  a: { orgId: string; projectId: string; line: Doc<"projectLineItems">; asset: Doc<"assets">; now: number },
): Promise<void> {
  const { orgId, line, asset } = a;
  const kit = asset.kitId ? await kitOf(ctx, orgId, asset.kitId) : null;
  if (!kit) throw assetInKitError(asset.kitId ?? "?");
  assertKitMayLend(kit, line, asset);
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).first();
  if (!project || project.organizationId !== orgId) throw assetInKitError(kit.assetTag);
  // The kit is on THIS job: its slot is that unit's place, so it may not also fill a loose line here.
  if ((await liveKitBookings(ctx, orgId, kit.id)).some((b) => b.project.id === a.projectId)) throw assetInKitError(kit.assetTag);
  const window = getProjectWindow(project);
  await assertNotBorrowedElsewhere(ctx, { orgId, projectId: a.projectId, asset, kit, window, now: a.now });
  await assertKitNotBooked(ctx, { orgId, kit, projectId: a.projectId, window, now: a.now });
}

/** Model must match the line; the kit must be on the shelf. */
function assertKitMayLend(kit: Doc<"kits">, line: Doc<"projectLineItems">, asset: Doc<"assets">): void {
  if (!line.modelId || line.modelId !== asset.modelId) {
    throw gateError("KIT_BORROW_MODEL_MISMATCH", "Wrong model", `${asset.assetTag} is a different model from this line.`, "Pick a unit of the line's model.");
  }
  if (!kit.isActive || UNAVAILABLE_KIT_STATUSES.has(kit.status as string)) {
    throw gateError("KIT_UNAVAILABLE", "Kit is unavailable", `Kit ${kit.assetTag} is not available to borrow from.`, "Take a unit from another kit, or a loose one.");
  }
}

async function assertKitNotBooked(ctx: Ctx, a: { orgId: string; kit: Doc<"kits">; projectId: string; window: ProjectWindow; now: number }): Promise<void> {
  const clash = await bookedElsewhere(ctx, a.orgId, a.kit, a.projectId, a.window, a.now);
  if (clash === null) return;
  const hint = "Take a unit from another kit, or move one of the jobs.";
  if (clash === "unknown") {
    throw gateError("KIT_BOOKED_ELSEWHERE", "Kit is booked elsewhere", `Kit ${a.kit.assetTag}: could not check its bookings, try again`, "Try again in a moment.");
  }
  const job = clash === "dateless" ? "another job" : `job #${clash.projectNumber}`;
  throw gateError("KIT_BOOKED_ELSEWHERE", "Kit is booked elsewhere", `Kit ${a.kit.assetTag} is booked on ${job}.`, hint);
}

/** True when a borrow unit for this asset is already on the line. `null` = the read was cut (unknown). */
async function alreadyBorrowedOnto(ctx: Ctx, orgId: string, lineId: string, assetId: string, now: number): Promise<boolean | null> {
  const borrows = await loadBorrowsForAsset(ctx, orgId, assetId, now);
  return borrows === null ? null : borrows.some((b) => b.lineItemId === lineId);
}

/**
 * The ONE guard on every path that puts a serialised asset on a line. No-op for a loose asset and for a line under the
 * asset's own kit. A borrow already on this line is allowed (deploy, re-prep); `borrowFromKit` starts one (assertMayBorrow);
 * anything else is `ASSET_IN_KIT`. The kit's catalogue contents are never touched.
 */
export async function assertSerialisedAssetMayJoinLine(
  ctx: Ctx,
  a: { orgId: string; line: Doc<"projectLineItems">; asset: Doc<"assets">; borrowFromKit: boolean; now: number },
): Promise<void> {
  const { orgId, line, asset } = a;
  if (!asset.kitId) return;
  if (await lineIsUnderKit(ctx, orgId, line, asset.kitId)) return;
  const kit = await kitOf(ctx, orgId, asset.kitId);
  if (!kit) return; // a dangling kit id on the asset: nothing to protect
  const already = await alreadyBorrowedOnto(ctx, orgId, line.id, asset.id, a.now);
  if (already === true) return;
  if (already === null || !a.borrowFromKit) throw assetInKitError(kit.assetTag);
  await assertMayBorrow(ctx, { orgId, projectId: line.projectId, line, asset, now: a.now });
}
