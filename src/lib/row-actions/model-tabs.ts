import { Archive, ArrowDown, ArrowUp, CalendarClock, Download, ExternalLink, MapPin, Pencil, Printer, RotateCcw, Star, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * The model page's list tabs (UX fidelity, §9e): Assets, Checks, Documents, Photos. Every verb
 * is a handler the caller may or may not have: omitted = ABSENT, never disabled. No per-row icon
 * buttons, no one-click Delete: Delete lives only inside the asset page's Retire dialog, for a bare unit.
 */
type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

export interface ModelAssetMenuRow {
  kind: "serialized" | "bulk";
  tag: string;
  status?: string | null;
  /** The unit is out on a job. */
  hasJob: boolean;
}

export interface ModelAssetMenuCtx {
  onOpen: () => void;
  onEdit?: () => void;
  onOpenJob?: () => void;
  onMove?: () => void;
  onScheduleService?: () => void;
  onPrintLabel?: () => void;
  onForceReturn?: () => void;
  /** Retire with its exact Undo (`useRetireAssets`). */
  onRetire?: () => void;
  onReinstate?: () => void;
}

/** `Open · Edit · Job · Move to… · Schedule service… · Print label · Force return… · Retire…`. */
export function buildModelAssetActions(row: ModelAssetMenuRow, ctx: ModelAssetMenuCtx): ActionMenuSpec {
  const status = row.status ?? "";
  const serial = row.kind === "serialized";
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      row.hasJob && ctx.onOpenJob && { key: "job", label: "Job", group: "edit", icon: ExternalLink, onSelect: ctx.onOpenJob },
      serial && ctx.onMove && { key: "move", label: "Move to…", group: "organise", icon: MapPin, onSelect: ctx.onMove },
      serial && ctx.onScheduleService && { key: "schedule", label: "Schedule service…", group: "organise", icon: CalendarClock, onSelect: ctx.onScheduleService },
      ctx.onPrintLabel && { key: "print", label: "Print label", group: "documents", icon: Printer, onSelect: ctx.onPrintLabel },
      serial && status === "CHECKED_OUT" && ctx.onForceReturn && { key: "force", label: "Force return…", group: "organise", icon: RotateCcw, onSelect: ctx.onForceReturn },
      status === "RETIRED" && ctx.onReinstate && { key: "reinstate", label: "Reinstate…", group: "organise", icon: RotateCcw, onSelect: ctx.onReinstate },
      // A unit that is out comes back first (the server refuses ASSET_CHECKED_OUT), so Retire is absent while it is out.
      status !== "RETIRED" && status !== "CHECKED_OUT" && ctx.onRetire && {
        key: "retire",
        label: "Retire…",
        group: "danger",
        icon: Archive,
        danger: true,
        onSelect: ctx.onRetire,
        confirm: {
          title: `Retire ${row.tag}?`,
          body: "The asset leaves the active registry and its test-and-tag schedule is retired. Jobs that held it will show short by one. History is kept, and you can reinstate it.",
          confirmLabel: "Retire",
        },
      },
    ]),
  };
}

export interface ModelAssetBulkCtx {
  onEdit?: () => void;
  onMove?: () => void;
  onScheduleService?: () => void;
  onPrintLabels?: () => void;
  /** Present only when any selected unit is out. */
  forceReturnCount?: number;
  onForceReturn?: () => void;
  onRetire?: () => void;
}

