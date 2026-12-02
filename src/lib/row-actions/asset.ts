import { Archive, CalendarClock, Copy, ExternalLink, MapPin, Pencil, Printer, RotateCcw, ScanLine, Tag, Wrench } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/** The facts about an asset the menu depends on. */
export interface AssetActionRow {
  title: string;
  /** Registry id (the Open and Edit links). */
  id: string;
  kind: "serialized" | "bulk";
  status?: string | null;
}

/**
 * Handlers: an omitted handler means the caller cannot do it, so the item is
 * ABSENT, never disabled. Every verb here has an existing write or route behind it.
 */
export interface AssetActionCtx {
  onOpen: () => void;
  onEdit?: () => void;
  /** `Job #2341`: the job a unit that is out is on. */
  job?: { number: string; onOpen: () => void };
  onMove?: () => void;
  onScheduleService?: () => void;
  onPrintLabel?: () => void;
  /** `Duplicate…`: a new asset like this one (a sheet over the list). */
  onDuplicate?: () => void;
  /** Present only for a unit that is out (a deployed row; meaningless otherwise). */
  onForceReturn?: () => void;
  onRetire?: () => void;
  onReinstate?: () => void;
}

type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

/**
 * The registry row's ⋯ (prototype §9b.4): Open · Edit… · Job #n · Move to… · Schedule service… ·
 * Duplicate… · Force return · Print label · Retire… / Reinstate…. A bulk-stock row offers Open, Edit
 * and Print label only (its other writes live on the model page). Retire is absent while a unit is
 * out (the server refuses it, ASSET_CHECKED_OUT); a retired unit offers Reinstate… instead.
 */
type RowVerb = Exclude<keyof AssetActionCtx, "onOpen" | "job">;
type RowItem = Omit<ActionItem, "onSelect">;

/** Serialised-only verbs, in menu order. `applies` narrows by status: absent otherwise. */
const ROW_ITEMS: [RowVerb, RowItem, ((status: string) => boolean)?][] = [
  ["onMove", { key: "move", label: "Move to…", group: "organise", icon: MapPin }],
  ["onScheduleService", { key: "schedule", label: "Schedule service…", group: "organise", icon: CalendarClock }],
  ["onDuplicate", { key: "duplicate", label: "Duplicate…", group: "organise", icon: Copy }],
  ["onForceReturn", { key: "force", label: "Force return…", group: "organise", icon: RotateCcw }, (s) => s === "CHECKED_OUT"],
  ["onReinstate", { key: "reinstate", label: "Reinstate…", group: "organise", icon: RotateCcw }, (s) => s === "RETIRED"],
];

function retireItem(row: AssetActionRow, ctx: AssetActionCtx): ActionItem | undefined {
  const out = row.status === "CHECKED_OUT" || row.status === "RETIRED";
  if (!ctx.onRetire || out) return undefined;
  const bulk = row.kind === "bulk";
  return {
    key: "retire",
    label: "Retire…",
    group: "danger",
    icon: Archive,
    danger: true,
    onSelect: ctx.onRetire,
    confirm: {
      title: `Retire ${row.title}?`,
      body: bulk
        ? "The stock line leaves the active registry. Its history is kept."
        : "The asset leaves the active registry and its test-and-tag schedule is retired. Its history is kept.",
      confirmLabel: "Retire",
    },
  };
}

function serialisedItems(row: AssetActionRow, ctx: AssetActionCtx): ActionItem[] {
  // A bulk line has only Reinstate of the unit verbs (its Move / Service / Duplicate live on the model page).
  if (row.kind !== "serialized") {
    return ctx.onReinstate && row.status === "RETIRED" ? [{ key: "reinstate", label: "Reinstate…", group: "organise", icon: RotateCcw, onSelect: ctx.onReinstate }] : [];
  }
  const job: Entry = ctx.job && { key: "job", label: `Job #${ctx.job.number}`, group: "edit", icon: ExternalLink, onSelect: ctx.job.onOpen };
  const verbs = ROW_ITEMS.flatMap(([verb, item, applies]) => {
    const onSelect = ctx[verb];
    return onSelect && (applies?.(row.status ?? "") ?? true) ? [{ ...item, onSelect }] : [];
  });
  return compact([job, ...verbs]);
}

