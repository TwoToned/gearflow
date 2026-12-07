import { ArrowRightLeft, Pencil, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";

/**
 * A text line's ⋯ (FEATUREDOCS/10 "Text lines"): words, not gear, so it has only the verbs words have. Edit text,
 * Move to category, Move to group, Delete. Never a comment, marker, ROI, optional, price or accessory verb (a text line
 * carries none of those things, convex/lib/textLine.ts). An absent handler = the caller cannot do it = no item.
 */
interface TextLineActionRow {
  /** The words, for the confirm's title. */
  text: string;
}

interface TextLineActionCtx {
  onEditText?: () => void;
  onMoveToCategory?: () => void;
  onMoveToGroup?: () => void;
  /** `removeTextLineNative`; the toast after it carries the exact Undo. */
  onRemove?: () => void;
}

type Entry = ActionItem | false | undefined | null;

/** `Stage left` → itself; a long line is cut to 40 characters for the confirm's title. */
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

export const buildTextLineActions: RowActionBuilder<TextLineActionRow, TextLineActionCtx> = (row, ctx): ActionMenuSpec => {
  const entries: Entry[] = [
    ctx.onEditText && { key: "edit-text", label: "Edit text…", group: "edit", kbd: "E", icon: Pencil, onSelect: ctx.onEditText },
    ctx.onMoveToCategory && {
      key: "move-category", label: "Move to category…", group: "organise", kbd: "M", icon: ArrowRightLeft, onSelect: ctx.onMoveToCategory,
    },
    ctx.onMoveToGroup && { key: "move-group", label: "Move to group…", group: "organise", icon: ArrowRightLeft, onSelect: ctx.onMoveToGroup },
    ctx.onRemove && {
      key: "delete", label: "Delete", group: "danger", kbd: "D", danger: true, icon: Trash2, onSelect: ctx.onRemove,
      confirm: {
        title: `Delete "${short(row.text)}"?`,
        body: "The text line comes off the job and off its quote and invoice. Quotes already sent keep their copy. You can undo it right after.",
        confirmLabel: "Delete text line",
      },
    },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
};
