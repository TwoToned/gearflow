import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireService } from "./lib/auth";
import { bumpAssetCounters } from "./lib/counters";
import { LocationMovements, stampLocationMovement } from "./lib/locationMovement";
import { assertTestTagAllowsCheckout } from "./lib/testtag";
import { adjustBulkAvailability } from "./lib/inventory";
import { restoreBulkOffStock } from "./lib/bulkOffStock";
import { type CheckInItem, type CheckInItemType, itemGroupKey, distributeReturn } from "./lib/bulkCheckin";
import {
  ensureSerialisedUnit,
  ensureBulkUnit,
  expandAccessoriesForAsset,
  syncLineItemRollup,
  returnLineUnits,
  checkinAccessoryChildren,
  syncContainerStatuses,
  returnAccessoryUnits,
  loadAccessoryUnits,
  customUnitScope,
  ensureCustomUnitAccessories,
  removeCustomUnitAccessories,
  assetStatusFromReturnCondition,
  returnLocationFor,
} from "./lib/fulfillment";
import { isRelocatedAccessoryUnit, parentContainerResolver } from "./lib/accessoryRelocation";
import { lineOutQuantity, nextOrdinal } from "./lib/lineItemUnits";
import { assertModelNotArchived } from "./lib/modelArchive";
import { nextStatusUnlessRetired } from "./lib/assetRetire";
import { getKitByCuid as kitByCuid } from "./lib/kits";
import { loadBorrowedMembers } from "./lib/kitBorrow";
import { assertSerialisedAssetMayJoinLine } from "./lib/kitBorrowGuard";
import { hasNonBorrowGap, loadKitBookingGate } from "./lib/kitState";
import { unlimitedBudget } from "./lib/readBudget";
import { resolveLiveVersionIdForProject, versionRows } from "./lib/versionScope";
import { mutation } from "./lib/functions";

/**
 * Warehouse checkout / check-in — Convex port of warehouse.ts checkOutItems /
 * checkInItems (Phase C mega-flip). Each was one Prisma $transaction coupling
 * asset.status + unit status + line rollup; here it's one atomic Convex mutation
 * (serializable → OCC prevents two projects deploying the same asset). The T&T
 * compliance gate (was a Convex query mid-tx) is inlined via ctx.db
 * (lib/testtag.ts). Scan logs are written in-mutation (assetScanLogs is Convex).
 * Permissions / activity-log / model-attach stay in the server action.
 */

type Ctx = MutationCtx;

async function lineByCuid(ctx: Ctx, id: string) {
  return await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}
async function assetByCuid(ctx: Ctx, id: string) {
  return await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}
async function lineUnits(ctx: Ctx, lineItemId: string) {
  return await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineItemId)).collect();
}
async function unitByCuid(ctx: Ctx, id: string) {
  return await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}
function scanLog(ctx: Ctx, doc: Record<string, unknown>) {
  return ctx.db.insert("assetScanLogs", { id: createId(), ...doc } as never);
}

/**
 * #1296 — the ONE call site for the container status roll-up on the
 * checkout/return path (build plan phase 1c: "called ONCE at the end of
 * checkOutItems/checkInItems/checkOutKit/checkInKit cores"). Collects every
 * distinct `containerId` carried by the given lines' units (a line touched by
 * this batch plus its accessory children — accessories normally inherit the
 * parent's containerId but can be packed into their own box),
 * then asks `syncContainerStatuses` (fulfillment.ts) to flip each container's
 * OWN line item; a flip on an ASSET-kind container also flips its asset here
 * (setAssetsStatus lives in this file, so fulfillment.ts can't call it itself
 * without a circular import).
 */
async function syncContainersForLines(
  ctx: Ctx,
  organizationId: string,
  userId: string,
  now: number,
  lineIds: Iterable<string>,
): Promise<void> {
  const containerIds = new Set<string>();
  for (const lineId of lineIds) {
    for (const u of await lineUnits(ctx, lineId)) {
      if (u.containerId) containerIds.add(u.containerId);
    }
    // Accessories can be packed into a DIFFERENT box than their parent
    // ("Prep accessories only"), so scan the accessory children's own units too.
    for (const child of await childLines(ctx, lineId, organizationId)) {
      if (child.childKind !== "ACCESSORY") continue;
      for (const u of await lineUnits(ctx, child.id)) {
        if (u.containerId) containerIds.add(u.containerId);
      }
    }
  }
  if (containerIds.size === 0) return;
  const flips = await syncContainerStatuses(ctx, containerIds, { organizationId, userId, now });
  for (const flip of flips) {
    if (flip.assetId) {
      await setAssetsStatus(ctx, [flip.assetId], flip.status === "CHECKED_OUT" ? "CHECKED_OUT" : "AVAILABLE", null, false, now);
    }
  }
}

// ── Checkout helpers ─────────────────────────────────────────────────────────

const NON_DEPLOYABLE_ASSET_STATUSES = new Set(["RETIRED", "IN_MAINTENANCE", "LOST", "SOLD"]);

/** Returns "continue" when the asset is already on its own unit (skip finalize). */
async function checkOutSerializedItem(
  ctx: Ctx,
  p: { organizationId: string; lineItemId: string; targetAssetId: string; userId: string; projectLocationId: string | null; projectId: string; notes?: string; now: number },
): Promise<"continue" | "done"> {
  const asset = await assetByCuid(ctx, p.targetAssetId);
  if (!asset || asset.organizationId !== p.organizationId) throw new ConvexError("Asset not found in this organization");
  if (asset.status === "CHECKED_OUT") {
    // `.collect()` + take-first, not `.unique()`: a stray duplicate row on this
    // (lineItemId, assetId) pair must degrade gracefully, not turn this into a
    // masked Convex system error (see fulfillment.ts's ensureSerialisedUnit).
    const ownUnits = await ctx.db
      .query("projectLineItemUnits")
      .withIndex("by_lineItemId_assetId", (q) => q.eq("lineItemId", p.lineItemId).eq("assetId", p.targetAssetId))
      .collect();
    const ownUnit = ownUnits.find((u) => u.status === "CHECKED_OUT") ?? ownUnits[0];
    if (ownUnit && ownUnit.status === "CHECKED_OUT") return "continue";
    throw new ConvexError(`Asset ${asset.assetTag} is already deployed`);
  }
  if (NON_DEPLOYABLE_ASSET_STATUSES.has(asset.status as string)) {
    throw new ConvexError(`Asset ${asset.assetTag} is ${(asset.status as string).replace("_", " ").toLowerCase()} and cannot be deployed`);
  }
  const line = await lineByCuid(ctx, p.lineItemId);
  if (line) await assertSerialisedAssetMayJoinLine(ctx, { orgId: p.organizationId, line, asset, borrowFromKit: false, now: p.now });
  const { id: unitId } = await ensureSerialisedUnit(ctx, { organizationId: p.organizationId, lineItemId: p.lineItemId, assetId: p.targetAssetId });
  const unit = await unitByCuid(ctx, unitId);
  if (unit && unit.status !== "CHECKED_OUT") {
    await ctx.db.patch(unit._id, { status: "CHECKED_OUT", checkedOutAt: p.now, checkedOutById: p.userId, updatedAt: p.now });
  }
  await ctx.db.patch(asset._id, { status: "CHECKED_OUT", ...(p.projectLocationId ? { locationId: p.projectLocationId } : {}), updatedAt: p.now });
  await stampLocationMovement(ctx, asset.organizationId, asset.locationId, p.projectLocationId || undefined, p.now);
  await bumpAssetCounters(ctx, asset.organizationId, asset, { isActive: asset.isActive, status: "CHECKED_OUT" });
  await scanLog(ctx, { organizationId: p.organizationId, assetId: p.targetAssetId, projectId: p.projectId, action: "CHECK_OUT", scannedById: p.userId, scannedAt: p.now, notes: p.notes ?? undefined });
  return "done";
}

async function checkOutBulkItem(
  ctx: Ctx,
  p: { organizationId: string; lineItemId: string; lineItemQuantity: number; bulkAssetId: string; checkoutQty: number; userId: string; projectId: string; notes?: string; now: number; isKitChild: boolean },
): Promise<void> {
  const priorUnits = await lineUnits(ctx, p.lineItemId);
  const priorCheckedOutQty = priorUnits.find((u) => u.bulkAssetId === p.bulkAssetId && u.status === "CHECKED_OUT")?.quantity ?? 0;
  const { id: unitId } = await ensureBulkUnit(ctx, { organizationId: p.organizationId, lineItemId: p.lineItemId, bulkAssetId: p.bulkAssetId, quantity: p.checkoutQty });
  const unit = await unitByCuid(ctx, unitId);
  if (unit) {
    await ctx.db.patch(unit._id, { status: "CHECKED_OUT", quantity: p.checkoutQty, checkedOutAt: p.now, checkedOutById: p.userId, updatedAt: p.now });
  }
  // Standalone (non-kit-child) bulk lines consume the shared shelf pool directly
  // (issue #801 #2) — kit members were already taken out of the pool
  // when added to the kit (kitWrites.addBulkItemNative), and accessory children are
  // out of scope here (see FEATUREDOCS/48's SHIPS_WITH/DEDICATED split); both
  // set isKitChild, so this single flag is the right gate. Deduct only the
  // DELTA over what this line already had checked out, so a repeat/idempotent
  // checkout call for the same total quantity doesn't double-consume stock.
  if (!p.isKitChild) {
    const delta = p.checkoutQty - priorCheckedOutQty;
    if (delta !== 0) {
      await adjustBulkAvailability(ctx, p.organizationId, [{ bulkAssetId: p.bulkAssetId, delta: -delta }]);
    }
  }
  await scanLog(ctx, { organizationId: p.organizationId, bulkAssetId: p.bulkAssetId, projectId: p.projectId, action: "CHECK_OUT", scannedById: p.userId, scannedAt: p.now, notes: p.notes || `Checked out ${p.checkoutQty} of ${p.lineItemQuantity}` });
}

async function checkOutDeployWholeLine(ctx: Ctx, p: { lineItemId: string; lineItemQuantity: number; userId: string; now: number }): Promise<void> {
  const line = await lineByCuid(ctx, p.lineItemId);
  if (line) {
    await ctx.db.patch(line._id, { status: "CHECKED_OUT", checkedOutQuantity: p.lineItemQuantity, checkedOutAt: p.now, checkedOutById: p.userId, updatedAt: p.now });
  }
}

/**
 * Deploy the prepped "generic" units of an untagged multi-quantity line (rows
 * with neither an asset nor a bulk asset — the partial-prep model). Flips up to
 * `want` of them to CHECKED_OUT so a partial deploy leaves the rest waiting.
 * Returns the flipped unit ids, or null when the line has no such units (legacy whole-line deploy).
 */
async function checkOutGenericUnits(
  ctx: Ctx,
  p: { organizationId: string; lineItemId: string; want?: number; userId: string; projectId: string; notes?: string; now: number },
): Promise<string[] | null> {
  const units = (await lineUnits(ctx, p.lineItemId))
    .filter((u) => !u.assetId && !u.bulkAssetId && u.status !== "CHECKED_OUT" && u.status !== "RETURNED" && u.prepStatus === "PACKED")
    .sort((a, b) => a.ordinal - b.ordinal);
  if (units.length === 0) return null;
  const want = p.want ?? units.length;
  const toFlip = units.slice(0, Math.max(1, Math.min(want, units.length)));
  for (const u of toFlip) {
    await ctx.db.patch(u._id, { status: "CHECKED_OUT", checkedOutAt: p.now, checkedOutById: p.userId, updatedAt: p.now });
  }
  await scanLog(ctx, { organizationId: p.organizationId, projectId: p.projectId, action: "CHECK_OUT", scannedById: p.userId, scannedAt: p.now, notes: p.notes || `Deployed ${toFlip.length} unit(s)` });
  return toFlip.map((u) => u.id);
}

type AccessoryUnitRow = Awaited<ReturnType<typeof lineUnits>>[number];

/** Deploy accessory unit rows: T&T gate, skip non-deployable assets, flip to
 *  CHECKED_OUT, scan log. The body shared by the parent cascade and the
 *  unit-level deploy of a relocated accessory. Returns the assets touched. */
async function deployAccessoryUnitRows(
  ctx: Ctx,
  units: AccessoryUnitRow[],
  p: { organizationId: string; projectId: string; userId: string; projectLocationId: string | null; now: number; note: string },
): Promise<string[]> {
  // Gate the accessory units actually flipping now (unit-scoped, like the source).
  await assertTestTagAllowsCheckout(ctx, p.organizationId, {
    assetIds: units.map((u) => u.assetId).filter((x): x is string => !!x),
    bulkAssetIds: units.map((u) => u.bulkAssetId).filter((x): x is string => !!x),
  });

  const assetsTouched: string[] = [];
  for (const u of units) {
    // A lost / retired / in-maintenance accessory must not be silently flipped
    // to CHECKED_OUT (that would erase its state). Leave it behind — it stays
    // unprepped on the line and the operator sees it; the parent still deploys.
    const accAsset = u.assetId ? await assetByCuid(ctx, u.assetId) : null;
    if (accAsset && NON_DEPLOYABLE_ASSET_STATUSES.has(accAsset.status as string)) continue;
    await ctx.db.patch(u._id, { status: "CHECKED_OUT", checkedOutAt: p.now, checkedOutById: p.userId, updatedAt: p.now });
    if (u.assetId) {
      if (accAsset) {
        await ctx.db.patch(accAsset._id, { status: "CHECKED_OUT", ...(p.projectLocationId ? { locationId: p.projectLocationId } : {}), updatedAt: p.now });
        await stampLocationMovement(ctx, accAsset.organizationId, accAsset.locationId, p.projectLocationId || undefined, p.now);
        await bumpAssetCounters(ctx, accAsset.organizationId, accAsset, { isActive: accAsset.isActive, status: "CHECKED_OUT" });
      }
      assetsTouched.push(u.assetId);
      await scanLog(ctx, { organizationId: p.organizationId, assetId: u.assetId, projectId: p.projectId, action: "CHECK_OUT", scannedById: p.userId, scannedAt: p.now, notes: p.note });
    } else if (u.bulkAssetId) {
      await scanLog(ctx, { organizationId: p.organizationId, bulkAssetId: u.bulkAssetId, projectId: p.projectId, action: "CHECK_OUT", scannedById: p.userId, scannedAt: p.now, notes: p.note });
    }
  }
  return assetsTouched;
}

/** Cascade checkout to a parent line's accessory children (per parent unit / whole line).
 *  `includeAccessoryIds`, when given, narrows to only those accessories (by assetId or
 *  bulkAssetId) — the warehouse verified-set / partial-deploy escape hatch (issue #794).
 *  Absent ⇒ every not-yet-deployed accessory unit in scope cascades (today's behaviour). */
async function checkoutAccessoryChildren(
  ctx: Ctx,
  p: {
    organizationId: string; projectId: string; parentLineItemId: string; parentUnitAssetId: string | null; userId: string;
    projectLocationId: string | null; includeAccessoryIds?: Set<string> | null;
    /** Accessory child LINES to leave behind (a kit's extras the deploy gate marked Leave). */
    leaveChildLineIds?: Set<string> | null; now: number;
  },
): Promise<{ assetsTouched: string[] }> {
  const children = (
    // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
    await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", p.parentLineItemId)).collect()
  ).filter((c) => c.organizationId === p.organizationId && c.childKind === "ACCESSORY" && !p.leaveChildLineIds?.has(c.id));
  if (children.length === 0) return { assetsTouched: [] };

  // Accessories packed into a DIFFERENT container than their parent ship with
  // that container (`deployAccessoryUnits`), never silently with the parent.
  const parentContainerOf = parentContainerResolver(await lineUnits(ctx, p.parentLineItemId));
  const units: AccessoryUnitRow[] = [];
  for (const child of children) {
    for (const u of await lineUnits(ctx, child.id)) {
      if (u.status === "CHECKED_OUT") continue;
      if (p.parentUnitAssetId && u.parentUnitAssetId !== p.parentUnitAssetId) continue;
      if (p.includeAccessoryIds && !p.includeAccessoryIds.has(u.assetId ?? u.bulkAssetId ?? child.id)) continue;
      if (isRelocatedAccessoryUnit(u, parentContainerOf(u))) continue;
      units.push(u);
    }
  }
  const assetsTouched = await deployAccessoryUnitRows(ctx, units, {
    organizationId: p.organizationId, projectId: p.projectId, userId: p.userId,
    projectLocationId: p.projectLocationId, now: p.now, note: "Accessory — moved with parent",
  });
  for (const child of children) await syncLineItemRollup(ctx, child.id);
  return { assetsTouched };
}

async function finalizeCheckoutItem(
  ctx: Ctx,
  p: {
    organizationId: string; lineItemId: string; targetAssetId: string | null; projectId: string; userId: string;
    projectLocationId: string | null; includeAccessories: boolean; includeAccessoryIds?: Set<string> | null;
    /** Custom-unit accessory scopes (`customUnitScope`) to deploy instead of one unscoped sweep. */
    accessoryScopes?: string[]; now: number;
  },
): Promise<void> {
  if (p.includeAccessories) {
    if (p.targetAssetId) {
      await expandAccessoriesForAsset(ctx, {
        organizationId: p.organizationId, lineItemId: p.lineItemId, assetId: p.targetAssetId,
        includeAccessoryIds: p.includeAccessoryIds,
      });
    }
    for (const scope of p.accessoryScopes ?? [p.targetAssetId]) {
      await checkoutAccessoryChildren(ctx, {
        organizationId: p.organizationId, projectId: p.projectId, parentLineItemId: p.lineItemId,
        parentUnitAssetId: scope, userId: p.userId, projectLocationId: p.projectLocationId,
        includeAccessoryIds: p.includeAccessoryIds, now: p.now,
      });
    }
  }
  await syncLineItemRollup(ctx, p.lineItemId);
}

/** Batch T&T preflight: gather every asset/bulk id the batch will touch and assert. */
async function gatherTestTagAssetsAndAssert(
  ctx: Ctx,
  organizationId: string,
  projectId: string,
  items: Array<{ lineItemId: string; assetId?: string }>,
): Promise<{
  preflight: Array<{ id: string; assetId?: string; bulkAssetId?: string }>;
  unitsByLine: Map<string, Awaited<ReturnType<typeof lineUnits>>>;
}> {
  const preflightLineItems: Array<{ id: string; assetId?: string; bulkAssetId?: string }> = [];
  // Cache each line's units here so the immediately-following expand stage reuses
  // them instead of re-reading. Safe: both stages run BEFORE any mutation, so the
  // snapshot is stable. (Do NOT extend this cache into the mutating main loop.)
  const unitsByLine = new Map<string, Awaited<ReturnType<typeof lineUnits>>>();
  const assetIds: string[] = [];
  const bulkIds: string[] = [];
  for (const it of items) {
    const li = await lineByCuid(ctx, it.lineItemId);
    if (!li || li.organizationId !== organizationId || li.projectId !== projectId) continue;
    preflightLineItems.push({ id: li.id, assetId: li.assetId, bulkAssetId: li.bulkAssetId });
    if (li.assetId) assetIds.push(li.assetId);
    if (li.bulkAssetId) bulkIds.push(li.bulkAssetId);
    const units = await lineUnits(ctx, li.id);
    unitsByLine.set(li.id, units);
    for (const u of units) {
      if (u.assetId) assetIds.push(u.assetId);
      if (u.bulkAssetId) bulkIds.push(u.bulkAssetId);
    }
    if (it.assetId) assetIds.push(it.assetId);
  }
  await assertTestTagAllowsCheckout(ctx, organizationId, { assetIds, bulkAssetIds: bulkIds });
  return { preflight: preflightLineItems, unitsByLine };
}

