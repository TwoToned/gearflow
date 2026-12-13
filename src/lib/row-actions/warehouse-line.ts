import { ArrowLeftRight, ClipboardCheck, History, PackageCheck, PackageOpen, Trash2, Undo2, Wrench } from "lucide-react";

import { buildGearLineActions, type GearLineActionRow } from "@/lib/row-actions/gear-line";
import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";
import type { JobStage } from "@/lib/warehouse-job-rows";

/**
 * The warehouse row's ⋯ (spec §5.2, §9.2): the SHARED gear menu plus the
 * warehouse verbs. Every handler that is omitted means the caller cannot do
 * that action, so the item is ABSENT, never disabled.
 */
export interface WarehouseLineActionCtx {
  stage: JobStage;
  onReportIssue?: () => void;
  /** To pick: `Prep 2 + accessories` / `Prep 2` (the label is the caller's, from `prepSelectionInfo`). */
  onPrep?: () => void;
  prepLabel?: string;
  /** To pick, a line with accessories still to pack: pack the parent alone. */
  onPrepParentOnly?: () => void;
  /** Out: `Receive…` this one line (the return check; a line with several out is received by count). */
  onReceive?: () => void;
  onMoveToCase?: () => void;
  /** Reverse one stage (Prepped → To pick, Out → Prepped, Returned → Out, De-prepped → Returned). */
  onMoveBack?: () => void;
  onConvertToCustom?: () => void;
  onConvertBackToInventory?: () => void;
  /** `Run the check only`: the Scan page's Check mode on this unit's tag, no prep write. One serialised unit only. */
  onCheckOnly?: () => void;
  /** `Where it has been`: the asset's history sheet. One serialised unit only (a multi-unit line has it per unit chip). */
  onHistory?: () => void;
  /** An Internal line nothing has been done to: `Remove` (confirmed, no Undo). Absent on a billable line or without the permission. */
  onRemoveInternal?: () => void;
}

const BACK_LABEL: Record<JobStage, string | null> = {
  pick: null, prepped: "Unpack · back to pick", out: "Move to Prepped", returned: "Move to Out", deprepped: "Move to Returned",
};

/** To pick only: the row's own Prep verbs (the action bar's, narrowed to this line). */
function prepItems(ctx: WarehouseLineActionCtx): Array<ActionItem | null> {
  if (ctx.stage !== "pick") return [];
  return [
    ctx.onPrep ? { key: "prep", label: ctx.prepLabel ?? "Prep", group: "organise", icon: PackageCheck, onSelect: ctx.onPrep } : null,
    ctx.onPrepParentOnly ? { key: "prep-parent-only", label: "Prep parent only", group: "organise", icon: PackageCheck, onSelect: ctx.onPrepParentOnly } : null,
  ];
}

/** Out only: `Receive…` this line (the stage's own Receive, narrowed to one row). */
function receiveItem(ctx: WarehouseLineActionCtx): ActionItem | null {
  return ctx.onReceive && ctx.stage === "out" ? { key: "receive", label: "Receive…", group: "organise", icon: PackageCheck, onSelect: ctx.onReceive } : null;
}

function warehouseItems(ctx: WarehouseLineActionCtx): ActionItem[] {
  const back = BACK_LABEL[ctx.stage];
  const items: Array<ActionItem | null> = [
    ...prepItems(ctx),
    receiveItem(ctx),
    ctx.onMoveToCase && ctx.stage !== "deprepped" ? { key: "move-to-case", label: "Move to case…", group: "organise", icon: ArrowLeftRight, onSelect: ctx.onMoveToCase } : null,
    ctx.onMoveBack && back ? { key: "move-back", label: back, group: "organise", icon: Undo2, onSelect: ctx.onMoveBack } : null,
    ctx.onCheckOnly ? { key: "check-only", label: "Run the check only", group: "reporting", icon: ClipboardCheck, onSelect: ctx.onCheckOnly } : null,
    ctx.onHistory ? { key: "history", label: "Where it has been", group: "reporting", icon: History, onSelect: ctx.onHistory } : null,
    ctx.onConvertToCustom ? { key: "prep-as-custom", label: "Prep as custom item", group: "organise", icon: PackageOpen, onSelect: ctx.onConvertToCustom } : null,
    ctx.onConvertBackToInventory ? { key: "custom-back", label: "Convert back to inventory", group: "organise", icon: Wrench, onSelect: ctx.onConvertBackToInventory } : null,
  ];
  return items.filter((i): i is ActionItem => !!i);
}

/** Danger goes last and red, and carries its confirm: the delete has no Undo. */
function removeItem(ctx: WarehouseLineActionCtx, title: string): ActionItem[] {
  if (!ctx.onRemoveInternal) return [];
  return [{
    key: "remove-internal", label: "Remove from job…", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onRemoveInternal,
    confirm: {
      title: `Remove ${title}?`,
      body: "It is an Internal item, so nothing is billed. This removes it from the job and cannot be undone. A picked, prepped or sent-out item is refused.",
      confirmLabel: "Remove",
    },
  }];
}

export const buildWarehouseLineActions: RowActionBuilder<GearLineActionRow, WarehouseLineActionCtx> = (row, ctx): ActionMenuSpec =>
  buildGearLineActions(row, { onReportIssue: ctx.onReportIssue, extraItems: [...warehouseItems(ctx), ...removeItem(ctx, row.title)] });
