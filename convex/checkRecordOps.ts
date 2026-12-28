import { v, ConvexError } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { requireService } from "./lib/auth";
import { accessoryChildrenOf, packKitExtras, ensureBulkUnit, ensureSerialisedUnit, lineUnits, prepUnit, type PackedAccessoryUnit, syncLineItemRollup, resolveOrCreateContainerByLabel, removeCustomUnitAccessories } from "./lib/fulfillment";
import { assertKitMemberNotBorrowed } from "./lib/kitBorrowGuard";
import { maybeAutoAdvanceProjectStatus } from "./lib/projectAutoStatus";
import { isRelocatedAccessoryUnit, parentContainerResolver } from "./lib/accessoryRelocation";
import { mutation } from "./lib/functions";

/**
 * Check-records prep/return — Convex port of the line-item/unit writes in
 * check-records.ts (Phase C mega-flip). The check records themselves are already
 * Convex (built into a sink + written post-commit by the server action), so these
 * mutations own only the projectLineItem / projectLineItemUnit prep-state writes.
 * The return path (completeCheckAndStore) reuses warehouseOps.checkinItems; the
 * simple single-field flips (pullItem PULLED, unpackItem UNPACKED, flag) reuse the
 * generated projectLineItems.update from the server action.
 */
type Ctx = MutationCtx;

/**
 * #1160 — who to attribute the "Auto-advanced to Prepping" audit row to.
 *
 * These four prep mutations are `requireService`: they run behind a server action
 * that DOES know the operator, but never had a reason to forward them an identity
 * (their own audit rows are written back in `src/server/check-records.ts`). The
 * status side effect is written INSIDE the transaction, so it needs one here.
 * Optional, and a caller that omits it is attributed to the platform rather than
 * losing the row — a service-context prep with no operator is still a real event.
 */
const serviceActorValidator = v.optional(v.object({ userId: v.string(), userName: v.string() }));
const SYSTEM_ACTOR = { userId: "", userName: "RVLT Flow" } as const;

/** Advance the project to PREPPING if this is the first prep on a confirmed job. */
async function autoAdvanceOnPrep(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; actor?: { userId: string; userName: string }; now: number },
): Promise<void> {
  await maybeAutoAdvanceProjectStatus(ctx, {
    orgId: a.organizationId,
    projectId: a.projectId,
    trigger: "PREP_STARTED",
    actor: a.actor ?? SYSTEM_ACTOR,
    now: a.now,
  });
}

/** Same, but only when the batch actually prepped something. An empty `items`
 *  array is a no-op, not "the warehouse started prepping" — firing on it would
 *  move the job with nothing on the bench and write a false audit row. Both
 *  batch mutations go through here so that rule lives in ONE place. */
async function autoAdvanceIfPrepped(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; actor?: { userId: string; userName: string }; now: number },
  preppedCount: number,
): Promise<void> {
  if (preppedCount === 0) return;
  await autoAdvanceOnPrep(ctx, a);
}

async function lineByCuid(ctx: Ctx, id: string) {
  return await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}
async function childLines(ctx: Ctx, parentId: string, organizationId: string) {
  // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
  return (await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", parentId)).collect())
    .filter((c) => c.organizationId === organizationId);
}
async function assetByCuid(ctx: Ctx, id: string) {
  return await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
}

/**
 * #1296 — resolve the caller's prep-container signal to a `containerId`.
 * The new `containerId` arg wins when given (including an explicit `null`
 * for Loose). Else a legacy `prepContainer` label resolves to a real
 * container, minting a CUSTOM one on first use — so an old client that
 * still sends a label keeps packing gear end to end. Neither given →
 * `undefined` (prepUnit then defaults from the line's plan on a brand new
 * unit, D9). Retired with the legacy arg itself in phase 5.
 */
async function resolvePrepContainerId(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; containerId?: string | null; prepContainer?: string | null },
): Promise<string | null | undefined> {
  if (a.containerId !== undefined) return a.containerId;
  if (!a.prepContainer) return a.prepContainer; // undefined, or an explicit "" / null clear
  return resolveOrCreateContainerByLabel(ctx, {
    organizationId: a.organizationId, projectId: a.projectId, label: a.prepContainer, now: Date.now(),
  });
}

/**
 * Core prep (pick-and-pack) of a unit — extracted so both the requireService
 * `prepItem` mutation AND the browser-direct `checkRecordWrites.completeCheckAndPack`
 * fold run byte-identical logic. Validates the line (org + project), then wraps the
 * fulfillment `prepUnit` helper. Bulk asset is ALWAYS derived from the line unless a
 * serialised asset is supplied (a crafted request can't prep against an arbitrary
 * bulk asset).
 */