/** Expand "deploy whole prepped line" into one item per prepped unit. */
async function expandPrepUnitAssignments(
  ctx: Ctx,
  organizationId: string,
  items: Array<{ lineItemId: string; assetId?: string; quantity?: number; notes?: string; includeAccessoryIds?: string[] }>,
  preflight: Array<{ id: string; assetId?: string; bulkAssetId?: string }>,
  unitsByLine: Map<string, Awaited<ReturnType<typeof lineUnits>>>,
): Promise<Array<{ lineItemId: string; assetId?: string; quantity?: number; notes?: string; includeAccessoryIds?: string[] }>> {
  const out: Array<{ lineItemId: string; assetId?: string; quantity?: number; notes?: string; includeAccessoryIds?: string[] }> = [];
  for (const item of items) {
    if (item.assetId) { out.push(item); continue; }
    const row = preflight.find((l) => l.id === item.lineItemId);
    if (row?.assetId || row?.bulkAssetId) { out.push(item); continue; }
    // Reuse the units gather already read this same (pre-mutation) snapshot;
    // fall back to a read only for a line gather skipped (wrong org/project).
    const lineUnitRows = unitsByLine.get(item.lineItemId) ?? (await lineUnits(ctx, item.lineItemId));
    const tagged = lineUnitRows.filter((u) => u.status !== "CHECKED_OUT" && (u.assetId || u.bulkAssetId));
    if (tagged.length === 0) { out.push(item); continue; }
    // A line that mixes serialised units with prepped custom (off-inventory) units
    // must deploy the custom ones too, or "deploy the whole line" strands them. A
    // pure-generic line (no tagged unit) keeps the whole-line path above untouched.
    const customPrepped = lineUnitRows.filter(
      (u) => !u.assetId && !u.bulkAssetId && u.prepStatus === "PACKED" && u.status !== "CHECKED_OUT" && u.status !== "RETURNED" && u.status !== "CANCELLED",
    );
    const units = [...tagged, ...customPrepped].sort((a, b) => a.ordinal - b.ordinal);
    const want = item.quantity ?? units.length;
    const toDeploy = units.slice(0, Math.max(1, Math.min(want, units.length)));
    for (const u of toDeploy) {
      out.push({
        lineItemId: item.lineItemId,
        ...(u.assetId ? { assetId: u.assetId } : { quantity: u.quantity ?? 1 }),
        notes: item.notes,
        includeAccessoryIds: item.includeAccessoryIds,
      });
    }
  }
  return out;
}

// ── Mutations ────────────────────────────────────────────────────────────────

const checkoutItemArg = v.object({
  lineItemId: v.string(),
  assetId: v.optional(v.string()),
  quantity: v.optional(v.number()),
  notes: v.optional(v.string()),
  // Narrows this item's accessory cascade to a verified subset (assetId/bulkAssetId)
  // — the warehouse "Deploy Verified Only" partial-deploy escape hatch (issue #794).
  // Absent = every not-yet-deployed accessory in scope cascades (today's behaviour).
  includeAccessoryIds: v.optional(v.array(v.string())),
});

export type CheckoutItemsArgs = {
  organizationId: string;
  projectId: string;
  userId: string;
  items: Array<{ lineItemId: string; assetId?: string; quantity?: number; notes?: string; includeAccessoryIds?: string[] }>;
  includeAccessories: boolean;
  now: number;
};

/** Core atomic checkout: T&T preflight, prep-unit expansion, serialised/bulk/generic
 *  status flips, accessory cascade, scan logs. Shared by the requireService mirror
 *  AND the browser-direct `warehouseWrites.checkOutItems`. Org-validates the project +
 *  each line (by_cuid is GLOBAL) exactly as before. */
export async function checkoutItemsCore(ctx: Ctx, a: CheckoutItemsArgs): Promise<{ updatedLineIds: string[] }> {
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
    if (!project || project.organizationId !== a.organizationId) throw new ConvexError("Project not found");
    const projectLocationId = project.locationId ?? null;

    const { preflight, unitsByLine } = await gatherTestTagAssetsAndAssert(ctx, a.organizationId, a.projectId, a.items);
    const expanded = await expandPrepUnitAssignments(ctx, a.organizationId, a.items, preflight, unitsByLine);

    const updated = new Set<string>();
    for (const item of expanded) {
      const lineItem = await lineByCuid(ctx, item.lineItemId);
      if (!lineItem || lineItem.projectId !== a.projectId || lineItem.organizationId !== a.organizationId) {
        throw new ConvexError(`Line item ${item.lineItemId} not found in project`);
      }
      // The per-line deploy (MCP dispatch_gear, the floor's whole-line deploy) must not put a kit reported missing out
      // either: the same refusal as the kit check-out preflight, for a kit parent line and its nested kits.
      await assertKitLineNotReportedMissing(ctx, a.organizationId, lineItem, a.projectId, a.now);
      const targetAssetId = item.assetId || lineItem.assetId || null;
      let accessoryScopes: string[] | undefined;
      if (targetAssetId) {
        const res = await checkOutSerializedItem(ctx, {
          organizationId: a.organizationId, lineItemId: lineItem.id, targetAssetId, userId: a.userId,
          projectLocationId, projectId: a.projectId, notes: item.notes, now: a.now,
        });
        if (res === "continue") {
          // The parent unit is already out. A "Deploy Verified Only" / logged override
          // can leave an accessory behind, so a repeat deploy must still carry any
          // not-yet-deployed accessory out (idempotent: only flips what is still in).
          if (a.includeAccessories) {
            await finalizeCheckoutItem(ctx, {
              organizationId: a.organizationId, lineItemId: lineItem.id, targetAssetId, projectId: a.projectId,
              userId: a.userId, projectLocationId, includeAccessories: true,
              includeAccessoryIds: item.includeAccessoryIds ? new Set(item.includeAccessoryIds) : null,
              now: a.now,
            });
            updated.add(lineItem.id);
          }
          continue;
        }
      } else if (lineItem.bulkAssetId) {
        await checkOutBulkItem(ctx, {
          organizationId: a.organizationId, lineItemId: lineItem.id, lineItemQuantity: lineItem.quantity ?? 0,
          bulkAssetId: lineItem.bulkAssetId, checkoutQty: item.quantity || lineItem.quantity || 0, userId: a.userId,
          projectId: a.projectId, notes: item.notes, now: a.now, isKitChild: !!lineItem.isKitChild,
        });
      } else {
        // No serialised asset, no bulk asset. Prefer deploying the prepped
        // generic units (untagged multi-qty partial support); only legacy lines
        // that were never unit-prepped fall back to the whole-line flip.
        const flipped = await checkOutGenericUnits(ctx, {
          organizationId: a.organizationId, lineItemId: lineItem.id, want: item.quantity,
          userId: a.userId, projectId: a.projectId, notes: item.notes, now: a.now,
        });
        if (!flipped) {
          await checkOutDeployWholeLine(ctx, { lineItemId: lineItem.id, lineItemQuantity: lineItem.quantity ?? 0, userId: a.userId, now: a.now });
          // A loose custom item has no units, so skip the parent rollup (it would zero the whole-line counters), but
          // its accessories still go out with it.
          if (a.includeAccessories) {
            await checkoutAccessoryChildren(ctx, {
              organizationId: a.organizationId, projectId: a.projectId, parentLineItemId: lineItem.id, parentUnitAssetId: null,
              userId: a.userId, projectLocationId, includeAccessoryIds: item.includeAccessoryIds ? new Set(item.includeAccessoryIds) : null, now: a.now,
            });
          }
          updated.add(lineItem.id);
          continue;
        }
        // Custom units carry their own accessory share (scoped by unit): deploy exactly the
        // flipped units' accessories, not every sibling's. Plain generic lines stay unscoped.
        accessoryScopes = (lineItem.offInventoryQuantity ?? 0) > 0 ? flipped.map(customUnitScope) : undefined;
        // Generic units flipped — fall through to finalize (accessories + rollup).
      }
      await finalizeCheckoutItem(ctx, {
        organizationId: a.organizationId, lineItemId: lineItem.id, targetAssetId, projectId: a.projectId,
        userId: a.userId, projectLocationId, includeAccessories: a.includeAccessories,
        includeAccessoryIds: item.includeAccessoryIds ? new Set(item.includeAccessoryIds) : null,
        accessoryScopes, now: a.now,
      });
      updated.add(lineItem.id);
    }
    await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, updated);
    return { updatedLineIds: [...updated] };
}

export const checkoutItems = mutation({
  args: {
    organizationId: v.string(),
    projectId: v.string(),
    userId: v.string(),
    items: v.array(checkoutItemArg),
    includeAccessories: v.boolean(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkoutItemsCore(ctx, a);
  },
});

export async function defaultLocationId(ctx: Ctx, organizationId: string): Promise<string | null> {
  const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId)).collect(); // r9.8-ok: bounded per-org config/catalog set — see docs/exceptions.md R-8.3.3
  return locs.find((l) => l.isDefault)?.id ?? null;
}
async function linesByAsset(ctx: Ctx, assetId: string, organizationId: string) {
  return (await ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", assetId)).collect())
    .filter((l) => l.organizationId === organizationId);
}

// ── Kit checkout / checkin helpers ───────────────────────────────────────────

async function kitParentLine(ctx: Ctx, projectId: string, organizationId: string, kitId: string) {
  const rows = await ctx.db.query("projectLineItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)).collect();
  const project = await ctx.db.query("projects").withIndex("by_cuid", q => q.eq("id", projectId)).unique();
  return rows.find((r) => r.projectId === projectId && r.organizationId === organizationId && r.versionId === project?.liveVersionId && !r.isKitChild) ?? null;
}
async function childLines(ctx: Ctx, parentId: string, organizationId: string) {
  // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
  return (await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", parentId)).collect())
    .filter((c) => c.organizationId === organizationId);
}
/** A kit line's MEMBER lines: its children minus its own extras (ACCESSORY children, moved by the accessory cascade
 *  `cascadeKitExtras*`). Every member cascade reads this, never raw `childLines`, or an extra moves twice. */
async function kitMemberLines(ctx: Ctx, parentId: string, organizationId: string) {
  return (await childLines(ctx, parentId, organizationId)).filter((c) => c.childKind !== "ACCESSORY");
}
/** The kit's own line plus each nested kit's line: every line whose ACCESSORY children are kit extras. */
async function kitExtrasParentIds(ctx: Ctx, kitLineId: string, organizationId: string): Promise<string[]> {
  return [kitLineId, ...(await kitMemberLines(ctx, kitLineId, organizationId)).filter((c) => c.kitId).map((c) => c.id)];
}
async function kitSerializedAssetIds(ctx: Ctx, kitId: string): Promise<string[]> {
  return (await ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)).collect()).map((k) => k.assetId);
}

/**
 * Kit per-unit fulfillment (Phase 3) — composition parity guard.
 *
 * A project's kit is a SNAPSHOT (child lines + their units) frozen when the kit
 * was added; `kitSerializedItems` is the LIVE definition, which can drift
 * independently (warehouse edits, CSV import). Since Phase 3 the asset flip is
 * driven by the snapshot (child-line assets), while verification (T&T preflight,
 * the per-item check flow) still reads the live definition. If the two diverge,
 * verification validates one asset set and deployment touches another — so we
 * error and make the operator re-add the kit to resync, rather than silently
 * deploying an unverified set. Serialised members only (bulk uses availability,
 * not per-asset status).
 *
 * Compared by MODEL + quantity, not exact serial: a per-job serial substitution
 * (kit-member reassign, Phase 4) legitimately points a member at a different
 * same-model asset, so exact-serial parity would false-positive. The guard's real
 * job is STRUCTURAL drift — a member added/removed, or a model changed. Actual
 * serials are still verified by tag-scan at checkout (T&T + the check flow).
 */
async function kitModelCounts(ctx: Ctx, assetIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const id of assetIds) {
    const a = await assetByCuid(ctx, id);
    const model = a?.modelId ?? `__no-model:${id}`;
    counts.set(model, (counts.get(model) ?? 0) + 1);
  }
  return counts;
}

async function assertKitCompositionParity(ctx: Ctx, kitLineId: string, kitId: string, organizationId: string) {
  const children = await childLines(ctx, kitLineId, organizationId);
  const snapshot = await kitModelCounts(ctx, children.filter((c) => !c.kitId && c.assetId).map((c) => c.assetId!));
  const definition = await kitModelCounts(ctx, await kitSerializedAssetIds(ctx, kitId));
  const models = new Set([...snapshot.keys(), ...definition.keys()]);
  const driftModels = [...models].filter((m) => (snapshot.get(m) ?? 0) !== (definition.get(m) ?? 0));
  if (driftModels.length > 0) {
    throw new ConvexError({
      kind: "KIT_COMPOSITION_DRIFT",
      kitId,
      message: "This kit's contents (models/quantities) changed since it was added to the project. Remove and re-add the kit to resync, then deploy.",
      driftModels,
    });
  }
}
export async function setAssetsStatus(ctx: Ctx, assetIds: string[], wanted: string, locationId: string | null, clearLocIfNull: boolean, now: number) {
  const moves = new LocationMovements();
  let orgIdOfMoves: string | undefined;
  for (const id of assetIds) {
    const a = await assetByCuid(ctx, id);
    if (!a) continue;
    const status = nextStatusUnlessRetired(a.status, wanted); // no warehouse movement reinstates a retired unit
    // `lastMovementAt`: a set location moves it; a clear removes it; neither leaves it alone.
    moves.record(a.locationId, locationId != null ? locationId : clearLocIfNull ? null : undefined);
    if (locationId != null) {
      await ctx.db.patch(a._id, { status: status as typeof a.status, locationId, updatedAt: now });
    } else if (clearLocIfNull) {
      const { _id, _creationTime, locationId: _l, ...rest } = a;
      await ctx.db.replace(_id, { ...rest, status: status as typeof a.status, updatedAt: now });
    } else {
      await ctx.db.patch(a._id, { status: status as typeof a.status, updatedAt: now });
    }
    // §3.6 dashboard counter: this is the choke point for warehouse status churn
    // (nearly every check-out/-in/force-return funnels here). isActive is untouched.
    await bumpAssetCounters(ctx, a.organizationId, a, { isActive: a.isActive, status });
    orgIdOfMoves ??= a.organizationId;
  }
  if (orgIdOfMoves) await moves.flush(ctx, orgIdOfMoves, now);
}

/**
 * Patch a kit's status and, when `loc` is given, move it there (a falsy `loc` leaves its location
 * alone). The ONE kit status+location patch for the check-out / check-in / de-prep paths, so
 * `lastMovementAt` is stamped on both ends (convex/lib/locationMovement.ts).
 */
async function patchKitStatusAt(ctx: Ctx, kit: Doc<"kits">, status: Doc<"kits">["status"], loc: string | null | undefined, now: number) {
  // The "reported missing" marker (stored INCOMPLETE) survives a return to AVAILABLE: only Mark complete clears it.
  const next = kit.status === "INCOMPLETE" && status === "AVAILABLE" ? "INCOMPLETE" : status;
  await ctx.db.patch(kit._id, { status: next, ...(loc ? { locationId: loc } : {}), updatedAt: now });
  await stampLocationMovement(ctx, kit.organizationId, kit.locationId, loc || undefined, now);
}

/** Force-return a kit to AVAILABLE: at `loc` when there is one, otherwise with its location cleared. */
async function releaseKitToLocation(ctx: Ctx, kit: Doc<"kits">, loc: string | null, now: number) {
  // A force-release frees the kit but keeps the "reported missing" marker: only Mark complete clears it.
  const status = kit.status === "INCOMPLETE" ? "INCOMPLETE" : "AVAILABLE";
  if (loc != null) await ctx.db.patch(kit._id, { status, locationId: loc, updatedAt: now });
  else {
    const { _id, _creationTime, locationId: _l, ...rest } = kit;
    await ctx.db.replace(_id, { ...rest, status, updatedAt: now });
  }
  await stampLocationMovement(ctx, kit.organizationId, kit.locationId, loc ?? null, now);
}

// ── Kit per-unit fulfillment (Phase 1) ───────────────────────────────────────
// Additively maintain kit MEMBER UNIT rows alongside the legacy kit line/asset
// path. This phase the legacy path still OWNS line status, asset status +
// counters, and bulk availability (setAssetsStatus above); these helpers touch
// ONLY the projectLineItemUnit rows, so members become visible/trackable per job
// exactly like loose gear. A member line with no unit (a pre-change kit not yet
// backfilled) is a silent no-op — Phase 2 backfill fills those, and prep
// self-heals any prepped after the migration. Phase 3 moves asset-flipping into
// the unit path and deletes the legacy belt. See
// docs/designs/kit-per-unit-fulfillment.md.

/** Apply `makePatch(unit)` to every unit on `lineItemId` whose current status is
 *  in `fromStatuses` (or all units when null). `updatedAt` is stamped for you. */
async function patchLineUnitRows(
  ctx: Ctx,
  lineItemId: string,
  fromStatuses: string[] | null,
  makePatch: (u: Awaited<ReturnType<typeof lineUnits>>[number]) => Record<string, unknown>,
  now: number,
): Promise<number> {
  let n = 0;
  for (const u of await lineUnits(ctx, lineItemId)) {
    if (fromStatuses && !fromStatuses.includes(u.status ?? "")) continue;
    await ctx.db.patch(u._id, { ...makePatch(u), updatedAt: now });
    n++;
  }
  return n;
}

/** Walk a kit's member lines — direct children + nested-kit grandchildren — and
 *  patch their unit rows. A nested-kit PARENT child line carries no units of its
 *  own (its grandchildren do), so it is skipped as a unit target. */
