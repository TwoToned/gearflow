import { MinusCircle, Puzzle, Undo2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/** An accessory row on the Equipment table (spec §7.2): the facts its menu depends on. */
export interface AccessoryRowActionRow {
  title: string;
  tier: "DEFAULT" | "OPTIONAL";
  /** A serial accessory is not plan-driven: it can only be changed in the editor. */
  planDriven: boolean;
  /** A catalog DEFAULT needs a typed reason to come off. */
  needsReason: boolean;
}

export interface AccessoryRowActionCtx {
  /** Takes the accessory off the parent's plan (a DEFAULT asks for its reason first). Absent = the caller cannot edit the plan. */
  onTakeOff?: () => void;
  /** Puts a removed accessory back (the `Removed` row only). */
  onPutBack?: () => void;
  /** The ONE accessories editor for the parent line. */
  onEditAccessories?: () => void;
}

type Entry = ActionItem | false | undefined | null;

/**
 * An accessory row's ⋯ (spec §7.2): `Remove…` (a DEFAULT, with a reason) / `Take off` (an added OPTIONAL), `Put it
 * back` on a removed row, and `Edit accessories…`. Every item goes through the parent's one accessory plan write.
 */
export const buildAccessoryRowActions: RowActionBuilder<AccessoryRowActionRow, AccessoryRowActionCtx> = (row, ctx): ActionMenuSpec => {
  const entries: Entry[] = [
    ctx.onTakeOff && row.planDriven && {
      key: "take-off",
      label: row.needsReason ? "Remove with a reason…" : "Take off",
      group: "edit",
      icon: MinusCircle,
      onSelect: ctx.onTakeOff,
    },
    ctx.onPutBack && { key: "put-back", label: "Put it back", group: "edit", icon: Undo2, onSelect: ctx.onPutBack },
    ctx.onEditAccessories && { key: "edit-accessories", label: "Edit accessories…", group: "organise", icon: Puzzle, onSelect: ctx.onEditAccessories },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
};