export async function prepItemCore(
  ctx: Ctx,
  a: {
    organizationId: string; projectId: string; lineItemId: string;
    assetId?: string; bulkAssetId?: string;
    quantity?: number; containerId?: string | null; prepContainer?: string | null;
    includeAccessoryIds?: string[];
    /** Pick-time borrow (the packer confirmed): carried by the check-form pack too. */
    borrowFromKit?: boolean;
  },
): Promise<{ id: string }> {
  const line = await lineByCuid(ctx, a.lineItemId);
  if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found in project");
  const containerId = await resolvePrepContainerId(ctx, a);
  await prepUnit(ctx, {
    organizationId: a.organizationId, lineItemId: a.lineItemId,
    assetId: a.assetId ?? null, bulkAssetId: a.assetId ? null : (a.bulkAssetId ?? line.bulkAssetId ?? null),
    quantity: a.quantity, containerId,
    includeAccessoryIds: a.includeAccessoryIds ? new Set(a.includeAccessoryIds) : null,
    borrowFromKit: a.borrowFromKit,
  });
  return { id: a.lineItemId };
}

/** Prep (pick-and-pack) a unit. Wraps the fulfillment prepUnit helper. */
export const prepItem = mutation({
  args: {
    organizationId: v.string(), projectId: v.string(), lineItemId: v.string(),
    assetId: v.optional(v.string()), bulkAssetId: v.optional(v.string()),
    quantity: v.optional(v.number()),
    containerId: v.optional(v.union(v.string(), v.null())),
    prepContainer: v.optional(v.union(v.string(), v.null())),
    includeAccessoryIds: v.optional(v.array(v.string())), now: v.number(),
    actor: serviceActorValidator,
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const res = await prepItemCore(ctx, {
      organizationId: a.organizationId, projectId: a.projectId, lineItemId: a.lineItemId,
      assetId: a.assetId, bulkAssetId: a.bulkAssetId,
      quantity: a.quantity, containerId: a.containerId, prepContainer: a.prepContainer ?? undefined,
      includeAccessoryIds: a.includeAccessoryIds,
    });
    await autoAdvanceOnPrep(ctx, a);
    return res;
  },
});

/** Batch prep: pack many units in ONE atomic mutation. Collapses the client's
 *  per-item `prepItem` round-trip loop (warehouse "Prep Selected" / finish-check-
 *  queue / asset-picker confirm) into a single call. Items are processed in the
 *  given order, so units for the SAME lineItemId are appended deterministically —
 *  identical to the old sequential prepItemDirect loop (which was ordered "to
 *  avoid race conditions when items share the same lineItemId"). One Convex
 *  transaction, so it's all-or-nothing. */
export const prepItems = mutation({
  args: {
    organizationId: v.string(),
    projectId: v.string(),
    items: v.array(
      v.object({
        lineItemId: v.string(),
        assetId: v.optional(v.string()),
        quantity: v.optional(v.number()),
        containerId: v.optional(v.union(v.string(), v.null())),
        prepContainer: v.optional(v.union(v.string(), v.null())),
        includeAccessoryIds: v.optional(v.array(v.string())),
        accessoriesOnly: v.optional(v.boolean()),
        /** Pick-time borrow of a kit's serialised unit onto this line (the packer confirmed "Take from kit"). */
        borrowFromKit: v.optional(v.boolean()),
      }),
    ),
    now: v.number(),
    actor: serviceActorValidator,
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const touched = new Set<string>();
    const packedAccessoryUnits: PackedAccessoryUnit[] = [];
    const fully = new Set<string>();
    const partly = new Set<string>();
    for (const item of a.items) {
      const line = await lineByCuid(ctx, item.lineItemId);
      if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) {
        throw new ConvexError("Line item not found in project");
      }
      const containerId = await resolvePrepContainerId(ctx, {
        organizationId: a.organizationId, projectId: a.projectId,
        containerId: item.containerId, prepContainer: item.prepContainer,
      });
      const flipped = await prepUnit(ctx, {
        organizationId: a.organizationId,
        lineItemId: item.lineItemId,
        assetId: item.assetId ?? null,
        // Bulk asset is ALWAYS derived from the line (never client-supplied), so
        // a crafted request can't prep a line against an arbitrary bulk asset —
        // matching prepItemDirect, which likewise passes only line.bulkAssetId.
        bulkAssetId: item.assetId ? null : (line.bulkAssetId ?? null),
        quantity: item.quantity,
        containerId,
        includeAccessoryIds: item.includeAccessoryIds ? new Set(item.includeAccessoryIds) : null,
        accessoriesOnly: item.accessoriesOnly,
        borrowFromKit: item.borrowFromKit,
      });
      // What THIS call packed, per parent unit — never a re-read of line state (an accessory already packed
      // for another unit / earlier is not "packed now"). Only accessories-only items report.
      if (item.accessoriesOnly) {
        packedAccessoryUnits.push(...flipped);
        const state = await accessoryPackState(ctx, a.organizationId, item);
        for (const id of state.full) fully.add(id);
        for (const id of state.partial) partly.add(id);
      }
      touched.add(item.lineItemId);
    }
    // Once per batch, after every unit has landed — never inside the loop.
    await autoAdvanceIfPrepped(ctx, a, touched.size);
    return {
      ids: [...touched],
      packedAccessoryUnits,
      // The accessory child LINES that read FULLY packed for the requested parent units after the write (an
      // already-PACKED unit counts; a line with a requested unit still unpacked does not). The gate marks lines.
      packedAccessoryLineIds: [...fully].filter((id) => !partly.has(id)),
    };
  },
});

