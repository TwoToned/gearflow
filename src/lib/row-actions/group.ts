import { ArrowRightLeft, BookmarkPlus, Eye, EyeOff, Package, Pencil, Plus, ReceiptText, Trash2, Type, Wrench } from "lucide-react";

import { canRevealPriceInRollup } from "@/lib/category-pricing-display";
import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/** A Project Group row. Absent handler = the caller cannot do it = no menu item. */
export interface GroupActionRow {
  title: string;
  revealPriceInRollup?: boolean | null;
  /** The DERIVED Internal verdict and where it comes from (`group` = its own flag, `category` = inherited). */
  internal?: boolean | null;
  internalSource?: "group" | "category" | null;
}

export interface GroupActionCtx {
  inRollupCategory?: boolean;
  onEditPrice?: () => void;
  onEdit?: () => void;
  onAddEquipment?: () => void;
  onAddKit?: () => void;
  /** Opens the text line dialog aimed at this group (a text member, `addTextLineNative`, exact Undo). */
  onAddText?: () => void;
  onSaveAsTemplate?: () => void;
  onMoveToCategory?: () => void;
  onTogglePriceReveal?: () => void;
  /** `Mark internal` / `Make it billable` (`setInternalNative`, target group). Absent when the caller cannot edit lines. */
  onToggleInternal?: () => void;
  onRemove?: () => void;
}

type Entry = ActionItem | false | undefined | null;

function revealEntry(row: GroupActionRow, ctx: GroupActionCtx): Entry {
  const ok =
    ctx.inRollupCategory && ctx.onTogglePriceReveal && canRevealPriceInRollup({ inProjectGroup: false, isSubHireGroupChild: false });
  return (
    ok && {
      key: "price-reveal", label: row.revealPriceInRollup ? "Hide this price" : "Show this price", group: "documents",
      icon: row.revealPriceInRollup ? EyeOff : Eye, onSelect: ctx.onTogglePriceReveal!,
    }
  );
}

/** Present only when the group's OWN flag is the source (an inherited verdict is switched off on its category). */
function internalEntry(row: GroupActionRow, ctx: GroupActionCtx): Entry {
  if (!ctx.onToggleInternal) return false;
  if (!row.internal) return { key: "internal", label: "Mark internal", group: "documents", icon: Wrench, onSelect: ctx.onToggleInternal };
  return row.internalSource === "group" && { key: "internal", label: "Make it billable", group: "documents", icon: ReceiptText, onSelect: ctx.onToggleInternal };
}

/** Delete removes the group; its members stay as loose lines (delete-group dialog states the price impact). */
export const buildGroupActions: RowActionBuilder<GroupActionRow, GroupActionCtx> = (row, ctx): ActionMenuSpec => {
  const entries: Entry[] = [
    ctx.onEdit && { key: "edit", label: "Edit", group: "edit", kbd: "E", icon: Pencil, onSelect: ctx.onEdit },
    ctx.onEditPrice && { key: "edit-price", label: "Edit price", group: "edit", icon: Pencil, onSelect: ctx.onEditPrice },
    ctx.onAddEquipment && { key: "add-equipment", label: "Add lines to the group", group: "edit", icon: Plus, onSelect: ctx.onAddEquipment },
    ctx.onAddKit && { key: "add-kit", label: "Add kit", group: "edit", icon: Package, onSelect: ctx.onAddKit },
    ctx.onAddText && { key: "add-text", label: "Add a text line…", group: "edit", icon: Type, onSelect: ctx.onAddText },
    ctx.onSaveAsTemplate && { key: "save-template", label: "Save as template", group: "organise", icon: BookmarkPlus, onSelect: ctx.onSaveAsTemplate },
    ctx.onMoveToCategory && { key: "move-category", label: "Move to…", group: "organise", kbd: "M", icon: ArrowRightLeft, onSelect: ctx.onMoveToCategory },
    revealEntry(row, ctx),
    internalEntry(row, ctx),
    ctx.onRemove && {
      // The group goes and its lines stay as loose lines (that is what the existing write does), so the word says it.
      // The surface's DeleteGroupDialog already states the item count and price impact.
      key: "delete", label: "Ungroup (keep the lines)", group: "danger", kbd: "D", danger: true, icon: Trash2, onSelect: ctx.onRemove,
    },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
};
