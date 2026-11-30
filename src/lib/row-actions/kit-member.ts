import { Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";
import { saleLineHasPrepProgress as lineHasPrepProgress } from "../../../convex/lib/saleSource";

/** The facts about a kit member the menu and the inline quantity depend on (all already on the row). */
export interface KitMemberRow {
  title: string;
  status?: string | null;
  prepStatus?: string | null;
  checkedOutQuantity?: number | null;
  bulkAssetId?: string | null;
  units?: ReadonlyArray<{ status?: string | null; containerId?: string | null }>;
}

/** True while the member is still the plan's to change: not picked, prepped, packed, out or back (the server refuses it otherwise). */
function kitMemberEditable(row: KitMemberRow): boolean {
  return !lineHasPrepProgress(row, row.units ?? []);
}

/** A bulk member has a quantity to change; a serialised one is one unit (take it off instead). */
export const kitMemberHasQuantity = (row: KitMemberRow): boolean => !!row.bulkAssetId && kitMemberEditable(row);

export interface KitMemberActionCtx {
  /** Take the member off the kit on THIS job (`removeKitMemberNative`, exact Undo). Absent = the caller cannot edit lines. */
  onRemove?: () => void;
}

/**
 * A kit member's ⋯ (per job only: the catalogue kit is never touched, `Sync members` restores its shape). Quantity is
 * the row's own inline cell. The action is absent, never disabled, once the member has started in the warehouse.
 */
export const buildKitMemberActions: RowActionBuilder<KitMemberRow, KitMemberActionCtx> = (row, ctx): ActionMenuSpec => ({
  items: ([
    ctx.onRemove &&
      kitMemberEditable(row) && {
        key: "remove-from-kit",
        label: "Remove from this kit on this job",
        group: "danger",
        danger: true,
        icon: Trash2,
        onSelect: ctx.onRemove,
        confirm: {
          title: `Take ${row.title} off this kit?`,
          body: "Only on this job: the catalogue kit is untouched, and Sync members puts it back. You can Undo straight after.",
          confirmLabel: "Remove from the kit",
        },
      },
  ] as Array<ActionItem | false | undefined>).filter((e): e is ActionItem => !!e),
});
