"use client";

import { toast } from "sonner";

import type { useLineItemWrites } from "@/hooks/use-line-item-writes";
import type { useSubHireWrites } from "@/hooks/use-sub-hire-writes";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

type Skipped = { id: string; name: string; reason: string };
const asSkips = (s: Skipped[]) => s.map((x) => ({ name: x.name, why: x.reason }));

interface Deps {
  lineItemWrites: ReturnType<typeof useLineItemWrites>;
  subHireWrites: ReturnType<typeof useSubHireWrites>;
  /** Refresh the tab's reads after a write. */
  invalidate: () => void;
  clearSelection: () => void;
}

/**
 * The Equipment tab's bulk and copy writes over the BK-E Convex writes. Every one names what it
 * skipped in its toast (never silent). Bulk Exclude from ROI and Duplicate hand their server-side
 * exact Undo to `announceListWrite` (one guarded closure, the toast's own onClick); a confirm of
 * orders has no exact reverse, so it offers none and says so.
 */
export function useEquipmentBulkWrites({ lineItemWrites, subHireWrites, invalidate, clearSelection }: Deps) {
  /** `Exclude from ROI` (or `Include`): ONE write over the selected lines; the server decides which qualify. */
  const setRoiExclusion = async (ids: string[], excluded: boolean) => {
    try {
      const res = await lineItemWrites.setRoiExclusionMany(ids, excluded);
      invalidate();
      if (res.changed.length === 0) {
        toast.message(listWriteTitle("Nothing changed", asSkips(res.skipped)));
        return;
      }
      clearSelection();
      announceListWrite({
        title: listWriteTitle(`${excluded ? "Excluded" : "Included"} ${plural(res.changed.length, "line")} ${excluded ? "from" : "in"} ROI`, asSkips(res.skipped)),
        undoneTitle: `Put ${plural(res.changed.length, "line")} back`,
        performUndo: async () => {
          const r = await lineItemWrites.undoRoiExclusionMany(res.changed);
          invalidate();
          return r.kept.length > 0 ? `${plural(r.restored.length, "line")} put back, ${r.kept.length} had changed since and stay as they are` : undefined;
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not change ROI" });
    }
  };

  /** `Confirm n orders`: one write, the existing status transition per draft. No Undo (a confirm has no exact reverse). */
  const confirmOrders = async (orderIds: string[]) => {
    try {
      const res = await subHireWrites.confirmMany(orderIds);
      invalidate();
      if (res.confirmed.length === 0) {
        toast.message(listWriteTitle("No orders confirmed", asSkips(res.skipped)));
        return;
      }
      clearSelection();
      toast.success(`${listWriteTitle(`Confirmed ${plural(res.confirmed.length, "order")}`, asSkips(res.skipped))} · a confirmed order can't be undone`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not confirm the orders" });
    }
  };

  return { setRoiExclusion, confirmOrders };
}

/** Thrown by `runBulkEdit` after the Internal write has already shown its own error: the caller's `onError` shows nothing more. */
export class InternalWriteFailed extends Error {
  constructor() {
    super("The Internal write failed");
    this.name = "InternalWriteFailed";
  }
}

/**
 * Bulk edit's two writes in the order that keeps Optional and Internal exclusive: Make-billable runs BEFORE a patch that ticks
 * Optional, Mark-internal AFTER one that unticks it. `setInternal` resolves `false` once it has shown its error; that stops the
 * flow (no patch after a failed first write, no success after a failed trailing one) via `InternalWriteFailed`.
 */
export async function runBulkEdit<R>(a: {
  ids: string[];
  patch: { isOptional?: boolean };
  internal?: boolean;
  setInternal: (ids: string[], internal: boolean) => Promise<boolean>;
  updateMany: () => Promise<R>;
  hasPatch: boolean;
}): Promise<R | null> {
  const internalFirst = a.internal === false && a.patch.isOptional === true;
  if (internalFirst && !(await a.setInternal(a.ids, false))) throw new InternalWriteFailed();
  const r = a.hasPatch ? await a.updateMany() : null;
  if (a.internal !== undefined && !internalFirst && !(await a.setInternal(a.ids, a.internal))) throw new InternalWriteFailed();
  return r;
}

/**
 * The row ⋯ verbs that make or refresh a line, over the BK-E writes. `duplicateLine`'s Undo deletes
 * the copy only while it is untouched (the server refuses otherwise and the toast says so);
 * `syncKit` has no exact reverse (it adds and removes member lines), so it offers none and names
 * what it changed.
 */
export function useEquipmentLineCopyWrites({
  lineItemWrites,
  invalidate,
  projectId,
}: {
  lineItemWrites: ReturnType<typeof useLineItemWrites>;
  invalidate: () => void;
  projectId: string;
}) {
  const duplicateLine = async (id: string) => {
    try {
      const res = await lineItemWrites.duplicate(id);
      invalidate();
      announceListWrite({
        title: "Duplicated the line",
        undoneTitle: "Removed the copy",
        performUndo: async () => {
          await lineItemWrites.undoDuplicate(res.id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not duplicate the line" });
    }
  };

  /** `Charge as extra` / `Include in bundle` on a group member: ONE write, ONE exact Undo (refused if anything changed since). */
  const setChargeAsExtra = async (id: string, extra: boolean) => {
    try {
      const res = await lineItemWrites.setChargeAsExtra(id, extra);
      invalidate();
      if (!res.changed) {
        toast.message(extra ? "Already charged as an extra" : "Already inside the bundle");
        return;
      }
      announceListWrite({
        title: extra ? "Charged as an extra beside the group's price" : "Back inside the group's price",
        undoneTitle: extra ? "Put back inside the group's price" : "Charged as an extra again",
        performUndo: async () => {
          await lineItemWrites.undoChargeAsExtra(id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not change how this item is charged" });
    }
  };

  /**
   * `Mark internal` / `Make it billable` on lines, a Project Group or a category: ONE write, ONE exact Undo. The server's
   * refusal (`PRICING_LOCKED` names the priced rows, `INTERNAL_SECTION_MIXED` …) is shown as it is, never reworded.
   */
  const setInternal = async (target: "lines" | "group" | "category", ids: string[], internal: boolean, what: string, after?: () => void): Promise<boolean> => {
    try {
      const res = await lineItemWrites.setInternal(projectId, target, ids, internal);
      invalidate();
      if (res.changed === 0) {
        toast.message(internal ? `${what} is already Internal` : `${what} is already billable`);
        return true;
      }
      after?.();
      announceListWrite({
        title: internal ? `Marked ${what} Internal: the client will not see or be charged for it` : `${what} is billable again`,
        undoneTitle: internal ? `${what} is billable again` : `Marked ${what} Internal again`,
        performUndo: async () => {
          await lineItemWrites.undoInternal(res.auditId);
          invalidate();
        },
      });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle: internal ? "Could not mark it Internal" : "Could not make it billable" });
      return false;
    }
  };

  const syncKit = async (lineItemId: string) => {
    try {
      const r = await lineItemWrites.resyncProjectKits(projectId, lineItemId);
      invalidate();
      if (r.linesUpdated === 0) {
        toast.success("Already up to date with the kit's members");
        return;
      }
      const parts = [r.childrenAdded ? `${r.childrenAdded} added` : null, r.childrenRemoved ? `${r.childrenRemoved} removed` : null].filter(Boolean);
      toast.success(`Synced the kit's members (${parts.join(", ")})${r.unpricedChildrenAdded > 0 ? ` · ${r.unpricedChildrenAdded} added unpriced, review pricing` : ""} · can't be undone`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not sync the kit" });
    }
  };

  /** Itemise a kit by its members, or price it as one kit price; ONE write and ONE exact Undo (refused if anything changed since). */
  const setKitPricing = async (id: string, to: "ITEMIZED" | "KIT_PRICE") => {
    try {
      const res = await lineItemWrites.setKitPricingMode(id, to);
      invalidate();
      announceListWrite({
        title: to === "ITEMIZED" ? "Kit priced by its members" : "Kit priced as one kit price",
        undoneTitle: "Kit pricing put back",
        performUndo: async () => {
          await lineItemWrites.undoKitPricingMode(id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not change the kit's pricing" });
    }
  };

  /** A kit member on THIS job: ONE write, ONE exact Undo (refused if anything changed since). The catalogue kit is untouched. */
  const setKitMemberQuantity = async (id: string, quantity: number) => {
    try {
      const res = await lineItemWrites.setKitMemberQuantity(id, quantity);
      invalidate();
      announceListWrite({
        title: `Kit member now ×${quantity} on this job`,
        undoneTitle: "Kit member quantity put back",
        performUndo: async () => {
          await lineItemWrites.undoKitMemberChange(id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not change the kit member" });
    }
  };

  const removeKitMember = async (id: string) => {
    try {
      const res = await lineItemWrites.removeKitMember(id);
      invalidate();
      announceListWrite({
        title: "Member taken off the kit on this job",
        undoneTitle: "Member put back on the kit",
        performUndo: async () => {
          await lineItemWrites.undoKitMemberChange(id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not take the member off the kit" });
    }
  };

  /** A new-stock sale -> the rental fleet (before it is prepped): ONE write, ONE exact Undo (refused if anything changed since). */
  const setSaleSource = async (id: string, choice: { assetId?: string; bulkAssetId?: string }) => {
    try {
      const res = await lineItemWrites.setSaleSource(id, choice);
      invalidate();
      if (res.warning) toast.warning(res.warning);
      announceListWrite({
        title: "Sale now sold from the rental fleet",
        undoneTitle: "Sale back on new stock",
        performUndo: async () => {
          await lineItemWrites.undoSaleSource(id, res.auditId);
          invalidate();
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not change where the sale's stock comes from" });
      throw e;
    }
  };

  return { duplicateLine, setChargeAsExtra, setInternal, syncKit, setKitPricing, setSaleSource, setKitMemberQuantity, removeKitMember };
}