export function buildAssetActions(row: AssetActionRow, ctx: AssetActionCtx): ActionMenuSpec {
  const head: Entry[] = [
    { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
    ctx.onEdit && { key: "edit", label: "Edit…", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
  ];
  const print: Entry = ctx.onPrintLabel && { key: "print", label: "Print label", group: "documents", icon: Printer, onSelect: ctx.onPrintLabel };
  return { items: [...compact(head), ...serialisedItems(row, ctx), ...compact([print, retireItem(row, ctx)])] };
}

// ─── The asset page's ⋯ (UX Phase 12, §9d.2) ──────────────────────────────

/** Every verb is a handler the caller may or may not have: omitted = ABSENT, never disabled. */
export interface AssetPageCtx {
  /** Camera / lookup (`Scan a tag…`, key `/`). */
  onScan?: () => void;
  /** Phone only: the header's Edit button leaves the row and `Edit…` leads the menu (A13). */
  onEdit?: () => void;
  onMove?: () => void;
  onScheduleService?: () => void;
  onReportIssue?: () => void;
  onPrintLabel?: () => void;
  onNewLike?: () => void;
  /** Present only for a deployed unit (Force return is meaningless otherwise, ruling Q-3). */
  onForceReturn?: () => void;
  /** Opens the Retire dialog (which holds Delete for a bare unit). */
  onRetire?: () => void;
  onReinstate?: () => void;
}

/**
 * The asset page's menu: Scan first, then the rest, `Retire…` last and red (its own
 * dialog names the downstream effects and holds Delete, so it carries no `confirm`).
 * A retired unit offers `Reinstate…` instead of Retire.
 */
type PageVerb = keyof AssetPageCtx;
type PageItem = Omit<ActionItem, "onSelect">;

/** The menu, in order. A verb shows only when the caller has its handler AND `applies` says the unit can take it. */
const PAGE_ITEMS: [PageVerb, PageItem, ((status: string) => boolean)?][] = [
  ["onScan", { key: "scan", label: "Scan a tag…", group: "edit", icon: ScanLine, kbd: "/" }],
  ["onEdit", { key: "edit", label: "Edit…", group: "edit", icon: Pencil, kbd: "E" }],
  ["onMove", { key: "move", label: "Move to…", group: "organise", icon: MapPin }],
  ["onScheduleService", { key: "schedule", label: "Schedule service…", group: "organise", icon: CalendarClock }],
  ["onReportIssue", { key: "report", label: "Report issue…", group: "organise", icon: Wrench }],
  ["onPrintLabel", { key: "print", label: "Print label…", group: "documents", icon: Printer }],
  ["onNewLike", { key: "new-like", label: "New asset like this…", group: "organise", icon: Copy, kbd: "N" }],
  ["onForceReturn", { key: "force", label: "Force return…", group: "organise", icon: RotateCcw }, (s) => s === "CHECKED_OUT"],
  // A unit that is out comes back first (the server refuses ASSET_CHECKED_OUT), so Retire is absent while it is out.
  ["onRetire", { key: "retire", label: "Retire…", group: "danger", icon: Archive, danger: true }, (s) => s !== "RETIRED" && s !== "CHECKED_OUT"],
  ["onReinstate", { key: "reinstate", label: "Reinstate…", group: "organise", icon: RotateCcw }, (s) => s === "RETIRED"],
];

export function buildAssetPageActions(row: { status?: string | null }, ctx: AssetPageCtx): ActionMenuSpec {
  const status = row.status ?? "";
  return {
    items: PAGE_ITEMS.flatMap(([verb, item, applies]) => {
      const onSelect = ctx[verb];
      return onSelect && (applies?.(status) ?? true) ? [{ ...item, onSelect }] : [];
    }),
  };
}

// ─── Bulk ────────────────────────────────────────────────────────────────

export interface AssetBulkCtx {
  /** Opens the existing Bulk edit dialog (status, condition, location). */
  onEdit?: () => void;
  /** Opens the existing Bulk edit dialog (it holds the location field): `Move to…`. */
  onMove?: () => void;
  /** Opens the existing Add tags dialog. */
  onAddTag?: () => void;
  /** Desktop only: the browser-print label sheet for the selection. */
  onPrintLabels?: () => void;
  /** Opens the Schedule service dialog for the whole selection (one maintenance job linking every unit). */
  onScheduleService?: () => void;
  /** Present only when any selected asset is deployed. */
  forceReturnCount?: number;
  onForceReturn?: () => void;
  onRetire?: () => void;
}

/** Serialised-asset bulk verbs, each reusing an existing dialog or mutation. */
export function buildAssetBulkActions(ctx: AssetBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onEdit && { key: "edit", label: (n) => `Edit ${n}`, group: "edit", icon: Pencil, onSelect: ctx.onEdit },
    ctx.onMove && { key: "move", label: (n) => `Move ${n} to…`, group: "organise", icon: MapPin, onSelect: ctx.onMove },
    ctx.onAddTag && { key: "add-tag", label: (n) => `Add tag ${n}`, group: "organise", icon: Tag, onSelect: ctx.onAddTag },
    ctx.onScheduleService && { key: "schedule", label: (n) => `Schedule service ${n}`, group: "organise", icon: CalendarClock, onSelect: ctx.onScheduleService },
    ctx.onPrintLabels && { key: "print", label: (n) => `Print labels ${n}`, group: "documents", icon: Printer, onSelect: ctx.onPrintLabels },
    ctx.onForceReturn &&
      !!ctx.forceReturnCount && {
        key: "force-return",
        label: () => `Force return ${ctx.forceReturnCount}`,
        group: "organise",
        icon: RotateCcw,
        onSelect: ctx.onForceReturn,
      },
    ctx.onRetire && {
      key: "retire",
      label: (n) => `Retire ${n}`,
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onRetire,
      confirm: {
        title: "Retire the selected assets?",
        body: "Each asset leaves the active registry and its test-and-tag schedule is retired. Assets already retired are skipped.",
        confirmLabel: "Retire",
      },
    },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}