/** `Edit n… · Move n… · Schedule service n · Print labels n · Force return n · Retire n`. */
export function buildModelAssetBulkActions(ctx: ModelAssetBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onEdit && { key: "edit", label: (n) => `Edit ${n}…`, group: "edit", icon: Pencil, onSelect: ctx.onEdit },
    ctx.onMove && { key: "move", label: (n) => `Move ${n}…`, group: "organise", icon: MapPin, onSelect: ctx.onMove },
    ctx.onScheduleService && { key: "schedule", label: (n) => `Schedule service ${n}`, group: "organise", icon: CalendarClock, onSelect: ctx.onScheduleService },
    ctx.onPrintLabels && { key: "labels", label: (n) => `Print labels ${n}`, group: "documents", icon: Printer, onSelect: ctx.onPrintLabels },
    ctx.onForceReturn && !!ctx.forceReturnCount && { key: "force", label: () => `Force return ${ctx.forceReturnCount}`, group: "organise", icon: RotateCcw, onSelect: ctx.onForceReturn },
    ctx.onRetire && {
      key: "retire",
      label: (n) => `Retire ${n}`,
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onRetire,
      confirm: {
        title: "Retire the selected assets?",
        body: "Each asset leaves the active registry and its test-and-tag schedule is retired. Units that are out, or already retired, are skipped. One Undo reverses the batch.",
        confirmLabel: "Retire",
      },
    },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

/** Documents and photos. Remove DELETES the stored file: confirmed, no Undo (an Undo never restores bytes). */
export interface ModelFileMenuCtx {
  kind: "document" | "photo";
  name: string;
  primary?: boolean;
  isFirst?: boolean;
  isLast?: boolean;
  onOpen: () => void;
  onDownload?: () => void;
  onSetPrimary?: () => void;
  onMoveEarlier?: () => void;
  onMoveLater?: () => void;
  onRemove?: () => void;
}

export function buildModelFileActions(ctx: ModelFileMenuCtx): ActionMenuSpec {
  const photo = ctx.kind === "photo";
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onDownload && { key: "download", label: "Download", group: "edit", icon: Download, onSelect: ctx.onDownload },
      photo && !ctx.primary && ctx.onSetPrimary && { key: "primary", label: "Set as primary", group: "organise", icon: Star, onSelect: ctx.onSetPrimary },
      photo && !ctx.isFirst && ctx.onMoveEarlier && { key: "earlier", label: "Move earlier", group: "organise", icon: ArrowUp, onSelect: ctx.onMoveEarlier },
      photo && !ctx.isLast && ctx.onMoveLater && { key: "later", label: "Move later", group: "organise", icon: ArrowDown, onSelect: ctx.onMoveLater },
      ctx.onRemove && {
        key: "remove",
        label: "Remove…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onRemove,
        confirm: { title: `Remove “${ctx.name}”?`, body: "The file is deleted from this model and from storage. This cannot be undone.", confirmLabel: "Remove" },
      },
    ]),
  };
}

export function buildModelFileBulkActions(noun: string, onRemove?: () => void): BulkAction[] {
  if (!onRemove) return [];
  return [
    {
      key: "remove",
      label: (n) => `Remove ${n}`,
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: onRemove,
      confirm: { title: `Remove these ${noun}?`, body: "The files are deleted from this model and from storage. This cannot be undone.", confirmLabel: "Remove" },
    },
  ];
}

/** A check row: `Move up · Move down · Remove…` (Remove leaves past responses untouched). */
export function buildModelCheckActions(ctx: { label: string; isFirst: boolean; isLast: boolean; onMoveUp?: () => void; onMoveDown?: () => void; onRemove?: () => void }): ActionMenuSpec {
  return {
    items: compact([
      !ctx.isFirst && ctx.onMoveUp && { key: "up", label: "Move up", group: "organise", icon: ArrowUp, onSelect: ctx.onMoveUp },
      !ctx.isLast && ctx.onMoveDown && { key: "down", label: "Move down", group: "organise", icon: ArrowDown, onSelect: ctx.onMoveDown },
      ctx.onRemove && {
        key: "remove",
        label: "Remove…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onRemove,
        confirm: { title: `Remove “${ctx.label}” from this model?`, body: "It leaves this model's checklist. Past check responses on previous jobs are preserved.", confirmLabel: "Remove check" },
      },
    ]),
  };
}

export function buildModelCheckBulkActions(onRemove?: () => void): BulkAction[] {
  if (!onRemove) return [];
  return [
    {
      key: "remove",
      label: (n) => `Remove ${n}`,
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: onRemove,
      confirm: { title: "Remove the selected checks?", body: "They leave this model's checklist. Past check responses are preserved.", confirmLabel: "Remove checks" },
    },
  ];
}