/** After the write: which accessory child lines of this accessories-only item are fully packed for ITS parent unit
 *  (`assetId`, or the parent-less units of a bulk/untagged parent) and honouring `includeAccessoryIds`. A line with
 *  no requested unit is neither. Read in the same transaction, so it sees this call's writes. */
async function accessoryPackState(
  ctx: MutationCtx, organizationId: string,
  item: { lineItemId: string; assetId?: string; includeAccessoryIds?: string[] },
): Promise<{ full: string[]; partial: string[] }> {
  const narrow = item.includeAccessoryIds ? new Set(item.includeAccessoryIds) : null;
  const full: string[] = [];
  const partial: string[] = [];
  for (const child of await accessoryChildrenOf(ctx, organizationId, item.lineItemId)) {
    const units = (await lineUnits(ctx, child.id)).filter((u) => {
      if (u.status === "CANCELLED") return false;
      if (item.assetId ? u.parentUnitAssetId !== item.assetId : !!u.parentUnitAssetId) return false;
      return !narrow || narrow.has(child.id) || narrow.has(u.assetId ?? u.bulkAssetId ?? child.assetId ?? child.bulkAssetId ?? child.id);
    });
    if (units.length === 0) continue;
    (units.every((u) => u.prepStatus === "PACKED") ? full : partial).push(child.id);
  }
  return { full, partial };
}

/** Core deprep of a single line — extracted so both the single `deprepItem`
 *  mutation and the batched `deprepItems` mutation run byte-identical logic. */
