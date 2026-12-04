import { ArrowLeftRight, CheckCircle2, FolderTree, Pencil, Trash2, TrendingDown, Truck } from "lucide-react";

import type { BulkAction, BulkActionBuilder } from "@/lib/primitives/types";
import { canExcludeFromRoi } from "@/lib/roi";

export interface BulkEquipmentRow {
  type?: string | null;
  modelId?: string | null;
  isKitChild?: boolean | null;
  excludeFromRoi?: boolean | null;
  isCustomItem?: boolean | null;
  isContainerLineItem?: boolean | null;
  subHireId?: string | null;
  /** Units this line is short of stock AND the row may be sub-hired for (absent/0 = not eligible). */
  shortUnits?: number | null;
  /** The line is a member of a Project Group (the bar's `n in groups`). */
  inGroup?: boolean | null;
}

export interface BulkEquipmentCtx {
  onEdit?: () => void;
  onMoveToGroup?: () => void;
  onMoveToCategory?: () => void;
  onExcludeFromRoi?: () => void;
  /** Absent when the member cannot create sub-hire orders. Opens the shortfall sheet for each short line. */
  onSubHireShort?: () => void;
  /** The count `Sub-hire n short` prints when the caller has no per-row `shortUnits` to sum (the wizard's What step counts its own cover). */
  subHireShortCount?: number;
  /** Selected sub-hire orders that are still drafts (the bar's `Confirm n orders`). */
  draftOrders?: number;
  /** Absent when the member cannot update sub-hire orders: the existing status write, per draft order. */
  onConfirmOrders?: () => void;
  /** The surface's own BulkDeleteDialog owns the confirm (it names what stays). */
  onDelete?: () => void;
}

/** `n in groups` for the bar's detail (empty when none are). */
export function bulkEquipmentDetail(rows: BulkEquipmentRow[]): string | undefined {
  const n = rows.filter((r) => r.inGroup).length;
  return n > 0 ? `${n} in groups` : undefined;
}

/** `Move to…` and its two children; absent when the caller can do neither. */
function moveVerb(ctx: BulkEquipmentCtx): BulkAction | false {
  const entries: Array<BulkAction | false | undefined> = [
    ctx.onMoveToGroup && { key: "move-group", group: "organise", icon: ArrowLeftRight, label: () => "Group…", onSelect: ctx.onMoveToGroup },
    ctx.onMoveToCategory && { key: "move-category", group: "organise", icon: FolderTree, label: () => "Category…", onSelect: ctx.onMoveToCategory },
  ];
  const children = entries.filter((a): a is BulkAction => !!a);
  // A parent with children never runs its own handler.
  return children.length > 0 && { key: "move", group: "organise", label: () => "Move to…", children, onSelect: () => undefined };
}

/** `Exclude from ROI`, counting only the rows it can still change. */
function excludeVerb(rows: BulkEquipmentRow[], ctx: BulkEquipmentCtx): BulkAction | false | undefined {
  const excludable = rows.filter((r) => canExcludeFromRoi(r) && !r.excludeFromRoi).length;
  return ctx.onExcludeFromRoi && excludable > 0 && {
    key: "exclude-roi", group: "reporting", icon: TrendingDown,
    label: () => (excludable === rows.length ? "Exclude from ROI" : `Exclude ${excludable} from ROI`),
    onSelect: ctx.onExcludeFromRoi,
  };
}

/** The two primary verbs: `Confirm n orders` (selected order rows) and `Sub-hire n short`. */
function primaryVerbs(rows: BulkEquipmentRow[], ctx: BulkEquipmentCtx, drafts: number): Array<BulkAction | false | undefined> {
  const shortUnits = ctx.subHireShortCount ?? rows.reduce((n, r) => n + (r.shortUnits && r.shortUnits > 0 ? r.shortUnits : 0), 0);
  return [
    ctx.onConfirmOrders && drafts > 0 && {
      key: "confirm-orders", group: "edit", icon: CheckCircle2, emphasis: "primary",
      label: () => `Confirm ${drafts} order${drafts === 1 ? "" : "s"}`, onSelect: ctx.onConfirmOrders,
    },
    ctx.onSubHireShort && shortUnits > 0 && {
      key: "sub-hire-short", group: "edit", icon: Truck, emphasis: "primary", label: () => `Sub-hire ${shortUnits} short`, onSelect: ctx.onSubHireShort,
    },
  ];
}

/**
 * The Equipment tab's bulk verbs (spec §7.5: `Sub-hire N short` · Edit… · Move to… · Exclude from
 * ROI · Delete); each absent when the caller has no handler or no row qualifies. `Confirm N orders`
 * is the one verb about selected ORDER rows (the Orders section is selectable); every other verb reads only the lines.
 */
export const buildBulkEquipmentActions: BulkActionBuilder<BulkEquipmentRow, BulkEquipmentCtx> = (rows, ctx) => {
  const drafts = ctx.draftOrders ?? 0;
  const out: Array<BulkAction | false | undefined> = [
    ...primaryVerbs(rows, ctx, drafts),
    ctx.onEdit && { key: "edit", group: "edit", icon: Pencil, label: () => "Edit…", onSelect: ctx.onEdit },
    moveVerb(ctx),
    excludeVerb(rows, ctx),
    ctx.onDelete && { key: "delete", group: "danger", danger: true, icon: Trash2, label: () => "Delete", onSelect: ctx.onDelete },
  ];
  const present = out.filter((a): a is BulkAction => !!a);
  // Only orders are selected: the line verbs have nothing to act on, so they are absent.
  return rows.length === 0 && drafts > 0 ? present.filter((a) => a.key === "confirm-orders") : present;
};
