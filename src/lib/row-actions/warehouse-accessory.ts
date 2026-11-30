import { AlertTriangle, ArrowLeftRight, CircleCheck, PackageCheck, Undo2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/**
 * An accessory row's ⋯ on the warehouse job table (spec §9.5, prototype `accmenu`). The items follow the
 * accessory's own state; a handler that is omitted means no write backs it for this caller, so the item is
 * ABSENT. Not built (no per-job skip write exists yet): `Skip for this job…`, `Pack anyway`.
 */
export interface WarehouseAccessoryRow {
  title: string;
  /** Where the accessory is in the flow: still to pick, packed (Prepped), or past that. */
  state: "pick" | "prepped" | "out" | "returned" | "deprepped";
  verified?: boolean;
}

export interface WarehouseAccessoryActionCtx {
  /** The parent is packed, so the accessory can ride with it. */
  onPackWithParent?: () => void;
  /** `Pack into LX-04` (the active case); the label names it. */
  onPackIntoActive?: () => void;
  activeCaseLabel?: string;
  onMoveToCase?: () => void;
  /** Unpack · back to pick. */
  onUnpack?: () => void;
  /** Mark verified / Unverify (Prepped and Out gate a move forward). */
  onToggleVerify?: () => void;
  onReportFault?: () => void;
}

type Entry = ActionItem | null;
const item = (key: string, label: string, icon: ActionItem["icon"], onSelect: (() => void) | undefined, group: ActionItem["group"] = "organise"): Entry =>
  onSelect ? { key, label, group, icon, onSelect } : null;

function pickItems(ctx: WarehouseAccessoryActionCtx): Entry[] {
  return [
    item("pack-with-parent", "Pack with the parent", PackageCheck, ctx.onPackWithParent),
    item("pack-into-active", ctx.activeCaseLabel ? `Pack into ${ctx.activeCaseLabel}` : "Pack into the active case", PackageCheck, ctx.onPackIntoActive),
  ];
}

function packedItems(row: WarehouseAccessoryRow, ctx: WarehouseAccessoryActionCtx): Entry[] {
  return [
    item("move-to-case", "Move to case…", ArrowLeftRight, ctx.onMoveToCase),
    item("unpack", "Unpack · back to pick", Undo2, ctx.onUnpack),
    item("verify", row.verified ? "Unverify" : "Mark verified", CircleCheck, ctx.onToggleVerify),
  ];
}

export const buildWarehouseAccessoryActions: RowActionBuilder<WarehouseAccessoryRow, WarehouseAccessoryActionCtx> = (row, ctx): ActionMenuSpec => {
  const byState: Entry[] = row.state === "pick" ? pickItems(ctx)
    : row.state === "prepped" ? packedItems(row, ctx)
    : row.state === "out" ? [item("verify", row.verified ? "Unverify" : "Mark verified", CircleCheck, ctx.onToggleVerify)]
    : [];
  return { items: [...byState, item("report-fault", "Report a fault", AlertTriangle, ctx.onReportFault, "reporting")].filter((i): i is ActionItem => !!i) };
};