async function deprepItemInner(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; lineItemId: string; quantity: number; assetId?: string; now: number },
) {
  const line = await lineByCuid(ctx, a.lineItemId);
  if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found in project");
  if (line.status === "CHECKED_OUT") {
    // A line that rolls up CHECKED_OUT while a sibling unit is still out may still hold ONE returned unit waiting to
    // be de-prepped; a scan names it by asset. Only that unit moves; units still out are never touched.
    const returned = a.assetId ? (await lineUnits(ctx, a.lineItemId)).find((u) => u.assetId === a.assetId && u.status === "RETURNED" && u.prepStatus === "PACKED") : undefined;
    if (!returned) throw new ConvexError("Item is already deployed — return it first");
    await deprepReturnedUnit(ctx, line, returned, a.now);
    await syncLineItemRollup(ctx, a.lineItemId);
    return;
  }

  // A RETURNED line has no prep to remove (its units are job history) — de-prepping
  // it is the return-check reset, accessories included. Resetting only the parent
  // left its RETURNED+PACKED accessories behind, which keeps the parent on the
  // Returned tab (isInReturnedStage) with every retry a no-op.
  if (line.status === "RETURNED") {
    await deprepReturnedLine(ctx, line, { count: a.quantity, assetId: a.assetId ?? line.assetId ?? "", explicitAsset: !!a.assetId, now: a.now });
    await syncLineItemRollup(ctx, a.lineItemId);
    return;
  }

  const allPrepped = (await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", a.lineItemId)).collect())
    // Only still-prepped units are deprep-removable. RETURNED units are the
    // "what went out on this job" history (a returned line depreps via
    // completeCheckAndDeprepLine, which never deletes) — excluding them here
    // stops plain deprep from silently destroying that record. CANCELLED are
    // tombstones, likewise never deleted.
    .filter((u) => u.status !== "CHECKED_OUT" && u.status !== "RETURNED" && u.status !== "CANCELLED")
    .sort((x, y) => y.ordinal - x.ordinal); // highest ordinal first (LIFO)
  // A scan names the asset: remove THAT unit, and refuse when it is not a prepped unit on this line (never LIFO).
  const named = a.assetId ? allPrepped.find((u) => u.assetId === a.assetId) : undefined;
  if (a.assetId && !named) throw new ConvexError("That asset isn't a prepped unit on this line");
  const prepped = named ? [named] : allPrepped;

  const isPartialBulk = prepped.length === 1 && prepped[0].bulkAssetId && !prepped[0].assetId && a.quantity < (prepped[0].quantity ?? 0);
  if (isPartialBulk) {
    await ctx.db.patch(prepped[0]._id, { quantity: (prepped[0].quantity ?? 0) - a.quantity, updatedAt: a.now });
  } else {
    const removeCount = Math.min(a.quantity, prepped.length);
    const removedParentAssetIds: string[] = [];
    // Accessories packed in a different container than their parent keep their own
    // stage (accessoryRelocation.ts) — resolved BEFORE the parent units are deleted.
    const parentContainerOf = parentContainerResolver(prepped);
    let removedGenericUnits = 0;
    for (let i = 0; i < removeCount; i++) {
      if (prepped[i].assetId) removedParentAssetIds.push(prepped[i].assetId!);
      else if (!prepped[i].bulkAssetId) {
        removedGenericUnits++;
        // A custom unit takes its accessory share with it.
        if ((line.offInventoryQuantity ?? 0) > 0) await removeCustomUnitAccessories(ctx, { organizationId: a.organizationId, lineItemId: a.lineItemId, unitId: prepped[i].id });
      }
      await ctx.db.delete(prepped[i]._id);
    }
    // A removed generic unit may be a custom (off-inventory) one — de-prepping it returns
    // the slot to inventory, so the line's counter must follow or it drifts from the unit
    // rows (demand under-counted, a free slot invisible). FEATUREDOCS/12.
    if (removedGenericUnits > 0 && (line.offInventoryQuantity ?? 0) > 0) {
      const left = Math.max(0, (line.offInventoryQuantity ?? 0) - removedGenericUnits);
      await ctx.db.patch(line._id, { offInventoryQuantity: left === 0 ? undefined : left, updatedAt: a.now });
    }
    if (removedParentAssetIds.length > 0) {
      const accChildren = (await childLines(ctx, a.lineItemId, a.organizationId)).filter((c) => c.childKind === "ACCESSORY");
      for (const child of accChildren) {
        const accUnits = (await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", child.id)).collect())
          .filter((u) => u.status !== "CHECKED_OUT" && u.parentUnitAssetId && removedParentAssetIds.includes(u.parentUnitAssetId) && !isRelocatedAccessoryUnit(u, parentContainerOf(u)));
        for (const u of accUnits) await ctx.db.delete(u._id);
      }
      for (const child of accChildren) {
        // With no units left the rollup falls back to the line's CURRENT values,
        // so an emptied child would stay PACKED — reset it like the parent.
        const left = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", child.id)).collect();
        if (left.length === 0 && child.status !== "CHECKED_OUT" && child.status !== "RETURNED" && child.status !== "CANCELLED") {
          await ctx.db.patch(child._id, { prepStatus: "PENDING", status: "CONFIRMED", updatedAt: a.now });
        }
        await syncLineItemRollup(ctx, child.id);
      }
    }
  }

  // With no units left the rollup keeps the line's CURRENT status, so a fully de-prepped line would stay PREPPED (and
  // read as started). Units still packed derive it straight back.
  const reset = { prepStatus: "PENDING" as const, updatedAt: a.now, ...(line.status === "PREPPED" ? { status: "CONFIRMED" as const } : {}) };
  // Clear legacy line.assetId (kit children excepted).
  if (!line.isKitChild && line.assetId) {
    const fresh = await lineByCuid(ctx, a.lineItemId);
    if (fresh) {
      const { _id, _creationTime, assetId: _a, ...rest } = fresh;
      await ctx.db.replace(_id, { ...rest, ...reset });
    }
  } else {
    const fresh = await lineByCuid(ctx, a.lineItemId);
    if (fresh) await ctx.db.patch(fresh._id, reset);
  }
  await syncLineItemRollup(ctx, a.lineItemId);
}

/** Remove prep assignment: drop/reduce prepped units (+ cascade accessory units),
 *  clear legacy assetId, reset line prepStatus to PENDING. */
export const deprepItem = mutation({
  args: { organizationId: v.string(), projectId: v.string(), lineItemId: v.string(), quantity: v.optional(v.number()), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    await deprepItemInner(ctx, { ...a, quantity: a.quantity ?? 1 });
    return { id: a.lineItemId };
  },
});

/** Return-check deprep: reset line prepStatus PENDING (+ clear assetId) and the
 *  scoped accessory child lines + units back to PENDING. Status/returnStatus are
 *  left alone (the return-tab flow already set them). */
/** Core return-check deprep — extracted so both the requireService
 *  `completeCheckAndDeprepLine` mutation AND the browser-direct
 *  `checkRecordWrites.completeCheckAndDeprep` fold run byte-identical logic. */
export async function completeCheckAndDeprepLineCore(
  ctx: Ctx,
  a: { organizationId: string; projectId: string; lineItemId: string; resolvedAssetId?: string; now: number },
): Promise<{ id: string }> {
  const line = await lineByCuid(ctx, a.lineItemId);
  if (!line || line.projectId !== a.projectId || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found in project");
  if (line.status !== "RETURNED") throw new ConvexError(`Deprep return check requires RETURNED status (got ${line.status})`);
  if (line.prepStatus !== "PACKED" && line.prepStatus !== "PENDING") throw new ConvexError(`Deprep return check expected prepStatus=PACKED or PENDING (got ${line.prepStatus ?? "null"})`);

  // One call is one checked item (the page queues one per unit), so on a
  // multi-unit line it de-preps ONE unit — preferring the scanned asset.
  await deprepReturnedLine(ctx, line, { count: 1, assetId: a.resolvedAssetId || line.assetId || "", now: a.now });
  return { id: a.lineItemId };
}

type ReturnedLine = NonNullable<Awaited<ReturnType<typeof lineByCuid>>>;

/**
 * De-prep `count` units of a RETURNED line. A line of N units (two USB DIs on
 * one line) is de-prepped unit by unit: each de-prepped unit's `prepStatus`
 * goes PENDING and the line stays PACKED — still on the Returned tab — until
 * its last packed unit goes, which is the full line reset. The unit rows are
 * the per-unit truth for the tabs' counts (`returnedPackedUnits`).
 *
 * Falls back to the whole-line reset when there is nothing to split: a
 * single unit, a bulk pool row carrying quantity > 1, or a line that is
 * already off PACKED (rows de-prepped before units were tracked).
 */
async function deprepReturnedLine(
  ctx: Ctx,
  line: ReturnedLine,
  a: { count: number; assetId: string; explicitAsset?: boolean; now: number },
): Promise<void> {
  const units = await lineUnits(ctx, line.id);
  const packed = units.filter((u) => u.status === "RETURNED" && u.prepStatus === "PACKED");
  // A scan names its asset: if it is not waiting here (already de-prepped, or never on this line), refuse rather
  // than quietly de-prepping a different unit. LIFO stays only when no asset was named (a tracked line only: a
  // legacy line with no unit rows has nothing to match).
  if (a.explicitAsset && units.length > 0 && !packed.some((u) => u.assetId === a.assetId)) {
    throw new ConvexError("That asset is already de-prepped (or isn't waiting to be de-prepped on this line)");
  }
  const splittable = line.prepStatus === "PACKED" && packed.length > a.count && packed.every((u) => (u.quantity ?? 1) === 1);
  if (!splittable) {
    for (const u of packed) await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: a.now });
    await resetReturnedLinePrep(ctx, line, a.assetId, a.now);
    return;
  }
  // The scanned asset first, then highest ordinal first (LIFO, like prep removal).
  const ordered = [...packed.filter((u) => u.assetId === a.assetId), ...packed.filter((u) => u.assetId !== a.assetId).sort((x, y) => y.ordinal - x.ordinal)];
  for (const u of ordered.slice(0, a.count)) {
    await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: a.now });
    // Accessories follow their own parent unit; an untagged unit has none to scope by.
    if (u.assetId) await resetReturnedAccessories(ctx, line, u.assetId, a.now);
  }
}