async function patchKitMemberUnits(
  ctx: Ctx,
  kitParentLineId: string,
  organizationId: string,
  fromStatuses: string[] | null,
  makePatch: (u: Awaited<ReturnType<typeof lineUnits>>[number]) => Record<string, unknown>,
  now: number,
): Promise<void> {
  for (const c of await kitMemberLines(ctx, kitParentLineId, organizationId)) {
    if (c.kitId) {
      for (const gc of await kitMemberLines(ctx, c.id, organizationId)) {
        if (!gc.kitId) await patchLineUnitRows(ctx, gc.id, fromStatuses, makePatch, now);
      }
    } else {
      await patchLineUnitRows(ctx, c.id, fromStatuses, makePatch, now);
    }
  }
}

/** A kit's serialised member lines — direct serialised children plus the
 *  serialised members of any nested kit. These are valid accessory parents
 *  (childKind unset), so their asset-level accessories expand under them. */
async function serialisedKitMemberLines(ctx: Ctx, kitParentLineId: string, organizationId: string) {
  const out: Array<{ id: string; assetId: string }> = [];
  for (const c of await kitMemberLines(ctx, kitParentLineId, organizationId)) {
    if (c.kitId) {
      for (const gc of await kitMemberLines(ctx, c.id, organizationId)) if (!gc.kitId && gc.assetId) out.push({ id: gc.id, assetId: gc.assetId });
    } else if (c.assetId) {
      out.push({ id: c.id, assetId: c.assetId });
    }
  }
  return out;
}

/** Deploy each kit member's asset-level accessories with the kit. Reuses the
 *  loose-gear helpers, which own the accessory unit AND asset flip (the kit belt
 *  covers member assets, not accessory assets). Idempotent: expand is find-or-create
 *  so this works whether or not the kit was prepped first. */
async function cascadeKitAccessoriesOut(ctx: Ctx, kitParentLineId: string, organizationId: string, p: { projectId: string; userId: string; loc: string | null; now: number }) {
  for (const m of await serialisedKitMemberLines(ctx, kitParentLineId, organizationId)) {
    await expandAccessoriesForAsset(ctx, { organizationId, lineItemId: m.id, assetId: m.assetId });
    await checkoutAccessoryChildren(ctx, { organizationId, projectId: p.projectId, parentLineItemId: m.id, parentUnitAssetId: m.assetId, userId: p.userId, projectLocationId: p.loc, now: p.now });
  }
}

/** Return each kit member's accessories with the kit. */
async function cascadeKitAccessoriesIn(ctx: Ctx, kitParentLineId: string, organizationId: string, p: { projectId: string; userId: string; defaultLocationId: string | null; returnCondition: "GOOD" | "DAMAGED" | "MISSING" }) {
  for (const m of await serialisedKitMemberLines(ctx, kitParentLineId, organizationId)) {
    await checkinAccessoryChildren(ctx, { organizationId, projectId: p.projectId, parentLineItemId: m.id, returnCondition: p.returnCondition, userId: p.userId, defaultLocationId: p.defaultLocationId, returnedAssetId: m.assetId });
  }
}

/** Reverse each kit member's accessories with the kit (un-deploy / un-return), so a
 *  move-back never leaves an accessory stranded a stage ahead of its parent. */
async function cascadeKitAccessoriesReverse(ctx: Ctx, kitParentLineId: string, organizationId: string, p: { fromStatus: string; toStatus: "CONFIRMED" | "CHECKED_OUT"; toPrepStatus?: "PACKED"; assetStatus: string; locationId: string | null; clearLoc: boolean; now: number }) {
  for (const m of await serialisedKitMemberLines(ctx, kitParentLineId, organizationId)) {
    await reverseAccessoryChildren(ctx, { organizationId, parentLineItemId: m.id, ...p });
  }
}

/** Deploy a kit's own extras (ACCESSORY children of the kit line and of each nested kit line) with the kit: the SAME
 *  accessory cascade a member's accessories use, with the kit line as parent and no parent unit. */
async function cascadeKitExtrasOut(ctx: Ctx, kitLineId: string, organizationId: string, p: { projectId: string; userId: string; loc: string | null; leave?: Set<string> | null; now: number }) {
  for (const parentLineItemId of await kitExtrasParentIds(ctx, kitLineId, organizationId)) {
    await checkoutAccessoryChildren(ctx, { organizationId, projectId: p.projectId, parentLineItemId, parentUnitAssetId: null, userId: p.userId, projectLocationId: p.loc, leaveChildLineIds: p.leave, now: p.now });
  }
}

/** Return a kit's own extras with the kit. */
async function cascadeKitExtrasIn(ctx: Ctx, kitLineId: string, organizationId: string, p: { projectId: string; userId: string; defaultLocationId: string | null; returnCondition: "GOOD" | "DAMAGED" | "MISSING" }) {
  for (const parentLineItemId of await kitExtrasParentIds(ctx, kitLineId, organizationId)) {
    await checkinAccessoryChildren(ctx, { organizationId, projectId: p.projectId, parentLineItemId, returnCondition: p.returnCondition, userId: p.userId, defaultLocationId: p.defaultLocationId });
  }
}

/** Reverse a kit's own extras (un-deploy / un-return) so one never sits a stage ahead of its kit. */
async function cascadeKitExtrasReverse(ctx: Ctx, kitLineId: string, organizationId: string, p: Omit<Parameters<typeof reverseAccessoryChildren>[1], "organizationId" | "parentLineItemId">) {
  for (const parentLineItemId of await kitExtrasParentIds(ctx, kitLineId, organizationId)) {
    await reverseAccessoryChildren(ctx, { organizationId, parentLineItemId, ...p });
  }
}

/** Extract a human-readable message from a thrown Convex error for a per-kit
 *  {succeeded, errors} report (the batch catches pre-write validation throws and
 *  records them per item instead of aborting the whole call). */
function kitBatchErrorMessage(e: unknown): string {
  if (e instanceof ConvexError) {
    const d = e.data as unknown;
    if (typeof d === "string") return d;
    if (d && typeof d === "object") {
      const o = d as Record<string, unknown>;
      if (typeof o.message === "string") return o.message;
      if (o.kind === "TESTTAG_BLOCK") return "Blocked by Test & Tag compliance";
      return JSON.stringify(d);
    }
  }
  return e instanceof Error ? e.message : String(e);
}

/** The machine code of a thrown ConvexError (`{ code }`), so a batch report can carry it beside the message. */
function kitBatchErrorCode(e: unknown): string | undefined {
  const d = e instanceof ConvexError ? (e.data as unknown) : undefined;
  const code = d && typeof d === "object" ? (d as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

/** The kit gates (reported missing, then borrowed) for a kit PARENT line (top-level, `kitId`) and the kits nested under it; any other line is a no-op. */
async function assertKitLineNotReportedMissing(ctx: Ctx, orgId: string, line: { id: string; kitId?: string; isKitChild?: boolean }, projectId: string, now: number): Promise<void> {
  if (!line.kitId || line.isKitChild) return;
  const nested = (await childLines(ctx, line.id, orgId)).filter((c) => c.kitId).map((c) => c.kitId!);
  const kitIds = [line.kitId, ...nested];
  await assertKitsNotReportedMissing(ctx, orgId, kitIds);
  await assertKitsNotBorrowed(ctx, orgId, kitIds, now, projectId);
}

/**
 * Refuse deploying a kit with a member out on ANOTHER job (derived by `loadBorrowedMembers`; a borrow on the deploying job
 * is not a block). A cut read is unknown, so it fails CLOSED. Runs after the reported-missing check, which wins.
 */
async function assertKitsNotBorrowed(ctx: Ctx, orgId: string, kitIds: string[], now: number, projectId: string): Promise<void> {
  for (const id of kitIds) {
    const kit = await kitByCuid(ctx, id);
    if (!kit || kit.organizationId !== orgId) continue;
    const borrowed = await loadBorrowedMembers(ctx, orgId, kit.id, unlimitedBudget(), now);
    if (borrowed === null) {
      throw new ConvexError({ code: "KIT_MEMBER_BORROWED", title: "Kit cannot be checked out", message: `Kit ${kit.assetTag}: could not check borrowed members, try again`, hint: "Try again in a moment." });
    }
    const other = borrowed.find((b) => b.projectId !== projectId);
    if (!other) continue;
    throw new ConvexError({
      code: "KIT_MEMBER_BORROWED",
      title: "Kit cannot be checked out",
      message: `Kit ${kit.assetTag}: ${other.assetTag} is on job #${other.projectNumber}`,
      hint: `Return the unit from job #${other.projectNumber}, or take a unit from another kit.`,
    });
  }
}

/** Refuse check-out of a kit whose derived-OR-marker state is Incomplete (the same state `loadKitBookingGate` reads). */
async function assertKitsNotReportedMissing(ctx: Ctx, orgId: string, kitIds: string[]): Promise<void> {
  for (const id of kitIds) {
    const kit = await kitByCuid(ctx, id);
    if (!kit || kit.organizationId !== orgId) continue;
    const state = await loadKitBookingGate(ctx, orgId, kit);
    // A borrow alone makes the kit Incomplete but is not "reported missing" (a separate borrow refusal owns it).
    if (state.key !== "INCOMPLETE" || !hasNonBorrowGap(state)) continue;
    throw new ConvexError({
      code: "KIT_REPORTED_MISSING",
      title: "Kit cannot be checked out",
      message: `Kit ${kit.assetTag} was reported missing items.`,
      hint: "Complete the kit's missing items (Mark complete on the kit) before it goes out.",
    });
  }
}

/** Pre-write validation for a kit checkout: composition parity (this kit + each
 *  nested kit) and the T&T preflight over their permanent composition. THROWS
 *  before any write, so a batch can run it per item and skip a drifted/blocked kit
 *  cleanly (no writes staged) without sinking the rest. */
async function checkoutKitPreflight(ctx: Ctx, a: KitOpArgs, kitLine: KitParentLine): Promise<void> {
  const children = await kitMemberLines(ctx, kitLine.id, a.organizationId);
  const nestedKitChildren = children.filter((c) => c.kitId);
  const nestedKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];

  // A kit reported missing (the stored marker, or a member missing) cannot go out: the booking gate only runs at
  // add-line, so a kit already on this job could otherwise be deployed after a return elsewhere reported it
  // missing, and the patch below would overwrite the marker.
  await assertKitsNotReportedMissing(ctx, a.organizationId, [a.kitId, ...nestedKitIds]);
  // A member borrowed onto another job holds the unit away from this kit: it cannot go out whole.
  await assertKitsNotBorrowed(ctx, a.organizationId, [a.kitId, ...nestedKitIds], a.now, a.projectId);

  // Parity: the project's kit snapshot (what we deploy) must match the live kit
  // definition (what T&T verifies) — for this kit and each nested kit.
  await assertKitCompositionParity(ctx, kitLine.id, a.kitId, a.organizationId);
  for (const nestedChild of nestedKitChildren) {
    await assertKitCompositionParity(ctx, nestedChild.id, nestedChild.kitId!, a.organizationId);
  }

  // T&T preflight over this kit + nested kits' permanent composition.
  const ttAssets: string[] = [...(await kitSerializedAssetIds(ctx, a.kitId))];
  const ttBulk: string[] = (await ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", a.kitId)).collect()).map((b) => b.bulkAssetId);
  for (const nk of nestedKitIds) {
    ttAssets.push(...(await kitSerializedAssetIds(ctx, nk)));
    ttBulk.push(...(await ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", nk)).collect()).map((b) => b.bulkAssetId));
  }
  await assertTestTagAllowsCheckout(ctx, a.organizationId, { assetIds: ttAssets, bulkAssetIds: ttBulk });

  // Already deployed: a repeat deploy would re-stamp the lines and scan log.
  if (kitLine.status === "CHECKED_OUT") throw new ConvexError("Kit is already deployed");
}

/** Write phase of checkoutKit for ONE already-validated kit (preflight passed).
 *  `loc` (the project location) is passed so a batch resolves it once. Returns
 *  [kitId, ...nestedKitIds]. Does NOT touch bulk availability: a kit's bulk members
 *  were already taken out of the shared pool when they were added to the kit
 *  (`kitWrites.addBulkItemNative`), so deploy / return / un-deploy / un-return
 *  must not consume or restore it again. */
async function checkoutKitCore(ctx: Ctx, a: KitOpArgs, kitLine: KitParentLine, loc: string | null, leaveExtras: Set<string> | null = null): Promise<string[]> {
    const children = await kitMemberLines(ctx, kitLine.id, a.organizationId);
    const nestedKitChildren = children.filter((c) => c.kitId);
    const nestedKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];

    // checkedOutQuantity must be the LINE's own quantity, not a hardcoded 1 — a bulk
    // kit member with quantity 16 was rolling up as "1 on the job", which then let the
    // return path decrement only 1 at a time. Each line deploys its full quantity.
    const deployBase = { status: "CHECKED_OUT" as const, checkedOutAt: a.now, checkedOutById: a.userId, updatedAt: a.now };
    const deployLine = (line: { quantity?: number }) => ({ ...deployBase, checkedOutQuantity: line.quantity ?? 1 });
    await ctx.db.patch(kitLine._id, deployLine(kitLine));
    for (const c of children) await ctx.db.patch(c._id, deployLine(c));

    for (const nestedChild of nestedKitChildren) {
      for (const gc of await kitMemberLines(ctx, nestedChild.id, a.organizationId)) await ctx.db.patch(gc._id, deployLine(gc));
      const nk = await kitByCuid(ctx, nestedChild.kitId!);
      if (nk) await patchKitStatusAt(ctx, nk, "CHECKED_OUT", loc, a.now);
    }

    await setAssetsStatus(ctx, children.filter((c) => c.assetId).map((c) => c.assetId!), "CHECKED_OUT", loc, false, a.now);
    for (const nestedChild of nestedKitChildren) {
      const gcs = await kitMemberLines(ctx, nestedChild.id, a.organizationId);
      await setAssetsStatus(ctx, gcs.filter((g) => g.assetId).map((g) => g.assetId!), "CHECKED_OUT", loc, false, a.now);
    }

    const kit = await kitByCuid(ctx, a.kitId);
    if (kit) await patchKitStatusAt(ctx, kit, "CHECKED_OUT", loc, a.now);


    // Kit per-unit: flip member units CONFIRMED → CHECKED_OUT (unit rows only;
    // the belt above owns asset status this phase), then deploy each member's
    // asset-level accessories with the kit.
    await patchKitMemberUnits(ctx, kitLine.id, a.organizationId, ["CONFIRMED"], () => ({ status: "CHECKED_OUT", checkedOutAt: a.now, checkedOutById: a.userId }), a.now);
    await cascadeKitAccessoriesOut(ctx, kitLine.id, a.organizationId, { projectId: a.projectId, userId: a.userId, loc, now: a.now });
    await cascadeKitExtrasOut(ctx, kitLine.id, a.organizationId, { projectId: a.projectId, userId: a.userId, loc, leave: leaveExtras, now: a.now });

    await scanLog(ctx, { organizationId: a.organizationId, kitId: a.kitId, projectId: a.projectId, action: "CHECK_OUT", scannedById: a.userId, scannedAt: a.now, notes: "Kit deployed with all contents" });
    return [a.kitId, ...nestedKitIds];
}

/** Full singular kit checkout: parent-line lookup (org+project scoped) + project loc
 *  + preflight (composition parity + T&T) + write core. Shared by the requireService
 *  mirror AND the browser-direct `warehouseWrites.checkOutKit`. */
export async function checkoutKitFull(
  ctx: Ctx, a: KitOpArgs,
  /** Kit extras (ACCESSORY child line ids) the deploy gate marked Leave: they stay behind. */
  leaveAccessoryLineIds?: string[],
): Promise<{ kitId: string; affectedKitIds: string[] }> {
  const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, a.kitId);
  if (!kitLine) throw new ConvexError("Kit not found on this project");
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  const loc = project?.locationId ?? null;
  await checkoutKitPreflight(ctx, a, kitLine);
  const affectedKitIds = await checkoutKitCore(ctx, a, kitLine, loc, leaveAccessoryLineIds?.length ? new Set(leaveAccessoryLineIds) : null);
  // #1296 — the kit case's own line item may itself be packed inside another
  // container (nesting, §3.5); its unit (if any) carries that containerId.
  await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, [kitLine.id]);
  return { kitId: a.kitId, affectedKitIds };
}

export const checkoutKit = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), kitId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkoutKitFull(ctx, a);
  },
});

/**
 * Batch kit checkout (bulk single-call invariant, Phase 3): deploy N kits in ONE
 * array mutation instead of the client firing one `checkoutKit` per kit. `loc`
 * (the shared project location — all kits are on `projectId`) is resolved ONCE.
 * Per-item guards, in the singular's order: (1) org+project re-check via
 * `kitParentLine` — a kit not on this org's project is SKIPPED with an error; (2)
 * `checkoutKitPreflight` (composition parity + T&T) runs BEFORE any write, so a
 * drifted/blocked kit is caught and SKIPPED cleanly ({succeeded, errors}) without
 * sinking the rest — matching the old independent per-kit mutations. Only AFTER a
 * kit passes preflight does its write core run. CAUTION: the write core CONSUMES
 * bulk availability; a short-bulk (or accessory-level T&T) failure throws mid-write,
 * and because a Convex mutation is ONE transaction that rolls the whole batch back
 * (atomic) — the client surfaces the error and the operator retries.
 */
/** Core batch kit checkout (partial-success): per-item org+project re-check via
 *  kitParentLine + preflight-then-write, collecting per-kit errors. Shared by the
 *  requireService mirror AND the browser-direct `warehouseWrites.checkOutKitsBatch`. */
export async function checkoutKitsBatchCore(ctx: Ctx, a: KitsBatchArgs): Promise<KitBatchResult> {
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
    const loc = project?.locationId ?? null;
    const succeeded: string[] = [];
    const errors: KitBatchResult["errors"] = [];
    const affected = new Set<string>();
    const leaveExtras = a.leaveAccessoryLineIds?.length ? new Set(a.leaveAccessoryLineIds) : null;
    for (const kitId of a.kitIds) {
      const ka: KitOpArgs = { organizationId: a.organizationId, projectId: a.projectId, userId: a.userId, kitId, now: a.now };
      const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, kitId);
      if (!kitLine) { errors.push({ kitId, message: "Kit not found on this project" }); continue; }
      // Pre-write validation only — a throw here has staged no writes, so the kit is
      // skipped cleanly and the rest of the batch proceeds.
      try {
        await checkoutKitPreflight(ctx, ka, kitLine);
      } catch (e) {
        const code = kitBatchErrorCode(e);
        errors.push({ kitId, message: kitBatchErrorMessage(e), ...(code ? { code } : {}) });
        continue;
      }
      const aff = await checkoutKitCore(ctx, ka, kitLine, loc, leaveExtras);
      succeeded.push(kitId);
      for (const k of aff) affected.add(k);
    }
    return { succeeded, errors, affectedKitIds: [...affected] };
}

