import { Briefcase, ClipboardCheck, ExternalLink, MapPin, MoveRight, Pencil, Plus, Printer, ScanLine, Star, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * The location record's menus (UX fidelity, §9n): the page ⋯, a Contents row, a Bins row, a Jobs row and
 * the bulk bars. Every verb is a handler the caller may or may not have: omitted = ABSENT, never
 * disabled. Every verb is an existing write (move, label print stamp, update, delete).
 */
type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

export interface LocationPageCtx {
  title: string;
  isBin: boolean;
  isDefault: boolean;
  onEdit?: () => void;
  /** Scan a tag to put it away here (`/`): the one scan pipeline, a serialised unit moved in with its exact Undo. */
  onPutAway?: () => void;
  /** Place only: a new bin inside it (the Location sheet given this parent). */
  onAddBin?: () => void;
  /** A simple count of what is on the shelf (client state; resolved lines use the existing Move and Report issue writes). */
  onStartCount?: () => void;
  onMoveContents?: () => void;
  /** Bin: its own label. Place: the labels of its bins. */
  onPrintLabels?: () => void;
  onSetDefault?: () => void;
  onDelete?: () => void;
}

/** `Edit… · Scan to put away… · Print bin labels… · Move contents… · Add bin… · Start a count… · Set as default location · ─ · Delete location…` (the prototype's order). */
export function buildLocationPageActions(ctx: LocationPageCtx): ActionMenuSpec {
  const noun = ctx.isBin ? "bin" : "location";
  return {
    items: compact([
      ctx.onEdit && { key: "edit", label: "Edit…", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      ctx.onPutAway && { key: "putaway", label: "Scan to put away…", group: "organise", icon: ScanLine, kbd: "/", onSelect: ctx.onPutAway },
      ctx.onPrintLabels && { key: "print", label: ctx.isBin ? "Print label…" : "Print bin labels…", group: "organise", icon: Printer, onSelect: ctx.onPrintLabels },
      ctx.onMoveContents && { key: "move", label: "Move contents…", group: "organise", icon: MoveRight, onSelect: ctx.onMoveContents },
      ctx.onAddBin && !ctx.isBin && { key: "addbin", label: "Add bin…", group: "organise", icon: Plus, onSelect: ctx.onAddBin },
      ctx.onStartCount && { key: "count", label: "Start a count…", group: "organise", icon: ClipboardCheck, onSelect: ctx.onStartCount },
      ctx.onSetDefault && !ctx.isDefault && !ctx.isBin && { key: "default", label: "Set as default location", group: "organise", icon: Star, onSelect: ctx.onSetDefault },
      ctx.onDelete && {
        key: "delete",
        label: `Delete ${noun}…`,
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onDelete,
        confirm: {
          title: `Delete ${ctx.title}?`,
          body: `A ${noun} with bins or anything stored in it can't be deleted: move the contents out first. Its photos are removed.`,
          confirmLabel: "Delete",
        },
      },
    ]),
  };
}

export interface ContentsRowCtx {
  kind: "asset" | "bulk" | "kit";
  onOpen: () => void;
  /** Serialised units only: the existing audited per-unit move. */
  onMove?: () => void;
  onPrintLabel?: () => void;
}

/** `Open · Move to… · Print label`. */
export function buildContentsActions(ctx: ContentsRowCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onMove && ctx.kind === "asset" && { key: "move", label: "Move to…", group: "organise", icon: MapPin, onSelect: ctx.onMove },
      ctx.onPrintLabel && ctx.kind !== "kit" && { key: "print", label: "Print label", group: "documents", icon: Printer, onSelect: ctx.onPrintLabel },
    ]),
  };
}

export function buildContentsBulkActions(ctx: { onMove?: () => void; onPrintLabels?: () => void }): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onMove && { key: "move", label: (n) => `Move ${n} to…`, group: "organise", icon: MapPin, onSelect: ctx.onMove },
    ctx.onPrintLabels && { key: "labels", label: (n) => `Print ${n} labels`, group: "documents", icon: Printer, onSelect: ctx.onPrintLabels },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

export interface BinRowCtx {
  title: string;
  onOpen: () => void;
  onMoveContents?: () => void;
  onPrintLabel?: () => void;
  onDelete?: () => void;
}

/** `Open · Move contents… · Print label · ─ · Delete bin…`. */
export function buildBinActions(ctx: BinRowCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onMoveContents && { key: "move", label: "Move contents…", group: "organise", icon: MoveRight, onSelect: ctx.onMoveContents },
      ctx.onPrintLabel && { key: "print", label: "Print label", group: "documents", icon: Printer, onSelect: ctx.onPrintLabel },
      ctx.onDelete && {
        key: "delete",
        label: "Delete bin…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onDelete,
        confirm: { title: `Delete ${ctx.title}?`, body: "A bin with anything stored in it can't be deleted: move the contents out first.", confirmLabel: "Delete" },
      },
    ]),
  };
}

export function buildBinBulkActions(ctx: { onPrintLabels?: () => void; onMoveContents?: () => void }): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onPrintLabels && { key: "labels", label: (n) => `Print ${n} labels`, group: "documents", icon: Printer, onSelect: ctx.onPrintLabels },
    ctx.onMoveContents && { key: "move", label: (n) => `Move contents of ${n}…`, group: "organise", icon: MoveRight, onSelect: ctx.onMoveContents },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

/** A Jobs row: `Open job · Warehouse page`. */
export function buildLocationJobActions(ctx: { onOpen: () => void; onWarehouse?: () => void }): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open job", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onWarehouse && { key: "warehouse", label: "Warehouse page", group: "edit", icon: Briefcase, onSelect: ctx.onWarehouse },
    ]),
  };
}