/** De-prep ONE returned unit of a line that still has units out (the line rolls up CHECKED_OUT): only that unit
 *  and its own accessories move; the line's own status and the units still out are not touched (the rollup
 *  recomputes the line after). */
async function deprepReturnedUnit(ctx: Ctx, line: ReturnedLine, unit: Awaited<ReturnType<typeof lineUnits>>[number], now: number): Promise<void> {
  await ctx.db.patch(unit._id, { prepStatus: "PENDING", updatedAt: now });
  if (unit.assetId) await resetReturnedAccessories(ctx, line, unit.assetId, now);
}

/** Reset a RETURNED line's prepStatus to PENDING (+ clear its legacy assetId) and
 *  the scoped accessory child lines + units with it. The single body behind both
 *  the return-check deprep and the no-checks direct deprep, so the two cannot
 *  disagree about what "de-prepped" means. */
async function resetReturnedLinePrep(ctx: Ctx, line: ReturnedLine, resolvedAssetId: string, now: number): Promise<void> {
  if (!line.isKitChild && line.assetId) {
    const { _id, _creationTime, assetId: _a, ...rest } = line;
    await ctx.db.replace(_id, { ...rest, prepStatus: "PENDING", updatedAt: now });
  } else {
    await ctx.db.patch(line._id, { prepStatus: "PENDING", updatedAt: now });
  }
  await resetReturnedAccessories(ctx, line, resolvedAssetId, now);
}

