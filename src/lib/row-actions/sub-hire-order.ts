import { Copy, FilePlus2, Paperclip, Pencil, Plus } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";
import { SUB_HIRE_TRANSITIONS, type SubHireOrderStatus } from "@/lib/sub-hire-transitions";

/** A sub-hire ORDER row in the Equipment tab's Orders section. */
export interface SubHireOrderActionRow {
  orderNumber: string;
  status: string;
}

export interface SubHireOrderActionCtx {
  /** Opens the existing SubHireOrderDialog (the full Order sheet is a follow-up). */
  onOpen: () => void;
  /** The ONE status write (`subHireWrites.setStatus` behind the tab's mutation). */
  onSetStatus: (next: SubHireOrderStatus) => void;
  /** Absent when the member cannot create sub-hire orders: the existing `duplicateSubHireNative`. */
  onDuplicate?: () => void;
  /** `Create PO`: absent when the order already has one or the member cannot create purchase orders. */
  onCreatePo?: () => void;
  /** `Attach a file…`: only while the order has a PO (its files live on the PO); opens the order sheet's Files. */
  onAttachFile?: () => void;
}

/**
 * Order row ⋯: open, then the next lifecycle step and Cancel from the shared
 * transition table. A step that does not apply is ABSENT, never disabled.
 */
export const buildSubHireOrderActions: RowActionBuilder<SubHireOrderActionRow, SubHireOrderActionCtx> = (row, ctx): ActionMenuSpec => {
  const t = SUB_HIRE_TRANSITIONS[row.status] ?? {};
  const items: ActionItem[] = [{ key: "open-order", label: "Open the order", group: "edit", kbd: "E", icon: Pencil, onSelect: ctx.onOpen }];
  if (t.cancel) {
    items.push({ key: "add-item", label: "Add an item", group: "edit", icon: Plus, onSelect: ctx.onOpen });
  }
  const forward = t.forward;
  if (forward) {
    items.push({ key: "next-status", label: forward.label, group: "organise", onSelect: () => ctx.onSetStatus(forward.status) });
  }
  const also = t.also;
  if (also) {
    items.push({ key: "also-status", label: also.label, group: "organise", onSelect: () => ctx.onSetStatus(also.status) });
  }
  if (ctx.onCreatePo) {
    items.push({ key: "create-po", label: "Create PO", group: "organise", icon: FilePlus2, onSelect: ctx.onCreatePo });
  }
  if (ctx.onAttachFile) {
    items.push({ key: "attach-file", label: "Attach a file…", group: "organise", icon: Paperclip, onSelect: ctx.onAttachFile });
  }
  if (ctx.onDuplicate) {
    items.push({ key: "duplicate-order", label: "Duplicate", group: "organise", icon: Copy, onSelect: ctx.onDuplicate });
  }
  if (t.cancel) {
    items.push({
      key: "cancel-order",
      label: "Cancel order",
      group: "danger",
      danger: true,
      onSelect: () => ctx.onSetStatus("CANCELLED"),
      confirm: {
        title: `Cancel ${row.orderNumber}?`,
        body: "The order is marked cancelled and its lines stop counting as cover on this job.",
        confirmLabel: "Cancel order",
      },
    });
  }
  return { items };
};
