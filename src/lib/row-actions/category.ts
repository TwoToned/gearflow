import { ArrowDown, ArrowUp, Eye, EyeOff, Package, Pencil, Plus, ReceiptText, Sparkles, Trash2, Type, Wrench } from "lucide-react";

import type { CategoryPricingDisplay } from "@/lib/category-pricing-display";
import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

export interface CategoryActionRow {
  name: string;
  pricingDisplay?: CategoryPricingDisplay;
  /** The category's own subtitle (null / absent = none): the menu says `Add a subtitle…` or `Edit subtitle…`. */
  subtitle?: string | null;
  /** The category's OWN Internal flag (a category has no inherited source). */
  internal?: boolean | null;
}

export interface CategoryActionCtx {
  onAddEquipment?: () => void;
  onAddKit?: () => void;
  onAddCustom?: () => void;
  /** Opens the text line dialog aimed at this category (`addTextLineNative`, exact Undo). */
  onAddText?: () => void;
  onRename?: () => void;
  /** Opens the subtitle dialog (`setCategorySubtitleNative`, exact Undo). */
  onEditSubtitle?: () => void;
  /** Absent at the edge (the first category has no Move up). */
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onSetPricingDisplay?: (next: CategoryPricingDisplay) => void;
  /** `Mark internal` / `Make it billable` (`setInternalNative`, target category). Absent when the caller cannot edit lines. */
  onToggleInternal?: () => void;
  /** Opens `DeleteCategoryDialog`, which says what happens downstream (no inline confirm). */
  onRemove?: () => void;
}

type Entry = ActionItem | false | undefined | null;

/** `Add a subtitle…` or, once there is one, `Edit subtitle…`. */
function subtitleEntry(row: CategoryActionRow, ctx: CategoryActionCtx): Entry {
  if (!ctx.onEditSubtitle) return false;
  return { key: "subtitle", label: row.subtitle ? "Edit subtitle…" : "Add a subtitle…", group: "edit", icon: Pencil, onSelect: ctx.onEditSubtitle };
}

function pricingEntry(row: CategoryActionRow, ctx: CategoryActionCtx): Entry {
  if (!ctx.onSetPricingDisplay) return false;
  const rolled = row.pricingDisplay === "ROLLUP";
  const next: CategoryPricingDisplay = rolled ? "ITEMISED" : "ROLLUP";
  return {
    key: "pricing-display", label: rolled ? "Show individual prices" : "Show combined price", group: "documents",
    icon: rolled ? Eye : EyeOff, onSelect: () => ctx.onSetPricingDisplay!(next),
  };
}

function internalEntry(row: CategoryActionRow, ctx: CategoryActionCtx): Entry {
  if (!ctx.onToggleInternal) return false;
  return row.internal
    ? { key: "internal", label: "Make it billable", group: "documents", icon: ReceiptText, onSelect: ctx.onToggleInternal }
    : { key: "internal", label: "Mark internal", group: "documents", icon: Wrench, onSelect: ctx.onToggleInternal };
}

export const buildCategoryActions: RowActionBuilder<CategoryActionRow, CategoryActionCtx> = (row, ctx): ActionMenuSpec => {
  const entries: Entry[] = [
    ctx.onAddEquipment && { key: "add-equipment", label: "Add equipment", group: "edit", icon: Plus, onSelect: ctx.onAddEquipment },
    ctx.onAddKit && { key: "add-kit", label: "Add kit", group: "edit", icon: Package, onSelect: ctx.onAddKit },
    ctx.onAddCustom && { key: "add-custom", label: "Add custom item", group: "edit", icon: Sparkles, onSelect: ctx.onAddCustom },
    ctx.onAddText && { key: "add-text", label: "Add a text line…", group: "edit", icon: Type, onSelect: ctx.onAddText },
    ctx.onRename && { key: "rename", label: "Rename", group: "edit", icon: Pencil, onSelect: ctx.onRename },
    subtitleEntry(row, ctx),
    ctx.onMoveUp && { key: "move-up", label: "Move up", group: "organise", icon: ArrowUp, onSelect: ctx.onMoveUp },
    ctx.onMoveDown && { key: "move-down", label: "Move down", group: "organise", icon: ArrowDown, onSelect: ctx.onMoveDown },
    pricingEntry(row, ctx),
    internalEntry(row, ctx),
    ctx.onRemove && { key: "delete", label: "Delete category", group: "danger", kbd: "D", danger: true, icon: Trash2, onSelect: ctx.onRemove },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
};
