"use client";

import type { MutableRefObject } from "react";
import { toast } from "sonner";
import { prepItemsBatch } from "@/server/check-records";
import { prefillOverrideReason } from "@/lib/warehouse-accessory-rules";
import {
  accessoryAssetIds,
  accessoryChildrenOf,
  isAccessoryParent,
  isMoveableAtDeployStage,
  keysForGroupEntries,
  modelDisplayName,
  type GroupEntry,
  type LineItem,
} from "@/components/warehouse/warehouse-types";
import { gatePrefill, gateSettlesItself, type ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import type { GateDecision } from "./deploy-gate-dialog";
import type { StageActions } from "./use-stage-actions";
import type { JobGates } from "./use-job-gates";
import type { useDurableScanIntake } from "@/hooks/use-durable-scan-intake";
import type { CheckOutItem, MissingAccessory, StageMutations, WarehouseWrites } from "./job-types";

type Durable = ReturnType<typeof useDurableScanIntake>;
/** Pack the named accessory child lines of these parents; resolves what the server says is now packed, or null on failure. */
export type PackAccessories = (parentKeys: string[], where: "active" | "parent", onlyAccessoryIds?: ReadonlySet<string>) => Promise<ReadonlySet<string> | null>;

/** The accessory classification the gate shows (null when already deployed/cancelled/packed). */
function missingAccessoryRow(li: LineItem, c: LineItem, isManagerTier: boolean): (MissingAccessory & { isOptional: boolean }) | null {
  if (c.status === "CANCELLED" || c.status === "CHECKED_OUT" || c.prepStatus === "PACKED") return null;
  const isOptional = c.accessoryInclusion === "OPTIONAL";
  return {
    parentLineItemId: li.id, parentName: modelDisplayName(li), accessoryLineItemId: c.id,
    accessoryName: c.model?.name || c.description || "Accessory", isOptional, tier: isOptional ? "OPTIONAL" : "DEFAULT",
    // D9: the office's own note on the plan, else the manager's stock wording; editable in the dialog.
    officeNote: isOptional ? "" : prefillOverrideReason(li, c.bulkAssetId) || (isManagerTier ? "Manager override — deployed without full verification" : ""),
  };
}

/**
 * The ONE accessory gate for every deploy entry point (selection Deploy and scan-deploy). DEFAULT /
 * OPTIONAL accessories left unpacked open the DeployGateDialog; a partly click-verified set opens the
 * "Deploy Verified Only" confirm. Every row needs an explicit decision, and a reason is only ever
 * logged if the operator typed it or kept the D9 prefill they saw (never invented).
 */
export function useDeployGate(deps: {
  projectId: string;
  lineItems: LineItem[];
  gates: JobGates;
  mutations: StageMutations;
  warehouseWrites: WarehouseWrites;
  stageActions: Pick<StageActions, "takeAccessoryStage">;
  isManagerTier: boolean;
  packAccessories: PackAccessories;
  durableRef: MutableRefObject<Durable | null>;
  setSelectedOut: (s: Set<string>) => void;
  /** The run bar's Accessories chip: pre-decides the gate's rows (`ask` decides none). */
  accessoryChoice?: ScanAccessoryChoice;
}) {
  const { projectId, lineItems, gates, mutations, warehouseWrites, stageActions, isManagerTier, packAccessories, durableRef, setSelectedOut, accessoryChoice = "ask" } = deps;
  const { verifiedKitItems, accessoryGate, setAccessoryGate, setAccessoryVerifyConfirm } = gates;

  function computeMissingAccessories(parentLineItemIds: string[]) {
    const missingDefaults: MissingAccessory[] = [];
    const missingOptionals: MissingAccessory[] = [];
    for (const id of parentLineItemIds) {
      const li = lineItems.find((l) => l.id === id);
      if (!li) continue;
      for (const c of accessoryChildrenOf(li)) {
        const row = missingAccessoryRow(li, c, isManagerTier);
        if (!row) continue;
        const { isOptional, ...rest } = row;
        (isOptional ? missingOptionals : missingDefaults).push(rest);
      }
    }
    return { missingDefaults, missingOptionals };
  }

  /** A kit PARENT line (top-level, `kitId`): it deploys through the kit batch, never `checkOutMutation`. */
  const kitIdOfParent = (lineItemId: string): string | undefined => {
    const li = lineItems.find((l) => l.id === lineItemId);
    return li && li.kitId && !li.isKitChild ? li.kitId : undefined;
  };

  /** `leaveAccessoryLineIds`: kit extras the gate marked Leave; the kit batch deploys without them. */
  function runCheckOut(allItems: CheckOutItem[], leaveAccessoryLineIds: string[] = []) {
    const kitIds = allItems.map((i) => kitIdOfParent(i.lineItemId)).filter((k): k is string => !!k);
    const items = allItems.filter((i) => !kitIdOfParent(i.lineItemId));
    if (kitIds.length > 0) mutations.kitBatchOutMutation.mutate({ kitIds, leaveAccessoryLineIds });
    if (items.length === 0) return;
    // Accessories always cascade with their parent (permanently attached), except for the per-item
    // `includeAccessoryIds` narrowing an item may carry (Deploy Verified Only / the gate's Leave rows).
    mutations.checkOutMutation
      .mutateAsync({ items, includeAccessories: true })
      .then(() => toast.success(`Deployed ${items.length} item${items.length === 1 ? "" : "s"}`))
      .catch(() => {});
  }

  /** The first accessory parent whose PACKED accessories are only partly click-verified (translated line id -> asset identity). */
  function findPartiallyVerifiedAccessoryParent(parentLineItemIds: string[]) {
    for (const id of parentLineItemIds) {
      const li = lineItems.find((l) => l.id === id);
      if (!li || !isAccessoryParent(li)) continue;
      const packed = accessoryChildrenOf(li).filter((c) => c.status !== "CANCELLED" && c.status !== "CHECKED_OUT" && c.prepStatus === "PACKED");
      const verified = packed.filter((c) => verifiedKitItems.has(c.id));
      if (verified.length > 0 && verified.length < packed.length) {
        return { li, verifiedCount: verified.length, totalCount: packed.length, verifiedAccessoryIds: accessoryAssetIds(verified) };
      }
    }
    return null;
  }

  /** Returns true when a dialog took over and the caller must NOT deploy `items` itself. */
  function openAccessoryGateIfNeeded(items: CheckOutItem[], durableOperationId?: string): boolean {
    const lineIds = items.map((i) => i.lineItemId);
    const { missingDefaults, missingOptionals } = computeMissingAccessories(lineIds);
    if (missingDefaults.length > 0 || missingOptionals.length > 0) {
      const gate = { durableOperationId, pendingCheckOutItems: items, missingDefaults, missingOptionals };
      // The chip may answer it outright (only OPTIONAL accessories, left behind): no card, the same confirm path.
      const rows = [...missingDefaults, ...missingOptionals].map((m) => ({ id: m.accessoryLineItemId, tier: m.tier }));
      const prefill = gatePrefill(accessoryChoice, rows);
      if (gateSettlesItself(rows, prefill)) void confirmGate(gate, rows.map((r) => ({ id: r.id, action: "leave" as const, reason: "" })));
      else setAccessoryGate(gate);
      return true;
    }
    const partial = findPartiallyVerifiedAccessoryParent(lineIds);
    if (!partial) return false;
    const rest = items.filter((i) => i.lineItemId !== partial.li.id);
    if (rest.length > 0) runCheckOut(rest);
    setAccessoryVerifyConfirm({
      durableOperationId, parentLineItemId: partial.li.id, parentAssetId: partial.li.assetId || undefined,
      parentName: modelDisplayName(partial.li), verifiedCount: partial.verifiedCount, totalCount: partial.totalCount,
      verifiedAccessoryIds: partial.verifiedAccessoryIds,
    });
    return true;
  }

  /** Deploy the ticked Prepped rows (kits in one batch; plain lines through the accessory gate). */
  const handleCheckOutSelected = async (keys: Iterable<string>) => {
    const outKeys = stageActions.takeAccessoryStage(new Set(keys), "DEPLOY", isMoveableAtDeployStage);
    const bulkQtyMap = new Map<string, number>();
    const plainIds: string[] = [];
    const kitLineIds: string[] = [];
    for (const key of outKeys) {
      if (key.includes(":")) { const id = key.split(":")[0]; bulkQtyMap.set(id, (bulkQtyMap.get(id) || 0) + 1); continue; }
      if (kitIdOfParent(key)) kitLineIds.push(key); else plainIds.push(key);
    }
    // A kit's own extras go through the SAME missing-accessories gate as a loose line's (runCheckOut routes the kit lines).
    const items: CheckOutItem[] = [
      ...kitLineIds.map((id) => ({ lineItemId: id })),
      ...plainIds.map((id) => ({ lineItemId: id, assetId: lineItems.find((l) => l.id === id)?.assetId || undefined })),
      ...Array.from(bulkQtyMap.entries()).map(([lineItemId, quantity]) => ({ lineItemId, quantity })),
    ];
    if (items.length === 0 || openAccessoryGateIfNeeded(items)) return;
    runCheckOut(items);
  };

  /** "Deploy this case": tick the case's entries so the existing Deploy path (gate included) is the one trigger. */
  const handleDeployContainer = (entries: GroupEntry[]) => setSelectedOut(new Set(keysForGroupEntries(entries)));

  /** Pack EXACTLY the marked extras of these kit lines (never the rest: a Leave extra stays unpacked). Resolves the
   *  extra lines the server reports packed, or null on failure (toasted). */
  const packKitExtras = async (kitLineIds: string[], packIds: Set<string>, byId: Map<string, MissingAccessory>): Promise<ReadonlySet<string> | null> => {
    if (kitLineIds.length === 0) return new Set();
    try {
      const items = kitLineIds.map((lineItemId) => ({
        lineItemId, accessoriesOnly: true as const,
        includeAccessoryIds: [...packIds].filter((id) => byId.get(id)!.parentLineItemId === lineItemId),
      }));
      const res = await prepItemsBatch(projectId, items);
      return new Set(res?.packedAccessoryLineIds ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not pack the kit's extras");
      return null;
    }
  };

  /** Pack the marked rows now. Returns false (gate stays open, nothing deployed) on a failed OR short pack. */
  const packMarked = async (packIds: Set<string>, byId: Map<string, MissingAccessory>): Promise<boolean> => {
    if (packIds.size === 0) return true;
    const parents = [...new Set([...packIds].map((id) => byId.get(id)!.parentLineItemId))];
    const kitParents = parents.filter((id) => kitIdOfParent(id));
    const kitPacked = await packKitExtras(kitParents, packIds, byId);
    if (!kitPacked) return false; // the handler already toasted
    const loose = parents.filter((id) => !kitParents.includes(id));
    const looseIds = new Set([...packIds].filter((id) => !kitParents.includes(byId.get(id)!.parentLineItemId)));
    const packed = loose.length > 0 ? await packAccessories(loose, "parent", looseIds) : new Set<string>();
    if (!packed) return false; // the handler already toasted
    const short = [...packIds].filter((id) => !packed.has(id) && !kitPacked.has(id));
    if (short.length === 0) return true;
    toast.error(`${short.length} accessor${short.length === 1 ? "y" : "ies"} could not be packed. Pack again, or choose Leave and give a reason.`);
    return false;
  };

  /** Hand the final items to the durable review (scan deploy) or deploy them now. */
  type Gate = NonNullable<typeof accessoryGate>;
  const finishGate = (gate: Gate, items: CheckOutItem[], decision: { accessoryDecision: "all" } | { accessoryDecision: "override"; skipped: Array<{ accessoryLineItemId: string; tier: "DEFAULT" | "OPTIONAL"; reason: string }> }) => {
    setAccessoryGate(null);
    if (!gate.durableOperationId) {
      // A kit deploys as a whole (no per-item narrowing), so its Leave extras travel as an explicit leave list.
      const leave = decision.accessoryDecision === "override" ? decision.skipped.map((s) => s.accessoryLineItemId) : [];
      runCheckOut(items, leave);
      return;
    }
    const item = items[0];
    const kitId = kitIdOfParent(item.lineItemId);
    // A scanned kit deploys whole: its Leave extras ride as `skippedAccessories` (the server leaves them behind), never
    // an `includeAccessoryIds` narrowing.
    const base = kitId ? { lineItemId: item.lineItemId, kitId } : { lineItemId: item.lineItemId, assetId: item.assetId };
    const narrowing = kitId ? {} : { includeAccessoryIds: item.includeAccessoryIds };
    if (decision.accessoryDecision === "all") durableRef.current?.review(gate.durableOperationId, { ...base, accessoryDecision: "all" });
    else durableRef.current?.review(gate.durableOperationId, { ...base, accessoryDecision: "override", ...narrowing, skippedAccessories: decision.skipped });
  };

  /** Narrow each pending parent's accessory cascade to exclude the accessories declared missing. */
  const narrowItems = (items: CheckOutItem[], skippedLineIds: Set<string>): CheckOutItem[] =>
    items.map((item) => {
      const li = lineItems.find((l) => l.id === item.lineItemId);
      if (!li) return item;
      const all = accessoryChildrenOf(li);
      const eligible = all.filter((c) => !skippedLineIds.has(c.id));
      return eligible.length === all.length ? item : { ...item, includeAccessoryIds: accessoryAssetIds(eligible) };
    });

  /**
   * `pack` rows are packed now (exactly those) and deploy with their parent; `leave` rows are logged with
   * the operator's own reason. Anything the server did not pack keeps the gate open: it is never turned
   * into "all" and never given an invented reason. Resolves true once the gate is settled (deployed or handed to review).
   */
  const confirmGate = async (gate: Gate, decisions: GateDecision[]): Promise<boolean> => {
    const { pendingCheckOutItems, missingDefaults, missingOptionals } = gate;
    const byId = new Map([...missingDefaults, ...missingOptionals].map((m) => [m.accessoryLineItemId, m]));
    const decided = new Map(decisions.filter((d) => byId.has(d.id)).map((d) => [d.id, d]));
    if (decided.size !== byId.size) { toast.error("Decide every accessory (Pack now or Leave) before deploying"); return false; }
    const packIds = new Set([...decided.values()].filter((d) => d.action === "pack").map((d) => d.id));
    if (!(await packMarked(packIds, byId))) return false;

    const skipped = [...decided.values()].filter((d) => d.action === "leave")
      .map((d) => ({ accessoryLineItemId: d.id, tier: byId.get(d.id)!.tier, reason: d.reason.trim() || "No reason recorded" }));
    if (skipped.length === 0) { finishGate(gate, pendingCheckOutItems, { accessoryDecision: "all" }); return true; }
    if (!gate.durableOperationId) {
      const parentName = missingDefaults[0]?.parentName ?? missingOptionals[0]?.parentName ?? "line item";
      try { await warehouseWrites.logAccessoryCheckoutOverride(projectId, parentName, skipped); } catch { /* the audit write never blocks the deploy */ }
    }
    finishGate(gate, narrowItems(pendingCheckOutItems, new Set(skipped.map((s) => s.accessoryLineItemId))), { accessoryDecision: "override", skipped });
    return true;
  };
  const confirmAccessoryGate = async (decisions: GateDecision[]): Promise<boolean> => (accessoryGate ? confirmGate(accessoryGate, decisions) : false);

  return { openAccessoryGateIfNeeded, runCheckOut, handleCheckOutSelected, handleDeployContainer, confirmAccessoryGate };
}
export type DeployGate = ReturnType<typeof useDeployGate>;
