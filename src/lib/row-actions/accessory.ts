import { MinusCircle, Package, Puzzle, Undo2 } from "lucide-react";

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
  /**
   * `Packs into…` (spec §7.2): the open cases this accessory can be planned into, and the one it is planned into now.
   * `onPlanInto` is the packing tab's one `planInto` (`null` = back to unplanned). Absent = no entry.
   */
  cases?: ReadonlyArray<{ id: string; label: string; sealed?: boolean }>;
  plannedCaseId?: string | null;
  onPlanInto?: (target: { id: string; label: string } | null) => void;
}

type Entry = ActionItem | false | undefined | null;

/** `Packs into…` over the open cases (a sealed case is never offered), plus `Unplanned` when it is planned somewhere. */
function planIntoItem(ctx: AccessoryRowActionCtx): Entry {
  const plan = ctx.onPlanInto;
  const open = (ctx.cases ?? []).filter((c) => !c.sealed && c.id !== ctx.plannedCaseId);
  if (!plan || (open.length === 0 && !ctx.plannedCaseId)) return false;
  const children: ActionItem[] = [
    ...open.map((c): ActionItem => ({ key: `plan-${c.id}`, label: c.label, group: "organise", onSelect: () => plan({ id: c.id, label: c.label }) })),
    ...(ctx.plannedCaseId ? [{ key: "plan-none", label: "Unplanned", group: "organise", onSelect: () => plan(null) } as ActionItem] : []),
  ];
  return { key: "plan-into", label: "Packs into…", group: "organise", icon: Package, onSelect: () => children[0]?.onSelect(), children };
}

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
    planIntoItem(ctx),
    ctx.onEditAccessories && { key: "edit-accessories", label: "Edit accessories…", group: "organise", icon: Puzzle, onSelect: ctx.onEditAccessories },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
};