/** Reset a RETURNED parent's accessory child lines + units to PENDING, scoped to
 *  `resolvedAssetId`'s own accessories (empty = every accessory). */
async function resetReturnedAccessories(ctx: Ctx, line: ReturnedLine, resolvedAssetId: string, now: number): Promise<void> {
  const accChildren = (await childLines(ctx, line.id, line.organizationId)).filter((c) => c.childKind === "ACCESSORY");
  // Accessories packed into a different container than their parent are
  // de-prepped from their own rows (warehouseOps.stageAccessoryUnits), not here.
  const parentContainerOf = parentContainerResolver(await lineUnits(ctx, line.id));
  for (const child of accChildren) {
    let include = true;
    if (resolvedAssetId) {
      if (child.assetId) {
        const ca = await assetByCuid(ctx, child.assetId);
        include = ca?.parentAssetId === resolvedAssetId;
      } else {
        include = true; // shared bulk accessory line
      }
    }
    const all = (await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", child.id)).collect())
      .filter((u) => !isRelocatedAccessoryUnit(u, parentContainerOf(u)));
    // Never a unit still CHECKED_OUT (the parent returned without its battery) or CANCELLED. An accessory packed but
    // never deployed (skipped at deploy) stays CONFIRMED+PACKED and must still reset, or it stays packed for good.
    const units = all.filter((u) => u.status !== "CHECKED_OUT" && u.status !== "CANCELLED" && (!resolvedAssetId || u.parentUnitAssetId === resolvedAssetId));
    for (const u of units) await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: now });
    // A shared accessory line (one battery line for every handheld) serves several
    // parent units: it only leaves the Returned tab once none of them still has
    // its accessory packed, and never while any of its units is still out.
    const blocked = all.some((u) => !units.includes(u) && (u.status === "CHECKED_OUT" || (u.status === "RETURNED" && u.prepStatus === "PACKED")));
    if (include && !blocked) await ctx.db.patch(child._id, { prepStatus: "PENDING", updatedAt: now });
    if (units.length > 0) await syncLineItemRollup(ctx, child.id);
  }
}

export const completeCheckAndDeprepLine = mutation({
  args: { organizationId: v.string(), projectId: v.string(), lineItemId: v.string(), resolvedAssetId: v.optional(v.string()), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return completeCheckAndDeprepLineCore(ctx, a);
  },
});

/**
 * Kit per-unit fulfillment (Phase 1): additively carry a kit member line's PREP
 * state onto its unit row(s), so the member shows Prepped/Assigned per job like
 * loose gear. Unit-only — line status stays owned by the caller's patch this
 * phase. Self-heals a missing unit (pre-change kit prepped after the migration)
 * via the same ensure* find-or-create used at kit-add. Never touches CHECKED_OUT
 * or RETURNED units (a returned member's history must survive a deprep).
 * See docs/designs/kit-per-unit-fulfillment.md.
 */
async function setKitMemberUnitPrep(ctx: Ctx, child: { id: string; organizationId: string; assetId?: string; bulkAssetId?: string; quantity?: number }, now: number, mode: "PREP" | "DEPREP") {
  if (mode === "PREP") {
    if (child.assetId) await ensureSerialisedUnit(ctx, { organizationId: child.organizationId, lineItemId: child.id, assetId: child.assetId });
    else if (child.bulkAssetId) await ensureBulkUnit(ctx, { organizationId: child.organizationId, lineItemId: child.id, bulkAssetId: child.bulkAssetId, quantity: child.quantity ?? 1 });
  }
  for (const u of await lineUnits(ctx, child.id)) {
    if (u.status === "CHECKED_OUT" || u.status === "RETURNED") continue;
    if (mode === "PREP") await ctx.db.patch(u._id, { status: "CONFIRMED", prepStatus: "PACKED", updatedAt: now });
    else await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: now });
  }
}

