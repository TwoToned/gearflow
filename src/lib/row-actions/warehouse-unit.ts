import { AlertTriangle, ArrowLeftRight, ClipboardCheck, History } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/**
 * One serialised unit chip's ⋯ on the warehouse job table (spec §9.4, prototype unit menu): Move to case… ·
 * Run the check only · Where it has been · Report a fault. A handler that is omitted means the caller cannot do
 * it, so the item is ABSENT (never disabled).
 */
export interface WarehouseUnitActionCtx {
  onMoveToCase?: () => void;
  onCheckOnly?: () => void;
  onHistory?: () => void;
  onReportFault?: () => void;
}

export const buildWarehouseUnitActions: RowActionBuilder<{ tag: string }, WarehouseUnitActionCtx> = (_row, ctx): ActionMenuSpec => {
  const items: Array<ActionItem | null> = [
    ctx.onMoveToCase ? { key: "move-to-case", label: "Move to case…", group: "organise", icon: ArrowLeftRight, onSelect: ctx.onMoveToCase } : null,
    ctx.onCheckOnly ? { key: "check-only", label: "Run the check only", group: "reporting", icon: ClipboardCheck, onSelect: ctx.onCheckOnly } : null,
    ctx.onHistory ? { key: "history", label: "Where it has been", group: "reporting", icon: History, onSelect: ctx.onHistory } : null,
    ctx.onReportFault ? { key: "report-fault", label: "Report a fault", group: "reporting", icon: AlertTriangle, onSelect: ctx.onReportFault } : null,
  ];
  return { items: items.filter((i): i is ActionItem => !!i) };
};
