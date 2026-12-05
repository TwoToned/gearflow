import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { DEAD_PROJECT_STATUSES, findKitConflict } from "./availabilityCore";
import { lineIsUnderKit, loadBorrowsForAsset } from "./kitBorrow";
import { getProjectWindow } from "./projectWindow";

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

/** A dateless job has no window to test, so ANY live parent kit line on another live job is a booking. */
async function kitBookedAnywhere(ctx: Ctx, orgId: string, kitId: string, projectId: string): Promise<boolean> {
  // VERSION-SCOPE: all-versions read through by_kitId; each line is joined to its own project's LIVE version below.
  const lines = await ctx.db.query("projectLineItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)).collect();
  for (const li of lines) {
    if (li.organizationId !== orgId || li.isKitChild || li.status === "CANCELLED" || li.projectId === projectId) continue;
    const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", li.projectId)).first();
    if (!p || p.organizationId !== orgId || p.isTemplate || DEAD_PROJECT_STATUSES.includes(p.status ?? "")) continue;
    if (li.versionId != null && li.versionId === p.liveVersionId) return true;
  }
  return false;
}

async function bookedElsewhere(ctx: Ctx, orgId: string, kit: Doc<"kits">, projectId: string, now: number): Promise<Doc<"projects"> | null | "unknown" | "dateless"> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) return null;
  const { start, end } = getProjectWindow(project);
  if (start == null || end == null) return (await kitBookedAnywhere(ctx, orgId, kit.id, projectId)) ? "dateless" : null;
  const clash = await findKitConflict(ctx, { kitId: kit.id, orgId, excludeProjectId: projectId, rentalStart: start, rentalEnd: end, now });
  if (!clash || clash.via === "borrow") return null;
  return clash.via === "unknown" ? "unknown" : clash.project;
}

/**
 * Borrowing `asset` (a kit member) onto `line` at pick. The model must match the line, the kit must be on the shelf, and the
 * kit must not be booked on another live job over this job's dates (a dateless job: on any). A cut read fails CLOSED.
 * Another member already borrowed elsewhere does NOT block borrowing a different unit.
 */
export async function assertMayBorrow(
  ctx: Ctx,
  a: { orgId: string; projectId: string; line: Doc<"projectLineItems">; asset: Doc<"assets">; now: number },
): Promise<void> {
  const { orgId, line, asset } = a;
  const kit = asset.kitId ? await kitOf(ctx, orgId, asset.kitId) : null;
  if (!kit) throw assetInKitError(asset.kitId ?? "?");
  if (!line.modelId || line.modelId !== asset.modelId) {
    throw gateError("KIT_BORROW_MODEL_MISMATCH", "Wrong model", `${asset.assetTag} is a different model from this line.`, "Pick a unit of the line's model.");
  }
  if (!kit.isActive || UNAVAILABLE_KIT_STATUSES.has(kit.status as string)) {
    throw gateError("KIT_UNAVAILABLE", "Kit is unavailable", `Kit ${kit.assetTag} is not available to borrow from.`, "Take a unit from another kit, or a loose one.");
  }
  const clash = await bookedElsewhere(ctx, orgId, kit, a.projectId, a.now);
  if (clash === "unknown") {
    throw gateError("KIT_BOOKED_ELSEWHERE", "Kit is booked elsewhere", `Kit ${kit.assetTag}: could not check its bookings, try again`, "Try again in a moment.");
  }
  if (clash === "dateless" || clash) {
    const job = clash === "dateless" ? "another job" : `job #${clash.projectNumber}`;
    throw gateError("KIT_BOOKED_ELSEWHERE", "Kit is booked elsewhere", `Kit ${kit.assetTag} is booked on ${job}.`, "Take a unit from another kit, or move one of the jobs.");
  }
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