/** A kit's own extras (ACCESSORY children of the kit line, or of a nested kit's line): packed with the kit on prep via
 *  the parent-less accessory pack, unpacked on de-prep. Their units are asset-less / bulk, never parent-unit scoped. */
async function setKitExtrasPrep(ctx: Ctx, kitLineId: string, organizationId: string, now: number, mode: "PREP" | "DEPREP") {
  if (mode === "PREP") {
    await packKitExtras(ctx, organizationId, kitLineId);
    return;
  }
  for (const extra of (await childLines(ctx, kitLineId, organizationId)).filter((c) => c.childKind === "ACCESSORY")) {
    if (extra.status === "CHECKED_OUT" || extra.status === "CANCELLED") continue;
    for (const u of await lineUnits(ctx, extra.id)) {
      if (u.status !== "CHECKED_OUT" && u.status !== "RETURNED") await ctx.db.patch(u._id, { prepStatus: "PENDING", updatedAt: now });
    }
    await ctx.db.patch(extra._id, { prepStatus: "PENDING", updatedAt: now });
    await syncLineItemRollup(ctx, extra.id);
  }
}

/** Refuse prepping a kit tree while one of its serialised members is borrowed onto a job (KIT_MEMBER_BORROWED, like the deploy gate). Reads only. */
async function assertKitTreeMembersNotBorrowed(ctx: Ctx, parentLineItemId: string, organizationId: string, now: number) {
  for (const child of await childLines(ctx, parentLineItemId, organizationId)) {
    if (child.childKind === "ACCESSORY") continue;
    const members = child.kitId ? (await childLines(ctx, child.id, organizationId)).filter((g) => g.childKind !== "ACCESSORY" && !g.kitId) : [child];
    for (const m of members) if (m.assetId) await assertKitMemberNotBorrowed(ctx, { orgId: organizationId, assetId: m.assetId, now });
  }
}

async function setKitTreePrep(ctx: Ctx, parentLineItemId: string, organizationId: string, now: number, mode: "PREP" | "DEPREP") {
  const children = await childLines(ctx, parentLineItemId, organizationId);
  for (const child of children) {
    // The kit's own extras are handled by `setKitExtrasPrep` below, never as members.
    if (child.childKind === "ACCESSORY") continue;
    if (child.status === "CHECKED_OUT" || child.status === "CANCELLED") continue;
    if (mode === "PREP") await ctx.db.patch(child._id, { status: "CONFIRMED", prepStatus: "PACKED", updatedAt: now });
    else await ctx.db.patch(child._id, { prepStatus: "PENDING", updatedAt: now });
    if (!child.kitId) await setKitMemberUnitPrep(ctx, child, now, mode);
    for (const gc of await childLines(ctx, child.id, organizationId)) {
      if (child.kitId && gc.childKind === "ACCESSORY") continue; // a nested kit's own extra
      if (gc.status === "CHECKED_OUT" || gc.status === "CANCELLED") continue;
      if (mode === "PREP") await ctx.db.patch(gc._id, { status: "CONFIRMED", prepStatus: "PACKED", updatedAt: now });
      else await ctx.db.patch(gc._id, { prepStatus: "PENDING", updatedAt: now });
      // An accessory's unit is created PARENT-scoped (parentUnitAssetId) by
      // expandAccessoriesForAsset at deploy — a plain unit made here would sit
      // beside it as a duplicate that is never deployed or returned.
      if (!gc.kitId && gc.childKind !== "ACCESSORY") await setKitMemberUnitPrep(ctx, gc, now, mode);
    }
  }
  await setKitExtrasPrep(ctx, parentLineItemId, organizationId, now, mode);
  for (const nested of children.filter((c) => c.kitId && c.childKind !== "ACCESSORY")) await setKitExtrasPrep(ctx, nested.id, organizationId, now, mode);
  const parent = await lineByCuid(ctx, parentLineItemId);
  if (parent) {
    if (mode === "PREP") await ctx.db.patch(parent._id, { status: "CONFIRMED", prepStatus: "PACKED", updatedAt: now });
    else await ctx.db.patch(parent._id, { prepStatus: "PENDING", updatedAt: now });
  }
}