export const checkoutKitsBatch = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), userId: v.string(), kitIds: v.array(v.string()),
    leaveAccessoryLineIds: v.optional(v.array(v.string())), now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkoutKitsBatchCore(ctx, a);
  },
});

/** Core of checkinKit for ONE validated kit. `defaultLocationId` (org default) is
 *  passed so a batch resolves it once. Returns [kitId, ...nestedKitIds]. */
async function checkinKitCore(ctx: Ctx, a: KitCheckinArgs, kitLine: KitParentLine, defaultLocationId: string | null): Promise<string[]> {
    // D75 (review ruling): a MISSING return writes the stored INCOMPLETE marker again. A bulk-only kit has
    // no LOST member to derive from, so the marker is what keeps it unbookable; only Mark complete clears it.
    const newKitStatus = a.returnCondition === "DAMAGED" ? "IN_MAINTENANCE" : a.returnCondition === "MISSING" ? "INCOMPLETE" : "AVAILABLE";
    const assetStatus = a.returnCondition === "DAMAGED" ? "IN_MAINTENANCE" : a.returnCondition === "MISSING" ? "LOST" : "AVAILABLE";
    const ret = { status: "RETURNED" as const, returnedQuantity: 1, returnedAt: a.now, returnedById: a.userId, returnCondition: a.returnCondition, updatedAt: a.now };

    await ctx.db.patch(kitLine._id, ret);
    const children = (await kitMemberLines(ctx, kitLine.id, a.organizationId)).filter((c) => c.status === "CHECKED_OUT");
    for (const c of children) await ctx.db.patch(c._id, ret);

    const nestedKitChildren = children.filter((c) => c.kitId);
    const nestedKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];
    for (const nestedChild of nestedKitChildren) {
      for (const gc of (await kitMemberLines(ctx, nestedChild.id, a.organizationId)).filter((g) => g.status === "CHECKED_OUT")) await ctx.db.patch(gc._id, ret);
      const nk = await kitByCuid(ctx, nestedChild.kitId!);
      if (nk) await patchKitStatusAt(ctx, nk, newKitStatus, defaultLocationId, a.now);
    }

    await setAssetsStatus(ctx, children.filter((c) => c.assetId).map((c) => c.assetId!), assetStatus, defaultLocationId, true, a.now);
    for (const nestedChild of nestedKitChildren) {
      const gcs = await kitMemberLines(ctx, nestedChild.id, a.organizationId);
      await setAssetsStatus(ctx, gcs.filter((g) => g.assetId).map((g) => g.assetId!), assetStatus, defaultLocationId, true, a.now);
    }

    const kit = await kitByCuid(ctx, a.kitId);
    if (kit) await patchKitStatusAt(ctx, kit, newKitStatus, defaultLocationId, a.now);


    // Kit per-unit: flip member units CHECKED_OUT → RETURNED (unit rows only),
    // then return each member's accessories with the kit. Bulk members return
    // their full quantity. RETURNED units are retained as job history (deprep/close
    // never delete them).
    await patchKitMemberUnits(ctx, kitLine.id, a.organizationId, ["CHECKED_OUT"], (u) => ({ status: "RETURNED", returnedQuantity: u.quantity ?? 1, returnedAt: a.now, returnedById: a.userId, returnCondition: a.returnCondition }), a.now);
    await cascadeKitAccessoriesIn(ctx, kitLine.id, a.organizationId, { projectId: a.projectId, userId: a.userId, defaultLocationId, returnCondition: a.returnCondition });
    await cascadeKitExtrasIn(ctx, kitLine.id, a.organizationId, { projectId: a.projectId, userId: a.userId, defaultLocationId, returnCondition: a.returnCondition });

    await scanLog(ctx, { organizationId: a.organizationId, kitId: a.kitId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: `Kit returned — condition: ${a.returnCondition}${a.notes ? ` — ${a.notes}` : ""}` });
    return [a.kitId, ...nestedKitIds];
}

/** Full check-in for one kit (parent-line lookup + default loc + core). Shared. */
export async function checkinKitFull(ctx: Ctx, a: KitCheckinArgs): Promise<{ kitId: string; affectedKitIds: string[] }> {
  const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, a.kitId);
  if (!kitLine) throw new ConvexError("Kit not found on this project");
  const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", a.organizationId)).collect(); // r9.8-ok: bounded per-org config/catalog set — see docs/exceptions.md R-8.3.3
  const defaultLoc = locs.find((l) => l.isDefault)?.id ?? null;
  const affectedKitIds = await checkinKitCore(ctx, a, kitLine, defaultLoc);
  await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, [kitLine.id]);
  return { kitId: a.kitId, affectedKitIds };
}

export const checkinKit = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), userId: v.string(), kitId: v.string(),
    returnCondition: v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING")), now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkinKitFull(ctx, a);
  },
});

/**
 * Batch kit check-in (bulk single-call invariant, Phase 3): return N kits in ONE
 * array mutation instead of one `checkinKit` per kit. The org default location is
 * resolved ONCE. Per-item org+project re-check via `kitParentLine`: a kit not on
 * this org's project is SKIPPED with an error before any of its writes
 * ({succeeded, errors}). Check-in only RELEASES bulk availability (+1), which can't
 * underflow, so a valid kit's core completes; but like any Convex mutation this is
 * ONE transaction, so a genuine mid-execution failure (e.g. a missing bulk asset)
 * rolls the whole batch back (atomic) and the operator retries.
 */
export type CheckinKitsBatchArgs = {
  organizationId: string; projectId: string; userId: string;
  items: Array<{ kitId: string; returnCondition: "GOOD" | "DAMAGED" | "MISSING" }>;
  now: number;
};

/** Core batch check-in (per-kit org/project re-check, default loc once). Shared. */
export async function checkinKitsBatchCore(ctx: Ctx, a: CheckinKitsBatchArgs): Promise<KitBatchResult> {
  const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", a.organizationId)).collect(); // r9.8-ok: bounded per-org config/catalog set — see docs/exceptions.md R-8.3.3
  const defaultLoc = locs.find((l) => l.isDefault)?.id ?? null;
  const succeeded: string[] = [];
  const errors: { kitId: string; message: string }[] = [];
  const affected = new Set<string>();
  for (const item of a.items) {
    const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, item.kitId);
    if (!kitLine) { errors.push({ kitId: item.kitId, message: "Kit not found on this project" }); continue; }
    const aff = await checkinKitCore(ctx, { organizationId: a.organizationId, projectId: a.projectId, userId: a.userId, kitId: item.kitId, returnCondition: item.returnCondition, now: a.now }, kitLine, defaultLoc);
    succeeded.push(item.kitId);
    for (const k of aff) affected.add(k);
  }
  return { succeeded, errors, affectedKitIds: [...affected] };
}

export const checkinKitsBatch = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), userId: v.string(),
    items: v.array(v.object({ kitId: v.string(), returnCondition: v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING")) })),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkinKitsBatchCore(ctx, a);
  },
});

export type CheckinItemsArgs = {
  organizationId: string;
  projectId: string;
  userId: string;
  items: Array<{
    lineItemId: string;
    assetId?: string;
    returnCondition: "GOOD" | "DAMAGED" | "MISSING";
    quantity?: number;
    notes?: string;
  }>;
  now: number;
};

/** Core check-in (unit returns, asset/bulk restores, scan logs, accessory cascade,
 *  line rollups). Shared by the requireService mutation + the browser-direct write. */
export async function checkinItemsCore(ctx: Ctx, a: CheckinItemsArgs): Promise<{ updatedLineIds: string[] }> {
  // org default location to restore assets to
  const locs = await ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", a.organizationId)).collect(); // r9.8-ok: bounded per-org config/catalog set — see docs/exceptions.md R-8.3.3
  const defaultLocationId = locs.find((l) => l.isDefault)?.id ?? null;

  const updated = new Set<string>();
  for (const item of a.items) {
    const { unitsFlipped, assetsTouched, genericUnitIds } = await returnLineUnits(ctx, {
      organizationId: a.organizationId, projectId: a.projectId, lineItemId: item.lineItemId, assetId: item.assetId,
      returnCondition: item.returnCondition, quantity: item.quantity, notes: item.notes, userId: a.userId, defaultLocationId,
    });
    if (assetsTouched.length === 1) {
      await scanLog(ctx, { organizationId: a.organizationId, assetId: assetsTouched[0], projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: item.notes ?? undefined });
    } else if (unitsFlipped > 0 || assetsTouched.length > 0) {
      await scanLog(ctx, { organizationId: a.organizationId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: item.notes || `Returned ${unitsFlipped} unit(s)` });
    }
    await syncLineItemRollup(ctx, item.lineItemId);
    // A parent that is ALREADY returned can still have an accessory stranded out
    // (left behind by an earlier partial deploy/return); returning it again must
    // bring that accessory home instead of silently doing nothing.
    const strandedParent = unitsFlipped === 0 && (await lineByCuid(ctx, item.lineItemId))?.status === "RETURNED";
    if (unitsFlipped > 0 || strandedParent) {
      // Scope the cascade to the parent assets that actually came back — a
      // partial return with no assetId must not return every parent's accessories.
      // A returned custom unit brings back ITS accessory share (scoped by unit), exactly as a
      // returned serial brings back its own. Plain generic lines (no custom units) stay unscoped.
      const hasCustom = ((await lineByCuid(ctx, item.lineItemId))?.offInventoryQuantity ?? 0) > 0;
      const customScopes = hasCustom ? (genericUnitIds ?? []).map(customUnitScope) : [];
      const scopes: Array<string | null> = item.assetId
        ? [item.assetId]
        : assetsTouched.length + customScopes.length > 0 ? [...assetsTouched, ...customScopes] : [null];
      for (const returnedAssetId of scopes) {
        await checkinAccessoryChildren(ctx, {
          organizationId: a.organizationId, projectId: a.projectId, parentLineItemId: item.lineItemId,
          returnCondition: item.returnCondition ?? "GOOD", userId: a.userId, defaultLocationId, returnedAssetId,
        });
      }
    }
    updated.add(item.lineItemId);
  }
  await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, updated);
  return { updatedLineIds: [...updated] };
}

export const checkinItems = mutation({
  args: {
    organizationId: v.string(),
    projectId: v.string(),
    userId: v.string(),
    items: v.array(v.object({
      lineItemId: v.string(),
      assetId: v.optional(v.string()),
      returnCondition: v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING")),
      quantity: v.optional(v.number()),
      notes: v.optional(v.string()),
    })),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return checkinItemsCore(ctx, a);
  },
});

// ── Relocated accessories: stage a SPECIFIC set of accessory units ───────────
// An accessory packed into a different container than its parent (see
// `lib/accessoryRelocation.ts`) is a normal asset on a job: it deploys, returns
// and de-preps from its own row, not through the parent's cascade.

export const accessoryStageOpValidator = v.union(
  v.literal("DEPLOY"), v.literal("RETURN"), v.literal("DEPREP"),
  v.literal("UNDEPLOY"), v.literal("UNRETURN"), v.literal("UNDEPREP"),
);

export type AccessoryStageOp = "DEPLOY" | "RETURN" | "DEPREP" | "UNDEPLOY" | "UNRETURN" | "UNDEPREP";

export type StageAccessoryUnitsArgs = {
  organizationId: string;
  projectId: string;
  userId: string;
  unitIds: string[];
  to: AccessoryStageOp;
  /** RETURN only — defaults to GOOD, like the Return tab's selector. */
  returnCondition?: "GOOD" | "DAMAGED" | "MISSING";
  now: number;
};

type StageScope = { organizationId: string; projectId: string; unitIds: string[] };
type StageCtx = { a: StageAccessoryUnitsArgs; scope: StageScope; projectLocationId: string | null };

const notDone = (u: AccessoryUnitRow) => u.status !== "CHECKED_OUT" && u.status !== "RETURNED" && u.status !== "CANCELLED";

async function stageDeploy(ctx: Ctx, { a, scope, projectLocationId }: StageCtx): Promise<string[]> {
  const byLine = await loadAccessoryUnits(ctx, scope, (u) => notDone(u) && u.prepStatus === "PACKED", "isn't packed and waiting, so it can't be deployed");
  await deployAccessoryUnitRows(ctx, [...byLine.values()].flat(), {
    organizationId: a.organizationId, projectId: a.projectId, userId: a.userId,
    projectLocationId, now: a.now, note: "Accessory — deployed from its own container",
  });
  for (const lineId of byLine.keys()) await syncLineItemRollup(ctx, lineId);
  return [...byLine.keys()];
}

async function stageReturn(ctx: Ctx, { a, scope }: StageCtx): Promise<string[]> {
  const res = await returnAccessoryUnits(ctx, {
    ...scope, returnCondition: a.returnCondition ?? "GOOD", userId: a.userId,
    defaultLocationId: await defaultLocationId(ctx, a.organizationId), now: a.now,
  });
  return res.lineIds;
}

/** De-prep, by the unit's own stage: a RETURNED unit is de-prepped back into
 *  inventory (kept as job history); a packed-and-waiting one is taken off prep
 *  (the unit row goes, like `deprepItem`) and returns to Pick. */
async function stageDeprep(ctx: Ctx, { a, scope }: StageCtx): Promise<string[]> {
  const byLine = await loadAccessoryUnits(
    ctx, scope,
    (u) => u.prepStatus === "PACKED" && u.status !== "CHECKED_OUT" && u.status !== "CANCELLED",
    "is out or not packed, so it can't be de-prepped",
  );
  for (const [lineId, units] of byLine) {
    for (const u of units) {
      if (u.status === "RETURNED") await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: a.now });
      else await ctx.db.delete(u._id);
    }
    await resetEmptiedAccessoryLine(ctx, lineId, a.now);
    await syncLineItemRollup(ctx, lineId);
  }
  return [...byLine.keys()];
}

/** With no units left the rollup falls back to the line's CURRENT values, so an
 *  emptied accessory line would stay PACKED — reset it like `deprepItem` does. */
async function resetEmptiedAccessoryLine(ctx: Ctx, lineId: string, now: number): Promise<void> {
  if ((await lineUnits(ctx, lineId)).length > 0) return;
  const line = await lineByCuid(ctx, lineId);
  if (line && line.status !== "CHECKED_OUT" && line.status !== "RETURNED" && line.status !== "CANCELLED") {
    await ctx.db.patch(line._id, { prepStatus: "PENDING", status: "CONFIRMED", updatedAt: now });
  }
}

/** Reverse a stage by flipping the named units back (Deployed→Prepped / Returned→Deployed). */
async function stageFlipBack(ctx: Ctx, { a, scope, projectLocationId }: StageCtx): Promise<string[]> {
  const undeploy = a.to === "UNDEPLOY";
  const byLine = await loadAccessoryUnits(
    ctx, scope, (u) => u.status === (undeploy ? "CHECKED_OUT" : "RETURNED"),
    undeploy ? "isn't deployed, so it can't be moved back to Prepped" : "isn't returned, so it can't be moved back to Deployed",
  );
  const defLoc = undeploy ? await defaultLocationId(ctx, a.organizationId) : projectLocationId;
  for (const [lineId, units] of byLine) {
    await flipLineUnits(ctx, {
      organizationId: a.organizationId, lineItemId: lineId, fromStatus: undeploy ? "CHECKED_OUT" : "RETURNED",
      toStatus: undeploy ? "CONFIRMED" : "CHECKED_OUT", toPrepStatus: undeploy ? "PACKED" : undefined,
      resetReturnedQty: !undeploy, assetStatus: undeploy ? "AVAILABLE" : "CHECKED_OUT",
      locationId: defLoc, clearLoc: undeploy, onlyUnitIds: new Set(units.map((u) => u.id)), now: a.now,
    });
    await syncLineItemRollup(ctx, lineId);
  }
  return [...byLine.keys()];
}

/** De-prepped → Returned: re-pack. The line's own prepStatus is set directly
 *  (the rollup never re-promotes a returned unit to PACKED — gearflow#797). */
async function stageUndeprep(ctx: Ctx, { a, scope }: StageCtx): Promise<string[]> {
  const byLine = await loadAccessoryUnits(
    ctx, scope, (u) => u.status === "RETURNED" && u.prepStatus !== "PACKED", "isn't de-prepped, so it can't be re-packed",
  );
  for (const [lineId, units] of byLine) {
    for (const u of units) await ctx.db.patch(u._id, { prepStatus: "PACKED", updatedAt: a.now });
    const line = await lineByCuid(ctx, lineId);
    if (line) await ctx.db.patch(line._id, { prepStatus: "PACKED", updatedAt: a.now });
  }
  return [...byLine.keys()];
}

const STAGE_HANDLERS: Record<AccessoryStageOp, (ctx: Ctx, sc: StageCtx) => Promise<string[]>> = {
  DEPLOY: stageDeploy, RETURN: stageReturn, DEPREP: stageDeprep,
  UNDEPLOY: stageFlipBack, UNRETURN: stageFlipBack, UNDEPREP: stageUndeprep,
};

/** Core unit-level stage change for ACCESSORY units. All-or-nothing: every id is
 *  validated (org, project, accessory line, right stage) before any write.
 *  Shared by the requireService mutation + the browser-direct write. */
export async function stageAccessoryUnitsCore(ctx: Ctx, a: StageAccessoryUnitsArgs): Promise<{ updatedLineIds: string[] }> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  if (!project || project.organizationId !== a.organizationId) throw new ConvexError("Project not found");
  const scope = { organizationId: a.organizationId, projectId: a.projectId, unitIds: a.unitIds };
  const lineIds = await STAGE_HANDLERS[a.to](ctx, { a, scope, projectLocationId: project.locationId ?? null });
  await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, lineIds);
  return { updatedLineIds: lineIds };
}

export const stageAccessoryUnits = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), userId: v.string(),
    unitIds: v.array(v.string()),
    to: accessoryStageOpValidator,
    returnCondition: v.optional(v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING"))),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return stageAccessoryUnitsCore(ctx, a);
  },
});

// ── Move-back (reverse a stage) ──────────────────────────────────────────────
// Every warehouse stage's primary button advances gear one step; these mutations
// are the inverse (Deployed→Prepped, Returned→Deployed, De-prepped→Returned).
// They mirror the matching forward mutation exactly, flipping unit + asset status
// (and kit bulk availability) back. Whole units only — no sub-quantity split of a
// bulk pool. Kits go through their own reverse (like checkoutKit / checkinKit).

/** Flip a line's units from one status to another (whole units, up to `want`),
 *  restoring each serialised unit's asset status + location. Also reports the
 *  bulk units flipped (`bulkFlips`) — PURE reporting only, no availability side
 *  effect here; callers that own a top-level (non-kit-child) line decide
 *  whether to apply it via `adjustBulkAvailability` (issue #801 #2 move-back
 *  parity — see undeployItemsCore / unreturnItemsCore). */
