import { Lock, LockOpen, PackageOpen, Printer, Target, Trash2, Truck } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/**
 * A Prepped case head's ⋯ (spec §9.2, prototype `casemenu`): Deploy this case · Seal / Unseal · Make active ·
 * Print label · Unpack everything · Remove case (red, last, confirmed). Every verb rides an EXISTING write
 * (`deploy.handleDeployContainer`, the packing tab's seal / unseal / printLabel / remove, `clearContainer`);
 * a handler that is omitted means it does not apply, so the item is ABSENT, never disabled.
 */
export interface WarehouseCaseRow {
  label: string;
  sealed: boolean;
  /** The packer's active case right now. */
  active: boolean;
}

export interface WarehouseCaseActionCtx {
  onDeploy?: () => void;
  onSeal?: () => void;
  onUnseal?: () => void;
  /** A sealed case cannot be the active one (its plan is locked). */
  onMakeActive?: () => void;
  onPrintLabel?: () => void;
  /** Everything in it goes back to loose; nothing is de-prepped. */
  onUnpack?: () => void;
  /** The server refuses a case that still holds packed gear (`NOT_EMPTY`) and says so. */
  onRemove?: () => void;
}

export const buildWarehouseCaseActions: RowActionBuilder<WarehouseCaseRow, WarehouseCaseActionCtx> = (row, ctx): ActionMenuSpec => {
  const items: Array<ActionItem | null> = [
    ctx.onDeploy ? { key: "deploy-case", label: "Deploy this case", group: "organise", icon: Truck, onSelect: ctx.onDeploy } : null,
    row.sealed
      ? ctx.onUnseal ? { key: "unseal", label: "Unseal", group: "organise", icon: LockOpen, onSelect: ctx.onUnseal } : null
      : ctx.onSeal ? { key: "seal", label: "Seal", group: "organise", icon: Lock, onSelect: ctx.onSeal } : null,
    !row.active && !row.sealed && ctx.onMakeActive ? { key: "make-active", label: "Make active", group: "organise", icon: Target, onSelect: ctx.onMakeActive } : null,
    ctx.onPrintLabel ? { key: "print-label", label: "Print label", group: "documents", icon: Printer, onSelect: ctx.onPrintLabel } : null,
    ctx.onUnpack
      ? {
          key: "unpack-case", label: "Unpack everything", group: "danger", icon: PackageOpen, danger: true, onSelect: ctx.onUnpack,
          confirm: { title: `Unpack ${row.label}?`, body: "Everything in it goes back to loose; nothing is de-prepped.", confirmLabel: "Unpack" },
        }
      : null,
    ctx.onRemove
      ? {
          key: "remove-case", label: "Remove case", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onRemove,
          confirm: { title: `Remove ${row.label}?`, body: "Only an empty case can be removed; one with gear packed in it is refused.", confirmLabel: "Remove case" },
        }
      : null,
  ];
  return { items: items.filter((i): i is ActionItem => !!i) };
};