export const prepKitChildren = mutation({
  args: { organizationId: v.string(), projectId: v.string(), parentLineItemId: v.string(), now: v.number(), actor: serviceActorValidator },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const parent = await lineByCuid(ctx, a.parentLineItemId);
    if (!parent || parent.projectId !== a.projectId || parent.organizationId !== a.organizationId) throw new ConvexError("Kit line item not found");
    await assertKitTreeMembersNotBorrowed(ctx, a.parentLineItemId, a.organizationId, a.now);
    await setKitTreePrep(ctx, a.parentLineItemId, a.organizationId, a.now, "PREP");
    await autoAdvanceOnPrep(ctx, a);
    return { success: true };
  },
});

/**
 * Batch kit prep (bulk single-call invariant, Phase 3): prep N kit trees in ONE
 * array mutation instead of the client firing one `prepKitChildren` per kit.
 * Per-item org+project re-check via the parent's `by_cuid` fetch (a GLOBAL index,
 * so a kit not on this org's project is SKIPPED with a per-item error before any
 * of its writes — {succeeded, errors}, mirroring undeployKitsBatch). Each eligible
 * parent runs the identical `setKitTreePrep(... "PREP")` the singular does. Like any
 * Convex mutation this is ONE transaction; setKitTreePrep only flips prep state
 * (no inventory consumption) so a valid kit's core can't fail on a resource guard.
 */
export const prepKitsBatch = mutation({
  args: { organizationId: v.string(), projectId: v.string(), parentLineItemIds: v.array(v.string()), now: v.number(), actor: serviceActorValidator },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const succeeded: string[] = [];
    const errors: { lineItemId: string; message: string }[] = [];
    for (const parentLineItemId of a.parentLineItemIds) {
      const parent = await lineByCuid(ctx, parentLineItemId);
      if (!parent || parent.projectId !== a.projectId || parent.organizationId !== a.organizationId) {
        errors.push({ lineItemId: parentLineItemId, message: "Kit line item not found" });
        continue;
      }
      try {
        await assertKitTreeMembersNotBorrowed(ctx, parentLineItemId, a.organizationId, a.now);
      } catch (e) {
        // Read-only pre-check: nothing was written for this kit, so skip it with its own error.
        errors.push({ lineItemId: parentLineItemId, message: e instanceof ConvexError && typeof (e.data as { message?: unknown })?.message === "string" ? (e.data as { message: string }).message : "Kit has a member on another job" });
        continue;
      }
      await setKitTreePrep(ctx, parentLineItemId, a.organizationId, a.now, "PREP");
      succeeded.push(parentLineItemId);
    }
    await autoAdvanceIfPrepped(ctx, a, succeeded.length);
    return { succeeded, errors };
  },
});

export const deprepKit = mutation({
  args: { organizationId: v.string(), projectId: v.string(), parentLineItemId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const parent = await lineByCuid(ctx, a.parentLineItemId);
    if (!parent || parent.projectId !== a.projectId || parent.organizationId !== a.organizationId) throw new ConvexError("Kit line item not found");
    await setKitTreePrep(ctx, a.parentLineItemId, a.organizationId, a.now, "DEPREP");
    return { success: true };
  },
});

/** Batch deprep: reverse prep for many selected items + kits in ONE atomic
 *  mutation. Collapses the client's per-op `deprepItem` / `deprepKit` round-trip
 *  loop (warehouse "Deprep Selected"). Ops are applied in the given order — the
 *  same sequence the old loop fired — so any shared-lineItemId ordering is
 *  preserved. Item ops route through deprepItemInner (byte-identical to the
 *  single deprepItem); kit ops validate the parent + reset the kit tree, exactly
 *  as the single deprepKit does. */
export const deprepItems = mutation({
  args: {
    organizationId: v.string(),
    projectId: v.string(),
    ops: v.array(
      v.object({
        lineItemId: v.string(),
        quantity: v.optional(v.number()),
        isKit: v.optional(v.boolean()),
        /** The scanned serialised asset: de-prep THAT unit, not "one by count". */
        assetId: v.optional(v.string()),
      }),
    ),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const touched = new Set<string>();
    for (const op of a.ops) {
      if (op.isKit) {
        const parent = await lineByCuid(ctx, op.lineItemId);
        if (!parent || parent.projectId !== a.projectId || parent.organizationId !== a.organizationId) throw new ConvexError("Kit line item not found");
        await setKitTreePrep(ctx, op.lineItemId, a.organizationId, a.now, "DEPREP");
      } else {
        await deprepItemInner(ctx, {
          organizationId: a.organizationId,
          projectId: a.projectId,
          lineItemId: op.lineItemId,
          quantity: op.quantity ?? 1,
          assetId: op.assetId,
          now: a.now,
        });
      }
      touched.add(op.lineItemId);
    }
    return { ids: [...touched] };
  },
});
