/**
 * Exact Undo for the kit writes that REMOVE members: `Remove from kit` (one asset, one bulk row) and
 * `Retire kit` (which releases every member). The forward write records a snapshot of exactly what it
 * released in its own audit row (`details.kitUndo`); the Undo (`kitUndoWrites.ts`) takes ids only and
 * reads that snapshot back, then restores a member ONLY while its asset is still exactly as the release
 * left it (no kit, the released status, the release's own `updatedAt` stamp). Anything that moved on makes
 * the whole Undo refuse, changing nothing. Same shape as `convex/lib/fieldEditUndo.ts`: author, server
 * window, once marker, compare-and-set.
 */
import { readAllOrRefuse, MAX_KIT_MEMBER_ROWS } from "./boundedRead";
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { adjustBulkAvailability } from "./inventory";
import { bumpAssetCounters } from "./counters";
import { assertWithinUndoWindow } from "./undoWindow";
import { nextStatusUnlessRetired } from "./assetRetire";

export interface AssetMemberSnap {
  assetId: string;
  memberId: string;
  position?: string;
  notes?: string;
  addedById: string;
  addedAt?: number;
  /** The asset's status BEFORE the release (a release moves it to AVAILABLE unless retired). */
  priorStatus: string;
}
export interface BulkMemberSnap {
  id: string;
  bulkAssetId: string;
  quantity: number;
  position?: string;
  notes?: string;
  addedById: string;
  addedAt?: number;
}
export interface KitUndoSnap {
  kind: "retire" | "remove-asset" | "remove-bulk";
  serverSavedAt: number;
  authorId: string;
  /** The `now` the forward write stamped on the kit and every asset it released. */
  stamp: number;
  priorKitStatus?: string;
  priorKitIsActive?: boolean;
  assets: AssetMemberSnap[];
  bulk: BulkMemberSnap[];
}

const refuse = (code: string, message: string) => new ConvexError({ code, message });
export const KIT_CHANGED = (what: string) => refuse("KIT_CHANGED", `${what} changed since, so it was kept as it is.`);

/** Every member of a kit (org-checked), as the snapshot a release will be undone from. */
export async function snapshotMembers(ctx: MutationCtx, orgId: string, kitId: string, only?: { assetId?: string; bulkItemId?: string }) {
  const assets: AssetMemberSnap[] = [];
  const bulk: BulkMemberSnap[] = [];
  // `only` names ONE member: the other kind is not part of that removal.
  const wantAssets = !only || only.assetId != null;
  const wantBulk = !only || only.bulkItemId != null;
  const serial = !wantAssets ? [] : (await readAllOrRefuse(ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)), MAX_KIT_MEMBER_ROWS, "This kit's serial members")).filter(
    (m) => m.organizationId === orgId && (!only?.assetId || m.assetId === only.assetId),
  );
  for (const m of serial) {
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", m.assetId)).unique();
    if (!asset || asset.organizationId !== orgId) continue;
    assets.push({ assetId: m.assetId, memberId: m.id, position: m.position, notes: m.notes, addedById: m.addedById, addedAt: m.addedAt, priorStatus: asset.status ?? "AVAILABLE" });
  }
  const rows = !wantBulk ? [] : (await readAllOrRefuse(ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)), MAX_KIT_MEMBER_ROWS, "This kit's bulk members")).filter(
    (m) => m.organizationId === orgId && (!only?.bulkItemId || m.id === only.bulkItemId),
  );
  for (const m of rows) bulk.push({ id: m.id, bulkAssetId: m.bulkAssetId, quantity: m.quantity, position: m.position, notes: m.notes, addedById: m.addedById, addedAt: m.addedAt });
  return { assets, bulk };
}

/** The snapshot an Undo reads, after the org / entity / once / window / author gates. */
export async function loadKitUndoSnap(
  ctx: MutationCtx,
  a: { orgId: string; kitId: string; auditId: string },
  userId: string,
  kind: KitUndoSnap["kind"],
): Promise<KitUndoSnap> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
  const snap = (row?.details as { kitUndo?: KitUndoSnap } | undefined)?.kitUndo;
  if (!row || row.organizationId !== a.orgId || row.entityType !== "kit" || row.entityId !== a.kitId || !snap || snap.kind !== kind) {
    throw refuse("NOT_FOUND", "That change was not found, so it can't be undone.");
  }
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", `undo:${a.auditId}`)).first();
  if (marker && marker.organizationId === a.orgId) throw refuse("ALREADY_UNDONE", "That change was already undone.");
  assertWithinUndoWindow(snap.serverSavedAt, Date.now(), "change");
  if (snap.authorId !== userId) throw refuse("NOT_YOURS", "Only the person who made the change can undo it.");
  return snap;
}

/** Put the released members back, but only if each is still exactly as the release left it. Throws (rolling back) otherwise. */
export async function restoreMembers(ctx: MutationCtx, orgId: string, kitId: string, snap: KitUndoSnap, now: number): Promise<void> {
  for (const m of snap.assets) {
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", m.assetId)).unique();
    if (!asset || asset.organizationId !== orgId) throw KIT_CHANGED("An item");
    const released = nextStatusUnlessRetired(m.priorStatus, "AVAILABLE");
    if (asset.kitId || asset.updatedAt !== snap.stamp || (asset.status ?? "AVAILABLE") !== released) throw KIT_CHANGED(`${asset.assetTag}`);
    const taken = await ctx.db.query("kitSerializedItems").withIndex("by_organizationId_assetId", (q) => q.eq("organizationId", orgId).eq("assetId", m.assetId)).first();
    if (taken) throw KIT_CHANGED(`${asset.assetTag}`);
    const status = m.priorStatus as NonNullable<typeof asset.status>;
    await ctx.db.patch(asset._id, { kitId, status, updatedAt: now });
    await bumpAssetCounters(ctx, orgId, asset, { ...asset, status });
    await ctx.db.insert("kitSerializedItems", { id: m.memberId, organizationId: orgId, kitId, assetId: m.assetId, position: m.position, notes: m.notes, addedById: m.addedById, addedAt: m.addedAt });
  }
  for (const m of snap.bulk) {
    const taken = await ctx.db.query("kitBulkItems").withIndex("by_cuid", (q) => q.eq("id", m.id)).first();
    if (taken) throw KIT_CHANGED("A bulk item");
    // The guarded decrement refuses (rolling the whole Undo back) if the stock was used since.
    await adjustBulkAvailability(ctx, orgId, [{ bulkAssetId: m.bulkAssetId, delta: -m.quantity }]);
    await ctx.db.insert("kitBulkItems", { id: m.id, organizationId: orgId, kitId, bulkAssetId: m.bulkAssetId, quantity: m.quantity, position: m.position, notes: m.notes, addedById: m.addedById, addedAt: m.addedAt });
  }
}