/** Does a unit qualify for this flip (status, specific parent asset, accessory parent scope)? */
function unitMatchesFlip(
  u: { status?: string; assetId?: string; parentUnitAssetId?: string },
  p: { fromStatus: string; onlyAssetId?: string; parentAssetIds?: string[] },
): boolean {
  if (u.status !== p.fromStatus) return false;
  if (p.onlyAssetId && u.assetId !== p.onlyAssetId) return false;
  return !p.parentAssetIds || (u.parentUnitAssetId != null && p.parentAssetIds.includes(u.parentUnitAssetId));
}

/** The unit patch for a flip. Un-returning / undeploying also wipes the return
 *  record, or the unit keeps a stale condition / returnedQuantity. */
function flipPatch(p: { toStatus: "CONFIRMED" | "CHECKED_OUT"; toPrepStatus?: "PACKED"; resetReturnedQty?: boolean; now: number }) {
  const wipeReturn = p.resetReturnedQty || p.toStatus === "CONFIRMED";
  return {
    status: p.toStatus,
    ...(p.toPrepStatus ? { prepStatus: p.toPrepStatus } : {}),
    ...(wipeReturn ? { returnedQuantity: 0, missingQuantity: undefined, damagedQuantity: undefined, returnCondition: undefined, returnedAt: undefined, returnedById: undefined, returnNotes: undefined } : {}),
    updatedAt: p.now,
  };
}

/** Bulk quantity a flip puts back on the shelf. Undeploy releases only what is
 *  still OUT — a partial return already released its share, so the full quantity
 *  would double-count. */
function flippedBulkQuantity(u: { quantity?: number; returnedQuantity?: number }, toStatus: "CONFIRMED" | "CHECKED_OUT"): number {
  const qty = u.quantity ?? 0;
  return toStatus === "CONFIRMED" ? Math.max(0, qty - (u.returnedQuantity ?? 0)) : qty;
}

/** A bulk unit a reverse flipped: the shelf quantity it moves and the off-stock counts its wiped return record held. */
type BulkFlip = { bulkAssetId: string; quantity: number; missing: number; damaged: number };

/** The flip wipes the return record, so the off-stock counts it held are reported for the caller to restore. */
function bulkFlipOf(
  u: { quantity?: number; returnedQuantity?: number; missingQuantity?: number; damagedQuantity?: number },
  bulkAssetId: string,
  toStatus: "CONFIRMED" | "CHECKED_OUT",
  wipesReturn: boolean,
): BulkFlip {
  const held = (n: number | undefined) => (wipesReturn ? (n ?? 0) : 0);
  return { bulkAssetId, quantity: flippedBulkQuantity(u, toStatus), missing: held(u.missingQuantity), damaged: held(u.damagedQuantity) };
}

async function flipLineUnits(
  ctx: Ctx,
  p: {
    organizationId: string; lineItemId: string;
    fromStatus: string; toStatus: "CONFIRMED" | "CHECKED_OUT";
    toPrepStatus?: "PACKED"; resetReturnedQty?: boolean;
    assetStatus: string; locationId: string | null; clearLoc: boolean;
    want?: number; now: number;
    /** Only flip the unit for this serialised parent asset (undeploy/unreturn of a specific asset). */
    onlyAssetId?: string;
    /** Accessory scope: only flip units whose parent unit is one of these assets. */
    parentAssetIds?: string[];
    /** Only flip these specific units (a relocated accessory actioned on its own). */
    onlyUnitIds?: Set<string>;
    /** Skip units for which this is true (relocated accessories on a parent's cascade). */
    exclude?: (u: AccessoryUnitRow) => boolean;
  },
): Promise<{ flipped: number; assetIds: string[]; bulkFlips: BulkFlip[] }> {
  const units = (await lineUnits(ctx, p.lineItemId))
    .filter((u) => unitMatchesFlip(u, p) && (!p.onlyUnitIds || p.onlyUnitIds.has(u.id)) && !p.exclude?.(u))
    .sort((a, b) => a.ordinal - b.ordinal);
  const toFlip = p.want != null ? units.slice(0, Math.max(0, Math.min(p.want, units.length))) : units;
  const assetIds: string[] = [];
  const bulkFlips: BulkFlip[] = [];
  const wipesReturn = p.resetReturnedQty || p.toStatus === "CONFIRMED";
  for (const u of toFlip) {
    await ctx.db.patch(u._id, flipPatch(p));
    if (u.assetId) assetIds.push(u.assetId);
    if (u.bulkAssetId) bulkFlips.push(bulkFlipOf(u, u.bulkAssetId, p.toStatus, wipesReturn));
  }
  if (assetIds.length > 0) await setAssetsStatus(ctx, assetIds, p.assetStatus, p.locationId, p.clearLoc, p.now);
  return { flipped: toFlip.length, assetIds, bulkFlips };
}

/** Apply issue #801 #2 standalone-bulk availability adjustments for a set of
 *  flipped bulk units, honoring the isKitChild gate (kit members own their own
 *  adjustment via collectKitBulkAdjustments off `kitBulkItems`, not per-unit
 *  flips). `sign` is +1 to release stock back to the shelf (undeploy) or -1 to
 *  re-consume it (unreturn) — mirrors kit move-back's documented "+1"/"-1". */
async function applyBulkFlipAvailability(
  ctx: Ctx,
  organizationId: string,
  isKitChild: boolean | undefined,
  bulkFlips: BulkFlip[],
  sign: 1 | -1,
): Promise<void> {
  if (isKitChild) return;
  for (const bf of bulkFlips) {
    // A missing / damaged count never reached the shelf (bulkOffStock.ts), so an un-return re-consumes only what came back GOOD.
    const shelf = sign < 0 ? Math.max(0, bf.quantity - bf.missing - bf.damaged) : bf.quantity;
    if (shelf > 0) await adjustBulkAvailability(ctx, organizationId, [{ bulkAssetId: bf.bulkAssetId, delta: sign * shelf }]);
    // ...and goes back on the total: onto the shelf when the units are in the building again (undeploy), back on the job when un-returned.
    await restoreBulkOffStock(ctx, organizationId, bf.bulkAssetId, bf.missing, "missing", { toShelf: sign > 0 });
    await restoreBulkOffStock(ctx, organizationId, bf.bulkAssetId, bf.damaged, "damaged", { toShelf: sign > 0 });
  }
}

/** Cascade a line's ACCESSORY children back with their parent (whole units). */
async function reverseAccessoryChildren(
  ctx: Ctx,
  p: { organizationId: string; parentLineItemId: string; fromStatus: string; toStatus: "CONFIRMED" | "CHECKED_OUT"; toPrepStatus?: "PACKED"; resetReturnedQty?: boolean; parentAssetIds?: string[]; assetStatus: string; locationId: string | null; clearLoc: boolean; now: number },
): Promise<void> {
  const children = (await childLines(ctx, p.parentLineItemId, p.organizationId)).filter((c) => c.childKind === "ACCESSORY");
  // Accessories packed in a different container are reversed from their own rows.
  const parentContainerOf = parentContainerResolver(await lineUnits(ctx, p.parentLineItemId));
  for (const child of children) {
    await flipLineUnits(ctx, {
      organizationId: p.organizationId, lineItemId: child.id,
      fromStatus: p.fromStatus, toStatus: p.toStatus, toPrepStatus: p.toPrepStatus,
      exclude: (u) => isRelocatedAccessoryUnit(u, parentContainerOf(u)),
      resetReturnedQty: p.resetReturnedQty, parentAssetIds: p.parentAssetIds,
      assetStatus: p.assetStatus, locationId: p.locationId, clearLoc: p.clearLoc, now: p.now,
    });
    await syncLineItemRollup(ctx, child.id);
  }
}

const reverseItemArg = v.object({ lineItemId: v.string(), assetId: v.optional(v.string()), quantity: v.optional(v.number()) });

/** Deployed → Prepped: reverse checkoutItems. Units CHECKED_OUT → prepped,
 *  assets back to AVAILABLE at the default location. */
export type ReverseItemsArgs = {
  organizationId: string;
  projectId: string;
  userId: string;
  items: Array<{ lineItemId: string; assetId?: string; quantity?: number }>;
  now: number;
};

/** Core Deployed → Prepped (reverse checkoutItems). Shared by requireService + browser. */
export async function undeployItemsCore(ctx: Ctx, a: ReverseItemsArgs): Promise<{ updatedLineIds: string[] }> {
  const defLoc = await defaultLocationId(ctx, a.organizationId);
  const updated = new Set<string>();
  for (const item of a.items) {
    const line = await lineByCuid(ctx, item.lineItemId);
    if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError(`Line item ${item.lineItemId} not found in project`);
    const { flipped, assetIds, bulkFlips } = await flipLineUnits(ctx, {
      organizationId: a.organizationId, lineItemId: line.id, fromStatus: "CHECKED_OUT",
      toStatus: "CONFIRMED", toPrepStatus: "PACKED", assetStatus: "AVAILABLE",
      locationId: defLoc, clearLoc: true, want: item.quantity, onlyAssetId: item.assetId, now: a.now,
    });
    const wholeLine = flipped === 0 && line.status === "CHECKED_OUT";
    if (wholeLine) {
      // Legacy unit-less line — set counters directly; a rollup would zero them.
      await ctx.db.patch(line._id, { status: "CONFIRMED", prepStatus: "PACKED", checkedOutQuantity: 0, updatedAt: a.now });
    }
    await applyBulkFlipAvailability(ctx, a.organizationId, line.isKitChild, bulkFlips, 1);
    await reverseAccessoryChildren(ctx, { organizationId: a.organizationId, parentLineItemId: line.id, parentAssetIds: assetIds.length > 0 ? assetIds : undefined, fromStatus: "CHECKED_OUT", toStatus: "CONFIRMED", toPrepStatus: "PACKED", assetStatus: "AVAILABLE", locationId: defLoc, clearLoc: true, now: a.now });
    if (!wholeLine) await syncLineItemRollup(ctx, line.id);
    await scanLog(ctx, { organizationId: a.organizationId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: "Moved back to Prepped (un-deploy)" });
    updated.add(line.id);
  }
  return { updatedLineIds: [...updated] };
}

export const undeployItems = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), items: v.array(reverseItemArg), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return undeployItemsCore(ctx, a);
  },
});

/** Returned → Deployed: reverse checkinItems. Units RETURNED → CHECKED_OUT,
 *  assets back out at the project location. */
/** Core Returned → Deployed (reverse checkinItems). Shared by requireService + browser. */
export async function unreturnItemsCore(ctx: Ctx, a: ReverseItemsArgs): Promise<{ updatedLineIds: string[] }> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  const projLoc = project?.locationId ?? null;
  const updated = new Set<string>();
  for (const item of a.items) {
    const line = await lineByCuid(ctx, item.lineItemId);
    if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError(`Line item ${item.lineItemId} not found in project`);
    const { flipped, assetIds, bulkFlips } = await flipLineUnits(ctx, {
      organizationId: a.organizationId, lineItemId: line.id, fromStatus: "RETURNED",
      toStatus: "CHECKED_OUT", resetReturnedQty: true, assetStatus: "CHECKED_OUT",
      locationId: projLoc, clearLoc: false, want: item.quantity, onlyAssetId: item.assetId, now: a.now,
    });
    const wholeLine = flipped === 0 && line.status === "RETURNED";
    if (wholeLine) {
      // Legacy unit-less line — restore checked-out counters directly; a rollup
      // would zero checkedOutQuantity (no units to recompute from).
      await ctx.db.patch(line._id, { status: "CHECKED_OUT", returnedQuantity: 0, checkedOutQuantity: line.quantity ?? 0, checkedOutAt: a.now, checkedOutById: a.userId, updatedAt: a.now });
    }
    await applyBulkFlipAvailability(ctx, a.organizationId, line.isKitChild, bulkFlips, -1);
    await reverseAccessoryChildren(ctx, { organizationId: a.organizationId, parentLineItemId: line.id, parentAssetIds: assetIds.length > 0 ? assetIds : undefined, resetReturnedQty: true, fromStatus: "RETURNED", toStatus: "CHECKED_OUT", assetStatus: "CHECKED_OUT", locationId: projLoc, clearLoc: false, now: a.now });
    if (!wholeLine) await syncLineItemRollup(ctx, line.id);
    await scanLog(ctx, { organizationId: a.organizationId, projectId: a.projectId, action: "CHECK_OUT", scannedById: a.userId, scannedAt: a.now, notes: "Moved back to Deployed (un-return)" });
    updated.add(line.id);
  }
  return { updatedLineIds: [...updated] };
}

export const unreturnItems = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), items: v.array(reverseItemArg), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return unreturnItemsCore(ctx, a);
  },
});

// ── Unit-exact un-return (Phase 4: the floor's bulk-return Undo) ─────────────
// `unreturnItemsCore` flips EVERY returned unit on a line and its accessory
// children, so it can also undo a return that came in through another scan.
// A write that wants an exact Undo snapshots its lines' units before and after
// (`snapshotReturnUnits` / `diffReturnedUnits`), hands back the ids it flipped,
// and its Undo reverses ONLY those (`unreturnUnitsCore`).

type ReturnUnitState = { lineItemId: string; status: string | undefined; returnedQuantity: number };

/** Every unit on these lines and on their ACCESSORY children (the cascade a
 *  return touches), by unit id. Org-checked: `by_parentLineItemId` is global. */
export async function snapshotReturnUnits(ctx: Ctx, organizationId: string, lineIds: readonly string[]): Promise<Map<string, ReturnUnitState>> {
  const snap = new Map<string, ReturnUnitState>();
  for (const lineId of lineIds) {
    const accessories = (await childLines(ctx, lineId, organizationId)).filter((c) => c.childKind === "ACCESSORY");
    for (const id of [lineId, ...accessories.map((c) => c.id)]) {
      for (const u of await lineUnits(ctx, id)) {
        if (u.organizationId !== organizationId) continue;
        snap.set(u.id, { lineItemId: id, status: u.status, returnedQuantity: u.returnedQuantity ?? 0 });
      }
    }
  }
  return snap;
}

/** The units that went from fully out (nothing back) to RETURNED between two
 *  snapshots, and `clean` = every unit that changed at all did exactly that
 *  (a partial bulk return, which stays CHECKED_OUT, makes it unclean). */
export function diffReturnedUnits(
  before: ReadonlyMap<string, ReturnUnitState>,
  after: ReadonlyMap<string, ReturnUnitState>,
): { unitIds: string[]; clean: boolean } {
  const unitIds: string[] = [];
  let clean = true;
  for (const [id, now] of after) {
    const was = before.get(id);
    if (!was || (was.status === now.status && was.returnedQuantity === now.returnedQuantity)) continue;
    const fullFlip = was.status === "CHECKED_OUT" && was.returnedQuantity === 0 && now.status === "RETURNED";
    if (fullFlip) unitIds.push(id);
    else clean = false;
  }
  return { unitIds, clean };
}

/** The unit's line, after proving the unit is ours, on this job, and still RETURNED. */
async function returnedUnitLine(
  ctx: Ctx,
  a: { organizationId: string; projectId: string },
  unitId: string,
  cache: ReadonlyMap<string, Doc<"projectLineItems">>,
): Promise<Doc<"projectLineItems">> {
  const u = await unitByCuid(ctx, unitId);
  if (!u || u.organizationId !== a.organizationId) throw new ConvexError("Some of these items are not on this job, so this undo isn't safe");
  const line = cache.get(u.lineItemId) ?? (await lineByCuid(ctx, u.lineItemId));
  const onJob = !!line && line.organizationId === a.organizationId && line.projectId === a.projectId;
  if (!onJob) throw new ConvexError("Some of these items are not on this job, so this undo isn't safe");
  if (u.status !== "RETURNED") throw new ConvexError(CHANGED_SINCE);
  if (u.assetId) await assertAssetStillAsReturned(ctx, a.organizationId, u);
  return line!;
}

const CHANGED_SINCE = "Some of these items have changed since, so this undo isn't safe";

/**
 * A serialised unit's ASSET can move on after the return: out on another job,
 * or into maintenance. Un-returning it then would put one asset out twice (or
 * pull it off a bench), so refuse unless the asset is still exactly what this
 * return made it and no other line holds it CHECKED_OUT.
 */
async function assertAssetStillAsReturned(
  ctx: Ctx,
  organizationId: string,
  u: { lineItemId: string; assetId?: string; returnCondition?: string | null },
): Promise<void> {
  const asset = await assetByCuid(ctx, u.assetId!);
  const expected = assetStatusFromReturnCondition((u.returnCondition ?? "GOOD") as "GOOD" | "DAMAGED" | "MISSING");
  if (!asset || asset.organizationId !== organizationId || asset.status !== expected) throw new ConvexError(CHANGED_SINCE);
  const outElsewhere = await ctx.db
    .query("projectLineItemUnits")
    .withIndex("by_organizationId_assetId_status", (q) => q.eq("organizationId", organizationId).eq("assetId", u.assetId!).eq("status", "CHECKED_OUT"))
    .take(10);
  if (outElsewhere.some((o) => o.lineItemId !== u.lineItemId)) throw new ConvexError(CHANGED_SINCE);
}

/** Returned → Deployed for EXACTLY these units. All-or-nothing: every id must
 *  be in this org, on a line of this project, and still RETURNED, or the call
 *  refuses (something changed since the forward write; an Undo is not safe). */
export async function unreturnUnitsCore(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; userId: string; unitIds: readonly string[]; now: number },
): Promise<{ updatedLineIds: string[] }> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  if (!project || project.organizationId !== a.organizationId) throw new ConvexError("Project not found");
  const byLine = new Map<string, Set<string>>();
  const lines = new Map<string, Doc<"projectLineItems">>();
  for (const id of a.unitIds) {
    const line = await returnedUnitLine(ctx, a, id, lines);
    lines.set(line.id, line);
    byLine.set(line.id, (byLine.get(line.id) ?? new Set()).add(id));
  }
  for (const [lineId, onlyUnitIds] of byLine) {
    const line = lines.get(lineId)!;
    const { bulkFlips } = await flipLineUnits(ctx, {
      organizationId: a.organizationId, lineItemId: lineId, fromStatus: "RETURNED", toStatus: "CHECKED_OUT",
      resetReturnedQty: true, assetStatus: "CHECKED_OUT", locationId: project.locationId ?? null, clearLoc: false,
      onlyUnitIds, now: a.now,
    });
    await applyBulkFlipAvailability(ctx, a.organizationId, line.isKitChild, bulkFlips, -1);
    await syncLineItemRollup(ctx, lineId);
  }
  await scanLog(ctx, { organizationId: a.organizationId, projectId: a.projectId, action: "CHECK_OUT", scannedById: a.userId, scannedAt: a.now, notes: `Moved ${a.unitIds.length} unit(s) back to Deployed (undo)` });
  await syncContainersForLines(ctx, a.organizationId, a.userId, a.now, byLine.keys());
  return { updatedLineIds: [...byLine.keys()] };
}

