import { Archive, ArrowDown, ArrowUp, CalendarClock, Download, ExternalLink, MapPin, PackageCheck, Pencil, Printer, RotateCcw, Star, Trash2, Wrench } from "lucide-react";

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
  /** Bulk stock reported missing on a job return (off the total until found). */
  missing?: number;
  /** Bulk stock returned damaged on a job (off the total until repaired). */
  damaged?: number;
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
  /** Bulk stock only, while some is missing: `Mark found…` (its own count dialog, exact Undo). */
  onMarkFound?: () => void;
  /** Bulk stock only, while some is damaged: `Mark repaired…` (its own count dialog, exact Undo). */
  onMarkRepaired?: () => void;
}

/** `Open · Edit · Job · Move to… · Schedule service… · Print label · Force return… · Retire…`. */
type AssetVerb = keyof ModelAssetMenuCtx;
type MenuItem = Omit<ActionItem, "onSelect">;

/** The menu in order. A verb shows when the caller has its handler AND `applies` says this row can take it. */
const ASSET_ITEMS: [AssetVerb, MenuItem, ((r: ModelAssetMenuRow) => boolean)?][] = [
  ["onOpen", { key: "open", label: "Open", group: "edit", icon: ExternalLink }],
  ["onEdit", { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E" }],
  ["onOpenJob", { key: "job", label: "Job", group: "edit", icon: ExternalLink }, (r) => r.hasJob],
  ["onMove", { key: "move", label: "Move to…", group: "organise", icon: MapPin }, (r) => r.kind === "serialized"],
  ["onScheduleService", { key: "schedule", label: "Schedule service…", group: "organise", icon: CalendarClock }, (r) => r.kind === "serialized"],
  ["onPrintLabel", { key: "print", label: "Print label", group: "documents", icon: Printer }],
  ["onForceReturn", { key: "force", label: "Force return…", group: "organise", icon: RotateCcw }, (r) => r.kind === "serialized" && r.status === "CHECKED_OUT"],
  ["onMarkFound", { key: "found", label: "Mark found…", group: "organise", icon: PackageCheck }, (r) => r.kind === "bulk" && (r.missing ?? 0) > 0],
  ["onMarkRepaired", { key: "repaired", label: "Mark repaired…", group: "organise", icon: Wrench }, (r) => r.kind === "bulk" && (r.damaged ?? 0) > 0],
  ["onReinstate", { key: "reinstate", label: "Reinstate…", group: "organise", icon: RotateCcw }, (r) => r.status === "RETIRED"],
  // A unit that is out comes back first (the server refuses ASSET_CHECKED_OUT), so Retire is absent while it is out.
  ["onRetire", { key: "retire", label: "Retire…", group: "danger", icon: Archive, danger: true }, (r) => r.status !== "RETIRED" && r.status !== "CHECKED_OUT"],
];

const retireConfirm = (tag: string) => ({
  title: `Retire ${tag}?`,
  body: "The asset leaves the active registry and its test-and-tag schedule is retired. Jobs that held it will show short by one. History is kept, and you can reinstate it.",
  confirmLabel: "Retire",
});

export function buildModelAssetActions(row: ModelAssetMenuRow, ctx: ModelAssetMenuCtx): ActionMenuSpec {
  return {
    items: ASSET_ITEMS.flatMap(([verb, item, applies]) => {
      const onSelect = ctx[verb];
      if (!onSelect || (applies && !applies(row))) return [];
      return [{ ...item, onSelect, ...(verb === "onRetire" ? { confirm: retireConfirm(row.tag) } : {}) }];
    }),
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

type FileVerb = "onOpen" | "onDownload" | "onSetPrimary" | "onMoveEarlier" | "onMoveLater" | "onRemove";
const photoOnly = (test: (c: ModelFileMenuCtx) => boolean) => (c: ModelFileMenuCtx) => c.kind === "photo" && test(c);

const FILE_ITEMS: [FileVerb, MenuItem, ((c: ModelFileMenuCtx) => boolean)?][] = [
  ["onOpen", { key: "open", label: "Open", group: "edit", icon: ExternalLink }],
  ["onDownload", { key: "download", label: "Download", group: "edit", icon: Download }],
  ["onSetPrimary", { key: "primary", label: "Set as primary", group: "organise", icon: Star }, photoOnly((c) => !c.primary)],
  ["onMoveEarlier", { key: "earlier", label: "Move earlier", group: "organise", icon: ArrowUp }, photoOnly((c) => !c.isFirst)],
  ["onMoveLater", { key: "later", label: "Move later", group: "organise", icon: ArrowDown }, photoOnly((c) => !c.isLast)],
  ["onRemove", { key: "remove", label: "Remove…", group: "danger", icon: Trash2, danger: true }],
];

export function buildModelFileActions(ctx: ModelFileMenuCtx): ActionMenuSpec {
  return {
    items: FILE_ITEMS.flatMap(([verb, item, applies]) => {
      const onSelect = ctx[verb];
      if (!onSelect || (applies && !applies(ctx))) return [];
      const confirm = verb === "onRemove" ? { title: `Remove “${ctx.name}”?`, body: "The file is deleted from this model and from storage. This cannot be undone.", confirmLabel: "Remove" } : undefined;
      return [{ ...item, onSelect, ...(confirm ? { confirm } : {}) }];
    }),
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

/** Whose checklist a check row sits on: a model's, or a kit's (the kit Checks tab shares the model's list). */
export type CheckOwner = "model" | "kit";

/** A check row: `Move up · Move down · Remove…` (Remove leaves past responses untouched). */
export function buildModelCheckActions(ctx: { label: string; isFirst: boolean; isLast: boolean; owner?: CheckOwner; onMoveUp?: () => void; onMoveDown?: () => void; onRemove?: () => void }): ActionMenuSpec {
  const owner = ctx.owner ?? "model";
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
        confirm: { title: `Remove “${ctx.label}” from this ${owner}?`, body: `It leaves this ${owner}'s checklist. Past check responses on previous jobs are preserved.`, confirmLabel: "Remove check" },
      },
    ]),
  };
}

export function buildModelCheckBulkActions(onRemove?: () => void, owner: CheckOwner = "model"): BulkAction[] {
  if (!onRemove) return [];
  return [
    {
      key: "remove",
      label: (n) => `Remove ${n}`,
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: onRemove,
      confirm: { title: "Remove the selected checks?", body: `They leave this ${owner}'s checklist. Past check responses are preserved.`, confirmLabel: "Remove checks" },
    },
  ];
}
