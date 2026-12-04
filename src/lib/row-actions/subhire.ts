import { ArrowRightLeft, CheckCircle2, Copy, ExternalLink, Eye, EyeOff, FileText, Pencil, Trash2, TrendingDown, TrendingUp } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/** A sub-hire row on the job: the order's group head, or one of its lines. */
export interface SubHireActionRow {
  title: string;
  /** The ORDER's status (`DRAFT` offers `Confirm the order`). */
  status?: string | null;
  /** Prints on the quote (a group's `showOnQuote`; absent = true). */
  showOnQuote?: boolean | null;
  /** Prints as sub-hired, naming the supplier (a group's `showOnDocs`). */
  showOnDocs?: boolean | null;
  excludeFromRoi?: boolean | null;
}

export interface SubHireActionCtx {
  onEditPrice?: () => void;
  /** `Open the order`: the order dialog. */
  onEditInOrder?: () => void;
  /** Draft orders only: the existing status write, DRAFT to CONFIRMED. */
  onConfirmOrder?: () => void;
  /** `Take off the quote` / `Show on quote`: the group's `showOnQuote`. */
  onToggleShowOnQuote?: () => void;
  /** `Show as sub-hired` / `Hide the supplier`: the group's `showOnDocs`. */
  onToggleShowOnDocs?: () => void;
  onMoveToCategory?: () => void;
  /** `Duplicate the order`: the existing `duplicateSubHireNative`. */
  onDuplicateOrder?: () => void;
  onToggleRoiExclusion?: () => void;
  /** A LINE only: `Remove from the order` (`removeSubHireItemNative`), the danger verb. */
  onRemoveFromOrder?: () => void;
}

type Entry = ActionItem | false | undefined | null;

function toggleItems(row: SubHireActionRow, ctx: SubHireActionCtx): Entry[] {
  const onQuote = row.showOnQuote !== false;
  return [
    ctx.onToggleShowOnQuote && {
      key: "show-on-quote", label: onQuote ? "Take off the quote" : "Show on quote", group: "documents",
      icon: onQuote ? EyeOff : Eye, onSelect: ctx.onToggleShowOnQuote,
    },
    ctx.onToggleShowOnDocs && {
      key: "show-as-subhired", label: row.showOnDocs ? "Hide the supplier on documents" : "Show as sub-hired", group: "documents",
      icon: FileText, onSelect: ctx.onToggleShowOnDocs,
    },
  ];
}

function orderItems(row: SubHireActionRow, ctx: SubHireActionCtx): Entry[] {
  return [
    ctx.onEditInOrder && { key: "edit-order", label: "Open the order", group: "edit", kbd: "E", icon: ExternalLink, onSelect: ctx.onEditInOrder },
    ctx.onEditPrice && { key: "edit-price", label: "Edit price", group: "edit", icon: Pencil, onSelect: ctx.onEditPrice },
    row.status === "DRAFT" && ctx.onConfirmOrder && { key: "confirm-order", label: "Confirm the order", group: "edit", icon: CheckCircle2, onSelect: ctx.onConfirmOrder },
    ctx.onMoveToCategory && { key: "move-category", label: "Move to…", group: "organise", kbd: "M", icon: ArrowRightLeft, onSelect: ctx.onMoveToCategory },
    ctx.onDuplicateOrder && { key: "duplicate-order", label: "Duplicate the order", group: "organise", icon: Copy, onSelect: ctx.onDuplicateOrder },
  ];
}

function tailItems(row: SubHireActionRow, ctx: SubHireActionCtx): Entry[] {
  return [
    ctx.onToggleRoiExclusion && {
      key: "roi", label: row.excludeFromRoi ? "Include in ROI" : "Exclude from ROI", group: "reporting",
      icon: row.excludeFromRoi ? TrendingUp : TrendingDown, onSelect: ctx.onToggleRoiExclusion,
    },
    ctx.onRemoveFromOrder && {
      key: "remove-from-order", label: "Remove from the order", group: "danger", kbd: "D", danger: true, icon: Trash2, onSelect: ctx.onRemoveFromOrder,
      confirm: {
        title: `Remove ${row.title} from the order?`,
        body: "The line leaves the sub-hire order and this job's quote, and the order's totals are recalculated.",
        confirmLabel: "Remove",
      },
    },
  ];
}

/**
 * Sub-hire ⋯ (spec §7.1): Open the order (E), Confirm the order (a draft), the documents toggles, Move, Duplicate the
 * order, Exclude from ROI, and on a line `Remove from the order` (danger, last). Absent handler = absent item.
 */
export const buildSubHireActions: RowActionBuilder<SubHireActionRow, SubHireActionCtx> = (row, ctx): ActionMenuSpec => ({
  items: [...orderItems(row, ctx), ...toggleItems(row, ctx), ...tailItems(row, ctx)].filter((e): e is ActionItem => !!e),
});