/** De-prepped → Returned: re-pack a returned line (prepStatus back to PACKED).
 *  Status stays RETURNED; this only reverses the de-prep prepStatus reset. */
export type UndeprepLineArgs = { organizationId: string; projectId: string; lineItemId: string; now: number };

/** Core De-prepped → Returned (re-pack a returned line). Shared by requireService + browser. */
export async function undeprepLineCore(ctx: Ctx, a: UndeprepLineArgs): Promise<{ id: string }> {
  const line = await lineByCuid(ctx, a.lineItemId);
  if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found in project");
  await ctx.db.patch(line._id, { prepStatus: "PACKED", updatedAt: a.now });
  // The line's units carry the per-unit de-prep state (see deprepReturnedLine) —
  // re-pack the returned ones with it or the Returned tab counts none of them.
  for (const u of await lineUnits(ctx, a.lineItemId)) {
    if (u.status === "RETURNED" && u.prepStatus !== "PACKED") await ctx.db.patch(u._id, { prepStatus: "PACKED", updatedAt: a.now });
  }
  for (const child of (await childLines(ctx, a.lineItemId, a.organizationId)).filter((c) => c.childKind === "ACCESSORY")) {
    await ctx.db.patch(child._id, { prepStatus: "PACKED", updatedAt: a.now });
  }
  return { id: a.lineItemId };
}

export const undeprepLine = mutation({
  args: { organizationId: v.string(), projectId: v.string(), lineItemId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return undeprepLineCore(ctx, a);
  },
});

/** Deployed → Prepped for a whole kit: reverse checkoutKit. */
type KitOpArgs = { organizationId: string; projectId: string; userId: string; kitId: string; now: number };
type KitCheckinArgs = KitOpArgs & { returnCondition: "GOOD" | "DAMAGED" | "MISSING"; notes?: string };
type KitParentLine = NonNullable<Awaited<ReturnType<typeof kitParentLine>>>;

/** Core of undeployKit for ONE validated kit (parent line found). `defLoc` is passed
 *  so a batch resolves it once. Returns [kitId, ...nestedKitIds]. */
async function undeployKitCore(ctx: Ctx, a: KitOpArgs, kitLine: KitParentLine, defLoc: string | null): Promise<string[]> {
    const prepped = { status: "CONFIRMED" as const, prepStatus: "PACKED" as const, checkedOutQuantity: 0, updatedAt: a.now };

    const children = await kitMemberLines(ctx, kitLine.id, a.organizationId);
    const nestedKitChildren = children.filter((c) => c.kitId);
    const nestedKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];

    await ctx.db.patch(kitLine._id, prepped);
    for (const c of children) await ctx.db.patch(c._id, prepped);
    for (const nestedChild of nestedKitChildren) {
      for (const gc of await kitMemberLines(ctx, nestedChild.id, a.organizationId)) await ctx.db.patch(gc._id, prepped);
      const nk = await kitByCuid(ctx, nestedChild.kitId!);
      if (nk) await patchKitStatusAt(ctx, nk, "AVAILABLE", defLoc, a.now);
    }
    await setAssetsStatus(ctx, children.filter((c) => c.assetId).map((c) => c.assetId!), "AVAILABLE", defLoc, true, a.now);
    for (const nestedChild of nestedKitChildren) {
      const gcs = await kitMemberLines(ctx, nestedChild.id, a.organizationId);
      await setAssetsStatus(ctx, gcs.filter((g) => g.assetId).map((g) => g.assetId!), "AVAILABLE", defLoc, true, a.now);
    }
    const kit = await kitByCuid(ctx, a.kitId);
    if (kit) await patchKitStatusAt(ctx, kit, "AVAILABLE", defLoc, a.now);


    // Kit per-unit: member units CHECKED_OUT → CONFIRMED (re-packed), and reverse
    // the members' accessories with them.
    await patchKitMemberUnits(ctx, kitLine.id, a.organizationId, ["CHECKED_OUT"], () => ({ status: "CONFIRMED", prepStatus: "PACKED" }), a.now);
    await cascadeKitAccessoriesReverse(ctx, kitLine.id, a.organizationId, { fromStatus: "CHECKED_OUT", toStatus: "CONFIRMED", toPrepStatus: "PACKED", assetStatus: "AVAILABLE", locationId: defLoc, clearLoc: true, now: a.now });
    await cascadeKitExtrasReverse(ctx, kitLine.id, a.organizationId, { fromStatus: "CHECKED_OUT", toStatus: "CONFIRMED", toPrepStatus: "PACKED", assetStatus: "AVAILABLE", locationId: defLoc, clearLoc: true, now: a.now });

    await scanLog(ctx, { organizationId: a.organizationId, kitId: a.kitId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: "Kit moved back to Prepped (un-deploy)" });
    return [a.kitId, ...nestedKitIds];
}

/** Full Deployed → Prepped for one kit (parent-line lookup + defLoc + core). Shared. */
export async function undeployKitFull(ctx: Ctx, a: KitOpArgs): Promise<{ kitId: string; affectedKitIds: string[] }> {
  const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, a.kitId);
  if (!kitLine) throw new ConvexError("Kit not found on this project");
  const defLoc = await defaultLocationId(ctx, a.organizationId);
  const affectedKitIds = await undeployKitCore(ctx, a, kitLine, defLoc);
  return { kitId: a.kitId, affectedKitIds };
}

export const undeployKit = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), kitId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return undeployKitFull(ctx, a);
  },
});

/**
 * Batch un-deploy (bulk single-call invariant, Phase 3): move N kits Deployed→Prepped
 * in ONE array mutation instead of the client firing one `undeployKit` per kit.
 * Per-item org+project re-check via `kitParentLine`: a kit not on this org's project is
 * SKIPPED with an error before any of its writes ({succeeded, errors}). Un-deploy only
 * RESTORES bulk availability (+1), so a valid kit's core can't underflow — the batch
 * effectively completes for every eligible kit. (Note: like any Convex mutation this is
 * ONE transaction, so a genuine mid-execution failure would roll the whole batch back;
 * the client surfaces the error and the operator retries.) `defLoc` resolved once.
 */
export type KitsBatchArgs = {
  organizationId: string; projectId: string; userId: string; kitIds: string[];
  /** Deploy only: kit extras (ACCESSORY child line ids) the deploy gate marked Leave stay behind. */
  leaveAccessoryLineIds?: string[]; now: number;
};
export type KitBatchResult = { succeeded: string[]; errors: { kitId: string; message: string; code?: string }[]; affectedKitIds: string[] };

/** Core batch Deployed → Prepped (per-kit org/project re-check, defLoc once). Shared. */
export async function undeployKitsBatchCore(ctx: Ctx, a: KitsBatchArgs): Promise<KitBatchResult> {
  const defLoc = await defaultLocationId(ctx, a.organizationId);
  const succeeded: string[] = [];
  const errors: { kitId: string; message: string }[] = [];
  const affected = new Set<string>();
  for (const kitId of a.kitIds) {
    const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, kitId);
    if (!kitLine) { errors.push({ kitId, message: "Kit not found on this project" }); continue; }
    const aff = await undeployKitCore(ctx, { organizationId: a.organizationId, projectId: a.projectId, userId: a.userId, kitId, now: a.now }, kitLine, defLoc);
    succeeded.push(kitId);
    for (const k of aff) affected.add(k);
  }
  return { succeeded, errors, affectedKitIds: [...affected] };
}

export const undeployKitsBatch = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), kitIds: v.array(v.string()), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return undeployKitsBatchCore(ctx, a);
  },
});

/** Returned → Deployed for a whole kit: reverse checkinKit. */
/** Core of unreturnKit for ONE validated kit. `projLoc` passed so a batch resolves it once. */
async function unreturnKitCore(ctx: Ctx, a: KitOpArgs, kitLine: KitParentLine, projLoc: string | null): Promise<string[]> {
    const deployed = { status: "CHECKED_OUT" as const, returnedQuantity: 0, checkedOutAt: a.now, checkedOutById: a.userId, updatedAt: a.now };

    const children = (await kitMemberLines(ctx, kitLine.id, a.organizationId)).filter((c) => c.status === "RETURNED");
    const nestedKitChildren = children.filter((c) => c.kitId);
    const nestedKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];

    await ctx.db.patch(kitLine._id, deployed);
    for (const c of children) await ctx.db.patch(c._id, deployed);
    for (const nestedChild of nestedKitChildren) {
      for (const gc of (await kitMemberLines(ctx, nestedChild.id, a.organizationId)).filter((g) => g.status === "RETURNED")) await ctx.db.patch(gc._id, deployed);
      const nk = await kitByCuid(ctx, nestedChild.kitId!);
      if (nk) await patchKitStatusAt(ctx, nk, "CHECKED_OUT", projLoc, a.now);
    }
    await setAssetsStatus(ctx, children.filter((c) => c.assetId).map((c) => c.assetId!), "CHECKED_OUT", projLoc, false, a.now);
    for (const nestedChild of nestedKitChildren) {
      const gcs = await kitMemberLines(ctx, nestedChild.id, a.organizationId);
      await setAssetsStatus(ctx, gcs.filter((g) => g.assetId).map((g) => g.assetId!), "CHECKED_OUT", projLoc, false, a.now);
    }
    const kit = await kitByCuid(ctx, a.kitId);
    if (kit) await patchKitStatusAt(ctx, kit, "CHECKED_OUT", projLoc, a.now);


    // Kit per-unit: member units RETURNED → CHECKED_OUT. Clear the return stamps
    // so a re-deployed unit doesn't carry contradictory returned* history.
    await patchKitMemberUnits(ctx, kitLine.id, a.organizationId, ["RETURNED"], () => ({ status: "CHECKED_OUT", returnedQuantity: 0, checkedOutAt: a.now, checkedOutById: a.userId, returnedAt: undefined, returnedById: undefined, returnCondition: undefined, returnStatus: undefined, returnNotes: undefined }), a.now);
    await cascadeKitAccessoriesReverse(ctx, kitLine.id, a.organizationId, { fromStatus: "RETURNED", toStatus: "CHECKED_OUT", assetStatus: "CHECKED_OUT", locationId: projLoc, clearLoc: false, now: a.now });
    await cascadeKitExtrasReverse(ctx, kitLine.id, a.organizationId, { resetReturnedQty: true, fromStatus: "RETURNED", toStatus: "CHECKED_OUT", assetStatus: "CHECKED_OUT", locationId: projLoc, clearLoc: false, now: a.now });

    await scanLog(ctx, { organizationId: a.organizationId, kitId: a.kitId, projectId: a.projectId, action: "CHECK_OUT", scannedById: a.userId, scannedAt: a.now, notes: "Kit moved back to Deployed (un-return)" });
    return [a.kitId, ...nestedKitIds];
}

/** Full Returned → Deployed for one kit (parent-line lookup + projLoc + core). Shared. */
export async function unreturnKitFull(ctx: Ctx, a: KitOpArgs): Promise<{ kitId: string; affectedKitIds: string[] }> {
  const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, a.kitId);
  if (!kitLine) throw new ConvexError("Kit not found on this project");
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  const projLoc = project?.locationId ?? null;
  const affectedKitIds = await unreturnKitCore(ctx, a, kitLine, projLoc);
  return { kitId: a.kitId, affectedKitIds };
}

export const unreturnKit = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), kitId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return unreturnKitFull(ctx, a);
  },
});

/**
 * Batch un-return (bulk single-call invariant, Phase 3): move N kits Returned→Deployed
 * in ONE array mutation instead of one `unreturnKit` per kit. Per-item org+project
 * re-check via `kitParentLine`: a kit not on this org's project is SKIPPED with an error
 * before any of its writes ({succeeded, errors}). Un-return RE-CONSUMES bulk availability
 * (−1), so — unlike un-deploy — a valid kit could in principle underflow; because a
 * Convex mutation is ONE transaction, such a mid-execution failure rolls the whole batch
 * back (atomic) rather than leaving it half-applied. The client surfaces the error and
 * the operator retries. `projLoc` resolved once (all kits share the projectId).
 */
/** Core batch Returned → Deployed (per-kit org/project re-check, projLoc once). Shared. */
export async function unreturnKitsBatchCore(ctx: Ctx, a: KitsBatchArgs): Promise<KitBatchResult> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", a.projectId)).unique();
  const projLoc = project?.locationId ?? null;
  const succeeded: string[] = [];
  const errors: { kitId: string; message: string }[] = [];
  const affected = new Set<string>();
  for (const kitId of a.kitIds) {
    const kitLine = await kitParentLine(ctx, a.projectId, a.organizationId, kitId);
    if (!kitLine) { errors.push({ kitId, message: "Kit not found on this project" }); continue; }
    const aff = await unreturnKitCore(ctx, { organizationId: a.organizationId, projectId: a.projectId, userId: a.userId, kitId, now: a.now }, kitLine, projLoc);
    succeeded.push(kitId);
    for (const k of aff) affected.add(k);
  }
  return { succeeded, errors, affectedKitIds: [...affected] };
}

export const unreturnKitsBatch = mutation({
  args: { organizationId: v.string(), projectId: v.string(), userId: v.string(), kitIds: v.array(v.string()), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return unreturnKitsBatchCore(ctx, a);
  },
});

// ── Force-return + container/quick-add (Group E3/E4) ──────────────────────────

const FORCE_RET = (now: number) => ({ status: "RETURNED" as const, returnedQuantity: 1, returnedAt: now, returnCondition: "GOOD" as const, updatedAt: now });

/** Kit per-unit: force-return the CHECKED_OUT unit(s) bound to one asset, wherever
 *  they live (loose line or kit member). Mirrors FORCE_RET onto the unit row so
 *  force-return doesn't leave a member unit stuck CHECKED_OUT (split-brain). */
async function forceReturnAssetUnits(ctx: Ctx, organizationId: string, assetId: string, userId: string, now: number): Promise<Set<string>> {
  const units = await ctx.db
    .query("projectLineItemUnits")
    .withIndex("by_organizationId_assetId_status", (q) => q.eq("organizationId", organizationId).eq("assetId", assetId).eq("status", "CHECKED_OUT"))
    .collect();
  const lineIds = new Set<string>();
  for (const u of units) {
    await ctx.db.patch(u._id, { status: "RETURNED", returnedQuantity: u.quantity ?? 1, returnedAt: now, returnedById: userId, returnCondition: "GOOD", updatedAt: now });
    lineIds.add(u.lineItemId);
  }
  return lineIds;
}

/**
 * Core force-return for ONE already-validated (existing, in-org, non-AVAILABLE) asset:
 * return every CHECKED_OUT line for the asset across all projects, flip its
 * CHECKED_OUT units → RETURNED, and reset the asset to AVAILABLE at `loc` (the default
 * location, PASSED so a batch resolves it once). Guards live in the callers so the
 * singular can throw while the batch skips + collects. Shared by the requireService
 * mirror AND the browser-direct `warehouseWrites.forceReturnAsset`.
 */
export async function forceReturnAssetCore(ctx: Ctx, organizationId: string, assetId: string, userId: string, now: number, loc: string | null): Promise<void> {
  let outLine: Doc<"projectLineItems"> | null = null;
  for (const li of await linesByAsset(ctx, assetId, organizationId)) {
    if (li.status !== "CHECKED_OUT") continue;
    outLine ??= li;
    await ctx.db.patch(li._id, FORCE_RET(now));
  }
  // Lines prepped per-unit carry the asset on the UNIT (not line.assetId), so the
  // line loop above never saw them — roll each one up or it stays CHECKED_OUT.
  const unitLineIds = await forceReturnAssetUnits(ctx, organizationId, assetId, userId, now);
  for (const lineItemId of unitLineIds) await syncLineItemRollup(ctx, lineItemId);
  outLine ??= unitLineIds.size > 0 ? await lineByCuid(ctx, [...unitLineIds][0]) : null;
  // A borrowed kit unit goes back to its kit's shelf, like every other return (`returnLocationFor`).
  const asset = await assetByCuid(ctx, assetId);
  const dest = asset ? await returnLocationFor(ctx, asset, outLine, loc) : loc;
  await setAssetsStatus(ctx, [assetId], "AVAILABLE", dest, true, now);
}

export const forceReturnAsset = mutation({
  args: { organizationId: v.string(), assetId: v.string(), userId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const asset = await assetByCuid(ctx, a.assetId);
    if (!asset || asset.organizationId !== a.organizationId) throw new ConvexError("Asset not found");
    if (asset.status === "AVAILABLE") throw new ConvexError("Asset is already available");
    const loc = await defaultLocationId(ctx, a.organizationId);
    await forceReturnAssetCore(ctx, a.organizationId, a.assetId, a.userId, a.now, loc);
    return { success: true };
  },
});

/**
 * Batch force-return of serialised assets: skip any missing / cross-org / non-CHECKED_OUT
 * asset (per-item, partial-success), return the rest. `loc` resolved once. Returns the
 * ids actually reset so a caller can name them for an audit. Shared by the requireService
 * mirror AND the browser-direct `warehouseWrites.bulkForceReturnAssets`.
 */
export async function bulkForceReturnAssetsCore(ctx: Ctx, organizationId: string, assetIds: string[], userId: string, now: number, loc: string | null): Promise<{ succeeded: string[] }> {
  const succeeded: string[] = [];
  for (const assetId of assetIds) {
    const asset = await assetByCuid(ctx, assetId);
    if (!asset || asset.organizationId !== organizationId || asset.status !== "CHECKED_OUT") continue;
    await forceReturnAssetCore(ctx, organizationId, assetId, userId, now, loc);
    succeeded.push(assetId);
  }
  return { succeeded };
}

export const bulkForceReturnAssets = mutation({
  args: { organizationId: v.string(), assetIds: v.array(v.string()), userId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const loc = await defaultLocationId(ctx, a.organizationId);
    const { succeeded } = await bulkForceReturnAssetsCore(ctx, a.organizationId, a.assetIds, a.userId, a.now, loc);
    return { count: succeeded.length };
  },
});

async function restoreKitParentLine(
  ctx: Ctx,
  parent: { _id: import("./_generated/dataModel").Id<"projectLineItems">; id: string; status?: string },
  organizationId: string,
  loc: string | null,
  now: number,
  kitsToRestore: Set<string>,
): Promise<void> {
  // MEMBER lines only: the kit's extras (ACCESSORY children) return through `cascadeKitExtrasIn`, with their units.
  const children = await kitMemberLines(ctx, parent.id, organizationId);
  const nestedKitChildren = children.filter((c) => c.kitId);
  for (const child of nestedKitChildren) {
    const grandchildren = await kitMemberLines(ctx, child.id, organizationId);
    for (const gc of grandchildren) if (gc.status === "CHECKED_OUT") await ctx.db.patch(gc._id, FORCE_RET(now));
    await setAssetsStatus(ctx, grandchildren.filter((g) => g.assetId).map((g) => g.assetId!), "AVAILABLE", loc, true, now);
  }
  const childKitIds = nestedKitChildren.map((c) => c.kitId!) as string[];
  for (const nk of childKitIds) {
    kitsToRestore.add(nk);
    const k = await kitByCuid(ctx, nk);
    if (k) {
      await releaseKitToLocation(ctx, k, loc, now);
    }
  }
  for (const c of children) if (c.status === "CHECKED_OUT") await ctx.db.patch(c._id, FORCE_RET(now));
  await setAssetsStatus(ctx, children.filter((c) => c.assetId).map((c) => c.assetId!), "AVAILABLE", loc, true, now);
  if (parent.status === "CHECKED_OUT") await ctx.db.patch(parent._id, FORCE_RET(now));
}

/**
 * Core force-return for ONE already-validated (existing, in-org, non-AVAILABLE) kit:
 * restore every parent line + children/grandchildren, nested kits + their assets,
 * member units + accessories, bulk quantities, and the root kit. `loc` (the default
 * location) is PASSED so a batch resolves it once. Returns the set of kit ids it
 * restored (incl. nested kits). Guards live in the callers so the singular can throw
 * while the batch collects per-item errors.
 */
export async function forceReturnKitCore(
  ctx: Ctx,
  organizationId: string,
  kit: NonNullable<Awaited<ReturnType<typeof kitByCuid>>>,
  userId: string,
  now: number,
  loc: string | null,
): Promise<string[]> {
  const kitsToRestore = new Set<string>([kit.id]);

  const parents = (await ctx.db.query("projectLineItems").withIndex("by_kitId", (q) => q.eq("kitId", kit.id)).collect())
    .filter((l) => l.organizationId === organizationId && !l.isKitChild);
  for (const p of parents) {
    await restoreKitParentLine(ctx, p, organizationId, loc, now, kitsToRestore);
    // Kit per-unit: flip this kit's CHECKED_OUT member units → RETURNED (and its
    // accessories) so a force-return doesn't leave members stuck deployed.
    await patchKitMemberUnits(ctx, p.id, organizationId, ["CHECKED_OUT"], (u) => ({ status: "RETURNED", returnedQuantity: u.quantity ?? 1, returnedAt: now, returnedById: userId, returnCondition: "GOOD" }), now);
    await cascadeKitAccessoriesIn(ctx, p.id, organizationId, { projectId: p.projectId, userId, defaultLocationId: loc, returnCondition: "GOOD" });
    await cascadeKitExtrasIn(ctx, p.id, organizationId, { projectId: p.projectId, userId, defaultLocationId: loc, returnCondition: "GOOD" });
  }

  await releaseKitToLocation(ctx, kit, loc, now);

  return [...kitsToRestore];
}

export const forceReturnKit = mutation({
  args: { organizationId: v.string(), kitId: v.string(), userId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const kit = await kitByCuid(ctx, a.kitId);
    if (!kit || kit.organizationId !== a.organizationId) throw new ConvexError("Kit not found");
    if (kit.status === "AVAILABLE") throw new ConvexError("Kit is already available");
    const loc = await defaultLocationId(ctx, a.organizationId);
    const affectedKitIds = await forceReturnKitCore(ctx, a.organizationId, kit, a.userId, a.now, loc);
    return { success: true, affectedKitIds };
  },
});

/**
 * Batch force-return (bulk single-call invariant, Phase 3): force-return N kits in
 * ONE Convex array mutation instead of the client firing one server round-trip per
 * kit. Partial-success ({succeeded, errors}) — a missing / cross-org / already-AVAILABLE
 * kit is skipped with an error and can't abort the batch. Per-item `organizationId`
 * re-check (`by_cuid` is a GLOBAL index → a cross-tenant id must be rejected). `loc`
 * is resolved once for the whole batch.
 */
/**
 * Batch force-return loop (partial-success): per-item `organizationId` re-check
 * (`by_cuid` is a GLOBAL index) — a missing / cross-org / already-AVAILABLE kit is
 * skipped with an error and can't abort the batch. `loc` resolved once by the caller.
 * Shared by the requireService mirror AND the browser-direct `warehouseWrites.forceReturnKits`.
 */
export async function forceReturnKitsBatchCore(ctx: Ctx, organizationId: string, kitIds: string[], userId: string, now: number, loc: string | null): Promise<{ succeeded: string[]; errors: { kitId: string; error: string }[]; affectedKitIds: string[] }> {
  const succeeded: string[] = [];
  const errors: { kitId: string; error: string }[] = [];
  const affected = new Set<string>();
  for (const kitId of kitIds) {
    const kit = await kitByCuid(ctx, kitId);
    if (!kit || kit.organizationId !== organizationId) { errors.push({ kitId, error: "Kit not found" }); continue; }
    if (kit.status === "AVAILABLE") { errors.push({ kitId, error: "Kit is already available" }); continue; }
    const aff = await forceReturnKitCore(ctx, organizationId, kit, userId, now, loc);
    succeeded.push(kitId);
    for (const k of aff) affected.add(k);
  }
  return { succeeded, errors, affectedKitIds: [...affected] };
}

export const forceReturnKitsBatch = mutation({
  args: { organizationId: v.string(), kitIds: v.array(v.string()), userId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const loc = await defaultLocationId(ctx, a.organizationId);
    return forceReturnKitsBatchCore(ctx, a.organizationId, a.kitIds, a.userId, a.now, loc);
  },
});

export type QuickAddArgs = {
  organizationId: string; projectId: string; modelId: string;
  assetId?: string; bulkAssetId?: string; quantity?: number; prepContainer?: string; userId: string; now: number;
};

/** The new line is loose, so a kit member never joins it here (no borrow on this path); a throw rolls the insert back. */
async function assertQuickAddAssetMayJoin(ctx: Ctx, a: QuickAddArgs, lineDocId: Id<"projectLineItems">): Promise<void> {
  const asset = a.assetId ? await assetByCuid(ctx, a.assetId) : null;
  const line = await ctx.db.get(lineDocId);
  if (!asset || !line) return;
  await assertSerialisedAssetMayJoinLine(ctx, { orgId: a.organizationId, line, asset, borrowFromKit: false, now: a.now });
}

/** Core quick-add: T&T preflight, EQUIPMENT line-item create (prepped), scan log.
 *  NO logActivity (scanLog only) — matches the server. Shared by the requireService
 *  mirror AND the browser-direct `warehouseWrites.quickAddAndCheckOut`. The browser
 *  write org-validates the client modelId/assetId/bulkAssetId BEFORE calling this
 *  (this core inserts them verbatim, as the trusted server always did). */
export async function quickAddCore(ctx: Ctx, a: QuickAddArgs): Promise<{ id: string }> {
    // A quick add puts a NEW line on the job, so an archived model is refused here too.
    await assertModelNotArchived(ctx, a.organizationId, a.modelId);
    await assertTestTagAllowsCheckout(ctx, a.organizationId, {
      assetIds: a.assetId ? [a.assetId] : [], bulkAssetIds: a.bulkAssetId ? [a.bulkAssetId] : [],
    });
    // LIVE-ONLY (#1228) — warehouse always operates on the live plan.
    const quickAddVersionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
    const lines = (await versionRows(ctx, "projectLineItems", quickAddVersionId))
      .filter((l) => l.organizationId === a.organizationId);
    const sortOrder = lines.reduce((m, l) => Math.max(m, l.sortOrder ?? -1), -1) + 1;
    const id = createId();
    const lineDocId = await ctx.db.insert("projectLineItems", {
      id, organizationId: a.organizationId, projectId: a.projectId, versionId: quickAddVersionId, lineageId: id, type: "EQUIPMENT", modelId: a.modelId,
      assetId: a.assetId, bulkAssetId: a.bulkAssetId, quantity: a.quantity ?? 1, sortOrder, status: "CONFIRMED",
      checkedOutQuantity: 0, prepStatus: "PENDING", prepContainer: a.prepContainer, createdAt: a.now, updatedAt: a.now,
      // Scan-to-add gear is Internal: it goes through the warehouse but is never quoted or billed (owner decision 1).
      internal: true,
    });
    await assertQuickAddAssetMayJoin(ctx, a, lineDocId);
    await scanLog(ctx, { organizationId: a.organizationId, ...(a.assetId ? { assetId: a.assetId } : {}), ...(a.bulkAssetId ? { bulkAssetId: a.bulkAssetId } : {}), projectId: a.projectId, action: "CHECK_OUT", scannedById: a.userId, scannedAt: a.now, notes: "Added to project and prepped via warehouse scan" });
    return { id };
}

export const quickAdd = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), modelId: v.string(),
    assetId: v.optional(v.string()), bulkAssetId: v.optional(v.string()),
    quantity: v.optional(v.number()), prepContainer: v.optional(v.string()), userId: v.string(), now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return quickAddCore(ctx, a);
  },
});

export type EnsureContainerArgs = { organizationId: string; projectId: string; assetId: string; modelId: string; containerName: string; now: number };

/** Core check-then-create of a container line item (idempotent via the existing
 *  (asset, project, isContainerLineItem) uniqueness check). Shared. */
export async function ensureContainerOnProjectCore(ctx: Ctx, a: EnsureContainerArgs): Promise<{ id: string; created: boolean }> {
  const existing = (await ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", a.assetId)).collect())
    .find((l) => l.projectId === a.projectId && l.organizationId === a.organizationId && l.isContainerLineItem);
  if (existing) return { id: existing.id, created: false };
  // LIVE-ONLY (#1228).
  const containerVersionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
  const lines = (await versionRows(ctx, "projectLineItems", containerVersionId))
    .filter((l) => l.organizationId === a.organizationId);
  const sortOrder = lines.reduce((m, l) => Math.max(m, l.sortOrder ?? -1), -1) + 1;
  const id = createId();
  // #1296 — pair a real projectContainers row (kind ASSET) with the line item,
  // the same "any container added also gets added onto the job" invariant
  // `projectContainersWrites.createNative` gives a browser-direct create.
  // A pre-#1296 line with no matching container (prod, before the backfill
  // runs) is expected and fine — phase 1d's backfill closes that gap.
  const containerId = createId();
  await ctx.db.insert("projectLineItems", {
    id, organizationId: a.organizationId, projectId: a.projectId, versionId: containerVersionId, lineageId: id, type: "EQUIPMENT", modelId: a.modelId, assetId: a.assetId,
    quantity: 1, sortOrder, status: "CONFIRMED", checkedOutQuantity: 0, prepStatus: "PACKED", prepContainer: a.containerName,
    containerId, isContainerLineItem: true, createdAt: a.now, updatedAt: a.now,
    // A case brought on to pack into is Internal: never quoted or billed. Set at birth only, so turning it off sticks.
    internal: true,
  });
  const containers = (await versionRows(ctx, "projectContainers", containerVersionId)).filter((c) => c.organizationId === a.organizationId);
  const containerSort = containers.reduce((m, c) => Math.max(m, c.sortOrder ?? -1), -1) + 1;
  await ctx.db.insert("projectContainers", {
    id: containerId, organizationId: a.organizationId, projectId: a.projectId, versionId: containerVersionId, lineageId: containerId,
    kind: "ASSET", assetId: a.assetId, label: a.containerName, lineItemId: id, sortOrder: containerSort, createdAt: a.now, updatedAt: a.now,
  });
  return { id, created: true };
}

export const ensureContainerOnProject = mutation({
  args: { organizationId: v.string(), projectId: v.string(), assetId: v.string(), modelId: v.string(), containerName: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return ensureContainerOnProjectCore(ctx, a);
  },
});

export type ClearPrepContainerArgs = { organizationId: string; projectId: string; containerName: string; now: number };

/** Core clear-prep-container (strip prepContainer off every line in the container). Shared. */
export async function clearPrepContainerCore(ctx: Ctx, a: ClearPrepContainerArgs): Promise<{ success: true }> {
  // LIVE-ONLY (#1228).
  const clearVersionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
  const lines = (await versionRows(ctx, "projectLineItems", clearVersionId))
    .filter((l) => l.organizationId === a.organizationId && l.prepContainer === a.containerName);
  for (const l of lines) {
    const { _id, _creationTime, prepContainer: _p, ...rest } = l;
    await ctx.db.replace(_id, { ...rest, updatedAt: a.now });
  }
  return { success: true };
}

export const clearPrepContainer = mutation({
  args: { organizationId: v.string(), projectId: v.string(), containerName: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return clearPrepContainerCore(ctx, a);
  },
});

export type SetSalePickedArgs = { organizationId: string; lineItemId: string; picked: boolean; now: number };

/**
 * NEW_STOCK sale-item pick checklist toggle (2026-08 warehouse sales-prep split).
 * Deliberately NOT the scan-driven `flipLineUnits`/prepStatus family below — a
 * NEW_STOCK sale line has no asset/bulk unit to flip. Callers (warehouseWrites.ts)
 * are responsible for confirming the line is actually a NEW_STOCK sale line before
 * calling this — it re-checks here too so a bad caller can't flip the field on an
 * EQUIPMENT line and confuse it with real prep status.
 */
export async function setSalePickedCore(ctx: Ctx, a: SetSalePickedArgs): Promise<{ id: string }> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.lineItemId)).first();
  if (!line || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found");
  if (line.type !== "SALE" || line.saleMode !== "NEW_STOCK") {
    throw new ConvexError("Only NEW_STOCK sale line items can be marked picked");
  }
  await ctx.db.patch(line._id, { salePickedAt: a.picked ? a.now : undefined, updatedAt: a.now });
  return { id: a.lineItemId };
}

/**
 * Batch container roll-up (bulk single-call invariant, Phase 3): sync N containers
 * in ONE array mutation instead of the client firing one `syncContainerStatus` per
 * container after a bulk checkout/checkin. The project's lines are read ONCE and
 * bucketed by `prepContainer` (the singular re-scanned by_projectId every call);
 * every line carries exactly one prepContainer, so the buckets are disjoint and a
 * prior container's patch can't stale another's snapshot — identical to N singular
 * calls. Each container runs the singular's rollup logic (flip the container line +
 * its asset when all contents are uniformly deployed/returned). Org scoping is
 * inherent (by_projectId scan filtered to organizationId).
 */
export type SyncContainersBatchArgs = { organizationId: string; projectId: string; containerNames: string[]; userId: string; now: number };

/** Core batch container roll-up (read lines once, bucket by prepContainer, flip each
 *  container line + asset when contents are uniformly deployed/returned). Shared. */
export async function syncContainersBatchCore(ctx: Ctx, a: SyncContainersBatchArgs): Promise<{ results: Array<{ containerName: string; updated: boolean; status?: string }> }> {
  // LIVE-ONLY (#1228).
  const syncVersionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
  const allLines = (await versionRows(ctx, "projectLineItems", syncVersionId))
    .filter((l) => l.organizationId === a.organizationId);
  const results: Array<{ containerName: string; updated: boolean; status?: string }> = [];
  for (const containerName of a.containerNames) {
      const lines = allLines.filter((l) => l.prepContainer === containerName);
      const containerLI = lines.find((l) => l.isContainerLineItem);
      if (!containerLI) { results.push({ containerName, updated: false }); continue; }
      const contents = lines.filter((l) => !l.isContainerLineItem);
      if (contents.length === 0) { results.push({ containerName, updated: false }); continue; }
      const allDeployed = contents.every((i) => i.status === "CHECKED_OUT");
      const allReturned = contents.every((i) => i.status === "RETURNED");
      const allDeployedFlag = allDeployed && containerLI.status !== "CHECKED_OUT";
      const allReturnedFlag = allReturned && containerLI.status !== "RETURNED";
      if (!allDeployedFlag && !allReturnedFlag) { results.push({ containerName, updated: false }); continue; }
      if (allDeployedFlag) {
        await ctx.db.patch(containerLI._id, { status: "CHECKED_OUT", checkedOutQuantity: containerLI.quantity ?? 1, checkedOutAt: a.now, checkedOutById: a.userId, updatedAt: a.now });
      } else {
        await ctx.db.patch(containerLI._id, { status: "RETURNED", returnedQuantity: 1, returnedAt: a.now, returnedById: a.userId, returnCondition: "GOOD", updatedAt: a.now });
      }
      if (containerLI.assetId) {
        await setAssetsStatus(ctx, [containerLI.assetId], allDeployedFlag ? "CHECKED_OUT" : "AVAILABLE", null, false, a.now);
      }
      results.push({ containerName, updated: true, status: allDeployedFlag ? "CHECKED_OUT" : "RETURNED" });
    }
    return { results };
}

export const syncContainersBatch = mutation({
  args: { organizationId: v.string(), projectId: v.string(), containerNames: v.array(v.string()), userId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return syncContainersBatchCore(ctx, a);
  },
});

// ── Bulk check-in (Group G) ───────────────────────────────────────────────────

export const checkInBulkTotals = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), userId: v.string(),
    returns: v.array(v.object({ key: v.string(), quantity: v.number(), condition: v.optional(v.union(v.literal("GOOD"), v.literal("DAMAGED"), v.literal("MISSING"))) })),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const wanted = a.returns.filter((r) => r && typeof r.quantity === "number" && r.quantity > 0);
    if (wanted.length === 0) return { returned: [] as Array<{ key: string; quantity: number; condition: string }> };

    const defaultLoc = await defaultLocationId(ctx, a.organizationId);
    // Range-scan only CHECKED_OUT lines for this project's LIVE version via the
    // composite index (was: collect ALL of the project's lines then JS-filter
    // on status). LIVE-ONLY (#1228). The remaining predicate (org /
    // not-subhire-group / accessory-or-not-kit-child) stays a JS post-filter
    // over the now-smaller candidate set.
    const checkInVersionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
    const rows = (await ctx.db.query("projectLineItems")
      .withIndex("by_versionId_status", (q) => q.eq("versionId", checkInVersionId).eq("status", "CHECKED_OUT"))
      .collect())
      .filter((r) => r.organizationId === a.organizationId && !r.subHireGroupId && (!r.isKitChild || r.childKind === "ACCESSORY"))
      .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0));

    // Batch-load the distinct models the rows reference once (rows share models),
    // instead of a per-row models.by_cuid point-read inside toInput.
    const modelIds = [...new Set(rows.map((r) => r.modelId).filter((m): m is string => !!m))];
    const modelById = new Map(
      (await Promise.all(
        modelIds.map((mid) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", mid)).unique()),
      ))
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .map((m) => [m.id, m] as const),
    );

    const toInput = async (child: typeof rows[number]): Promise<CheckInItem> => {
      const units = await lineUnits(ctx, child.id);
      let outstanding: number;
      if (units.length > 0) {
        outstanding = units.reduce((s, u) => u.status === "CHECKED_OUT" ? s + Math.max(0, (u.quantity ?? 0) - (u.returnedQuantity ?? 0)) : s, 0);
      } else outstanding = lineOutQuantity(child);
      let itemType: CheckInItemType;
      if (child.childKind === "ACCESSORY") itemType = "ACCESSORY";
      else if (child.isCustomItem) itemType = "CUSTOM";
      else if (child.subHireId) itemType = "SUBHIRE";
      else if (child.bulkAssetId) itemType = "OWNED_BULK";
      else itemType = "OWNED_SERIALISED";
      const model = child.modelId ? modelById.get(child.modelId) ?? null : null;
      return {
        lineItemId: child.id, modelId: child.modelId ?? null, modelName: model?.name ?? null, modelNumber: model?.modelNumber ?? null,
        assetId: child.assetId ?? null, bulkAssetId: child.bulkAssetId ?? null, subHireId: child.subHireId ?? null,
        isCustomItem: !!child.isCustomItem, childKind: child.childKind ?? null, sortOrder: child.sortOrder ?? 0, outstanding, itemType,
      };
    };

    const byKey = new Map<string, CheckInItem[]>();
    const labelByKey = new Map<string, string>();
    for (const r of rows) {
      const input = await toInput(r);
      const key = itemGroupKey(input);
      if (!key) continue;
      (byKey.get(key) ?? byKey.set(key, []).get(key)!).push(input);
      if (!labelByKey.has(key)) labelByKey.set(key, input.modelName ?? (input.itemType === "ACCESSORY" ? "Accessory" : "Item"));
    }

    const summary: Array<{ key: string; quantity: number; condition: string }> = [];
    for (const req of wanted) {
      const condition = req.condition ?? "GOOD";
      const groupChildren = byKey.get(req.key) ?? [];
      const { allocations, distributed } = distributeReturn(groupChildren, req.quantity);
      if (distributed < req.quantity) {
        const available = groupChildren.reduce((s, c) => s + Math.max(0, c.outstanding), 0);
        throw new ConvexError(`Cannot return ${req.quantity} of "${labelByKey.get(req.key) ?? req.key}" — only ${available} currently deployed.`);
      }
      const assetsTouched: string[] = [];
      for (const alloc of allocations) {
        if (alloc.itemType === "SUBHIRE" || alloc.itemType === "CUSTOM") {
          const line = await lineByCuid(ctx, alloc.lineItemId);
          if (!line) continue;
          // `checkedOutQuantity` is the NET count still out (lineOutQuantity), so a partial return takes it down.
          const newReturned = (line.returnedQuantity ?? 0) + alloc.quantity;
          const stillOut = lineOutQuantity(line) - alloc.quantity;
          const fully = stillOut <= 0;
          await ctx.db.patch(line._id, {
            status: fully ? "RETURNED" : "CHECKED_OUT", returnedQuantity: newReturned, returnCondition: condition,
            ...(fully ? {} : { checkedOutQuantity: stillOut }),
            ...(fully ? { returnedAt: a.now, returnedById: a.userId } : {}), updatedAt: a.now,
          });
          continue;
        }
        const { assetsTouched: touched } = await returnLineUnits(ctx, {
          organizationId: a.organizationId, projectId: a.projectId, lineItemId: alloc.lineItemId,
          assetId: alloc.assetId ?? undefined, bulkAssetId: alloc.bulkAssetId ?? undefined,
          returnCondition: condition, quantity: alloc.quantity, userId: a.userId, defaultLocationId: defaultLoc,
        });
        await syncLineItemRollup(ctx, alloc.lineItemId);
        assetsTouched.push(...touched);
      }
      for (const assetId of assetsTouched) {
        await scanLog(ctx, { organizationId: a.organizationId, assetId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: `Bulk check-in (${condition})` });
      }
      await scanLog(ctx, { organizationId: a.organizationId, projectId: a.projectId, action: "CHECK_IN", scannedById: a.userId, scannedAt: a.now, notes: `Bulk check-in: ${distributed}x ${labelByKey.get(req.key) ?? req.key} (${condition})` });
      summary.push({ key: req.key, quantity: distributed, condition });
    }
    return { returned: summary };
  },
});

/**
 * Reassign a serialised unit from its current line to another line on the SAME
 * project + SAME model — the "correct the auto-pick" action from the equipment
 * tab. The physical asset does NOT move (same project, same deployment); only
 * which order line it fulfils changes. Both lines' rollups are recomputed.
 *
 * Guards (all ConvexError so the payload survives the prod boundary):
 *  - unit must be serialised (has assetId) and not RETURNED/CANCELLED (history);
 *  - target line must be same org, same project, same model as the asset;
 *  - the asset can't already be on the target line (unique (line, asset));
 *  - the target line can't be over-assigned past its quantity.
 * Permission / activity-log stay in the server action (this is service-only).
 */
/**
 * Core serialised-unit reassign (move a unit to a different line on the same project +
 * model). `now` is PASSED so the browser wrapper writes a deterministic timestamp
 * shared with its audit row. All guards live here (thorough) — the browser wrapper
 * still org-validates the client FKs at its boundary before calling. Shared by the
 * requireService mirror AND browser-direct `warehouseWrites.reassignLineItemUnit`.
 */
export async function reassignSerialisedUnitCore(ctx: Ctx, organizationId: string, unitId: string, targetLineItemId: string, now: number) {
  const unit = await unitByCuid(ctx, unitId);
  if (!unit || unit.organizationId !== organizationId) throw new ConvexError("Unit not found in this organization");
  if (!unit.assetId) throw new ConvexError("Only serialised (asset-tagged) units can be reassigned");
  if (unit.status === "RETURNED" || unit.status === "CANCELLED") {
    throw new ConvexError("Returned units are history and can't be reassigned");
  }
  const sourceLineId = unit.lineItemId;
  if (sourceLineId === targetLineItemId) return { moved: false as const };

  const [sourceLine, targetLine, asset] = await Promise.all([
    lineByCuid(ctx, sourceLineId),
    lineByCuid(ctx, targetLineItemId),
    assetByCuid(ctx, unit.assetId),
  ]);
  if (!sourceLine) throw new ConvexError("Source line not found");
  if (!targetLine || targetLine.organizationId !== organizationId) throw new ConvexError("Target line not found in this organization");
  if (targetLine.projectId !== sourceLine.projectId) throw new ConvexError("Can only reassign within the same project");
  if (!asset || asset.organizationId !== organizationId) throw new ConvexError("Asset not found in this organization");
  if (!asset.modelId || targetLine.modelId !== asset.modelId) throw new ConvexError("That line is a different model");
  if (targetLine.isKitChild) throw new ConvexError("Kit members are fulfilled by the kit; reassign the kit instead");

  await assertSerialisedAssetMayJoinLine(ctx, { orgId: organizationId, line: targetLine, asset, borrowFromKit: false, now });

  const clash = await ctx.db
    .query("projectLineItemUnits")
    .withIndex("by_lineItemId_assetId", (q) => q.eq("lineItemId", targetLineItemId).eq("assetId", unit.assetId!))
    .unique();
  if (clash) throw new ConvexError(`${asset.assetTag} is already on the target line`);

  const targetSiblings = await lineUnits(ctx, targetLineItemId);
  const assigned = targetSiblings.filter((u) => u.status !== "CANCELLED").length;
  if (assigned >= (targetLine.quantity ?? 0)) throw new ConvexError("Target line is already fully assigned");

  await ctx.db.patch(unit._id, {
    lineItemId: targetLineItemId,
    ordinal: nextOrdinal(targetSiblings),
    updatedAt: now,
  });
  await syncLineItemRollup(ctx, sourceLineId);
  await syncLineItemRollup(ctx, targetLineItemId);
  return {
    moved: true as const,
    assetTag: asset.assetTag,
    fromLineItemId: sourceLineId,
    toLineItemId: targetLineItemId,
  };
}

export const reassignSerialisedUnit = mutation({
  args: {
    organizationId: v.string(),
    unitId: v.string(),
    targetLineItemId: v.string(),
  },
  handler: async (ctx, { organizationId, unitId, targetLineItemId }) => {
    await requireService(ctx);
    return reassignSerialisedUnitCore(ctx, organizationId, unitId, targetLineItemId, Date.now());
  },
});

/**
 * Off-inventory units ("Prep as custom item", FEATUREDOCS/11 + /12).
 *
 * A job books 3x a serialised model but only 2 are free: convert the leftover
 * unit to a custom item. It stays on the line (same price, same document row) but
 * no serial backs it, so it stops counting as stock demand
 * (`projectLineItems.offInventoryQuantity`, read through `stockBackedQty`).
 * Fulfilment-side the unit is a GENERIC unit (no asset/bulk, qty 1) — the same
 * shape `prepUnit` already creates for untagged multi-quantity lines — so it
 * counts toward `assignedQuantity` (the scan path's spare-capacity test) and is
 * prepped/deployed/returned by manual tick with no new fulfilment code.
 */
type ConvertibleLine = NonNullable<Awaited<ReturnType<typeof lineByCuid>>>;

/** Each line shape that can't carry a custom unit, checked in order; first match wins. */
const CUSTOM_UNIT_BLOCKERS: ReadonlyArray<readonly [(line: ConvertibleLine) => boolean, string]> = [
  [(line) => line.status === "CANCELLED", "This line is cancelled"],
  [(line) => (line.type ?? "EQUIPMENT") !== "EQUIPMENT" || !line.modelId, "Only equipment lines for a model can use a custom unit"],
  [
    (line) => Boolean(line.isKitChild || line.kitId || line.isContainerLineItem || line.isCustomItem) || line.subHireId != null,
    "Kit members, kits, containers, custom items and sub-hires can't use a custom unit",
  ],
  // A line pinned to a specific asset (line.assetId, no unit rows) is fulfilled by THAT asset.
  [(line) => Boolean(line.assetId), "This line is for a specific asset — it can't have a custom unit"],
];

function assertConvertibleLine(line: Awaited<ReturnType<typeof lineByCuid>>, organizationId: string, projectId: string): asserts line is ConvertibleLine {
  if (!line || line.organizationId !== organizationId || line.projectId !== projectId) throw new ConvexError("Line item not found in project");
  const blocker = CUSTOM_UNIT_BLOCKERS.find(([blocks]) => blocks(line));
  if (blocker) throw new ConvexError(blocker[1]);
}

const CLOSED_PROJECT_STATUSES = new Set(["COMPLETED", "INVOICED", "CANCELLED"]);

/** Project must be open for work, and the line must be on its LIVE version (a custom
 *  unit is reality — it moves at make-live — so it can only be created on the live plan). */
async function assertProjectOpenAndLineLive(ctx: Ctx, organizationId: string, projectId: string, line: { versionId?: string }): Promise<void> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).unique();
  if (!project || project.organizationId !== organizationId) throw new ConvexError("Project not found");
  if (CLOSED_PROJECT_STATUSES.has(project.status ?? "")) throw new ConvexError(`A ${project.status} project can't change its custom units`);
  const liveVersionId = await resolveLiveVersionIdForProject(ctx, projectId, organizationId);
  if (line.versionId && line.versionId !== liveVersionId) throw new ConvexError("Custom units can only be changed on the live version");
}

const isGenericUnit = (u: { assetId?: string; bulkAssetId?: string }) => !u.assetId && !u.bulkAssetId;

export async function convertUnitToOffInventoryCore(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; lineItemId: string; now: number },
): Promise<{ unitId: string; offInventoryQuantity: number }> {
  const line = await lineByCuid(ctx, a.lineItemId);
  assertConvertibleLine(line, a.organizationId, a.projectId);
  await assertProjectOpenAndLineLive(ctx, a.organizationId, a.projectId, line);
  // `modelId` is asserted above; models are org-scoped so re-check the row's org.
  const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", line.modelId!)).unique();
  if (!model || model.organizationId !== a.organizationId) throw new ConvexError("Model not found in this organization");
  if (model.assetType === "BULK" || line.bulkAssetId) throw new ConvexError("Only serialised gear can be converted to a custom unit");

  const siblings = await lineUnits(ctx, a.lineItemId);
  const taken = siblings.filter((u) => u.status !== "CANCELLED").reduce((n, u) => n + (u.quantity ?? 0), 0);
  if ((line.quantity ?? 0) - taken < 1) {
    throw new ConvexError("No free unit on this line to convert — every unit already has a serial or custom unit");
  }

  const unitId = createId();
  await ctx.db.insert("projectLineItemUnits", {
    id: unitId,
    organizationId: a.organizationId,
    lineItemId: a.lineItemId,
    ordinal: nextOrdinal(siblings),
    quantity: 1,
    returnedQuantity: 0,
    status: "CONFIRMED",
    // A custom unit has nothing physical to pick, so it is born ready — it is removed
    // with Convert back / de-prep, never left half-prepped.
    prepStatus: "PACKED",
    createdAt: a.now,
    updatedAt: a.now,
  });
  const offInventoryQuantity = (line.offInventoryQuantity ?? 0) + 1;
  await ctx.db.patch(line._id, { offInventoryQuantity, updatedAt: a.now });
  // The custom unit ships with the model's accessories like any other unit.
  await ensureCustomUnitAccessories(ctx, { organizationId: a.organizationId, lineItemId: a.lineItemId, unitId });
  await syncLineItemRollup(ctx, a.lineItemId);
  return { unitId, offInventoryQuantity };
}

export async function convertUnitBackToInventoryCore(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; lineItemId: string; now: number },
): Promise<{ offInventoryQuantity: number }> {
  const line = await lineByCuid(ctx, a.lineItemId);
  assertConvertibleLine(line, a.organizationId, a.projectId);
  await assertProjectOpenAndLineLive(ctx, a.organizationId, a.projectId, line);
  const current = line.offInventoryQuantity ?? 0;
  if (current < 1) throw new ConvexError("No custom unit on this line to convert back");

  // Highest ordinal first (LIFO, like deprep). Out-the-door or returned units are
  // history — never deleted.
  const removable = (await lineUnits(ctx, a.lineItemId))
    .filter((u) => isGenericUnit(u) && u.status !== "CHECKED_OUT" && u.status !== "RETURNED" && u.status !== "CANCELLED")
    .sort((x, y) => y.ordinal - x.ordinal)[0];
  if (!removable) throw new ConvexError("The custom unit is already deployed — return it before converting back");

  await removeCustomUnitAccessories(ctx, { organizationId: a.organizationId, lineItemId: a.lineItemId, unitId: removable.id });
  await ctx.db.delete(removable._id);
  const offInventoryQuantity = current - 1;
  await ctx.db.patch(line._id, { offInventoryQuantity: offInventoryQuantity === 0 ? undefined : offInventoryQuantity, updatedAt: a.now });
  await syncLineItemRollup(ctx, a.lineItemId);
  return { offInventoryQuantity };
}

/**
 * Kit-member serial reassign (Phase 4). A kit member is bound to its kit slot, so
 * "reassign" here means SWAP which physical serial fills that slot on this job —
 * point the member's unit (and its snapshot child line) at a different same-model
 * AVAILABLE asset — NOT move it to another line (that's reassignSerialisedUnit for
 * loose gear). The kit DEFINITION (kitSerializedItems) is shared across projects
 * and is never touched; only this project's snapshot changes. The parity guard is
 * model-based, so a same-model swap doesn't trip it.
 *
 * Before deployment only: once the member is CHECKED_OUT the asset is physically
 * out, so a swap would be a physical return+redeploy (out of scope — un-deploy the
 * kit first). Pre-deployment neither asset's status changes (both stay AVAILABLE
 * until checkout), so this is a pure pointer swap.
 */
/**
 * Core kit-member serial swap. `now` is PASSED so the browser wrapper writes a
 * deterministic timestamp shared with its audit row. All guards live here (thorough) —
 * the browser wrapper still org-validates the client FKs at its boundary before
 * calling. Shared by the requireService mirror AND browser-direct
 * `warehouseWrites.reassignKitMemberSerial`.
 */
export async function reassignKitMemberSerialCore(ctx: Ctx, organizationId: string, unitId: string, newAssetId: string, now: number) {
  const unit = await unitByCuid(ctx, unitId);
  if (!unit || unit.organizationId !== organizationId) throw new ConvexError("Unit not found in this organization");
  if (!unit.assetId) throw new ConvexError("Only serialised (asset-tagged) members can be reassigned");
  if (unit.status === "CHECKED_OUT") throw new ConvexError("This member is deployed — un-deploy the kit before swapping its serial");
  if (unit.status === "RETURNED" || unit.status === "CANCELLED") throw new ConvexError("Returned units are history and can't be reassigned");
  if (unit.assetId === newAssetId) return { moved: false as const };

  const line = await lineByCuid(ctx, unit.lineItemId);
  if (!line) throw new ConvexError("Line not found");
  if (!line.isKitChild) throw new ConvexError("Loose gear reassigns by line — use reassignSerialisedUnit");

  const [current, next] = await Promise.all([assetByCuid(ctx, unit.assetId), assetByCuid(ctx, newAssetId)]);
  if (!current) throw new ConvexError("Current asset not found");
  if (!next || next.organizationId !== organizationId) throw new ConvexError("Replacement asset not found in this organization");
  if (!next.modelId || next.modelId !== current.modelId) throw new ConvexError("Replacement must be the same model");
  if (next.status !== "AVAILABLE") throw new ConvexError(`${next.assetTag} is not available`);
  if (next.isActive === false) throw new ConvexError(`${next.assetTag} is retired`);
  // A member of ANOTHER kit would be an unguarded borrow: the swap never starts one (ASSET_IN_KIT).
  await assertSerialisedAssetMayJoinLine(ctx, { orgId: organizationId, line, asset: next, borrowFromKit: false, now });

  // The replacement must not already fill another live member of THIS kit.
  if (line.parentLineItemId) {
    for (const sib of await childLines(ctx, line.parentLineItemId, organizationId)) {
      const sibUnits = await lineUnits(ctx, sib.id);
      if (sibUnits.some((u) => u.assetId === newAssetId && u.status !== "CANCELLED" && u.status !== "RETURNED")) {
        throw new ConvexError(`${next.assetTag} is already assigned to this kit`);
      }
    }
  }

  // Swap the serial on both the unit and its snapshot child line. Pre-deployment
  // neither asset's status changes (both AVAILABLE until checkout).
  await ctx.db.patch(unit._id, { assetId: newAssetId, updatedAt: now });
  await ctx.db.patch(line._id, { assetId: newAssetId, updatedAt: now });
  await syncLineItemRollup(ctx, line.id);
  return { moved: true as const, fromAssetTag: current.assetTag, toAssetTag: next.assetTag, lineItemId: line.id };
}

export const reassignKitMemberSerial = mutation({
  args: { organizationId: v.string(), unitId: v.string(), newAssetId: v.string() },
  handler: async (ctx, { organizationId, unitId, newAssetId }) => {
    await requireService(ctx);
    return reassignKitMemberSerialCore(ctx, organizationId, unitId, newAssetId, Date.now());
  },
});
