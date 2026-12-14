/**
 * The Assets registry as data (UX unification §9b): segments, filter words, columns,
 * URL spec, query args and the row mapping. Pure: no React, no router, no Convex.
 * `Kind` switches between two lists (`assets.listPage` and `bulkAssets.listPage`);
 * the page supplies the queries and handlers.
 */
import { DEFAULT_FORMAT_CONFIG, formatDateDayMonth, type FormatConfig } from "@/lib/formatters";
import type { ListFilterDef, ListSegment } from "@/components/ui/list-page-parts";
import { toCsv } from "@/lib/csv";
import { LIST_PAGE_SIZE, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData } from "@/lib/primitives/types";
import { getStatusIntent, type ColorIntent } from "@/lib/status-colors";
import { assetStatusLabels, bulkAssetStatusLabels, conditionLabels } from "@/lib/status-labels";
import { OUT_LABEL } from "@/lib/vocabulary";

export type AssetKind = "serialized" | "bulk";

// ─── URL spec ────────────────────────────────────────────────────────────

const SEGMENT_DEFS = [
  { key: "all", label: "All" },
  { key: "available", label: "Available" },
  { key: "on-jobs", label: "On jobs" },
  { key: "maintenance", label: "In maintenance" },
  { key: "due", label: "Due for T&T" },
  // The exception reads red when non-zero, and Retired is parked last (§9b.2).
  { key: "attention", label: "Needs attention" },
  { key: "retired", label: "Retired" },
] as const;

export const ASSETS_SPEC: ListUrlSpec = {
  segments: SEGMENT_DEFS.map((s) => s.key),
  // `group` carries the table's `Group ▾` (model | location); it is a view option, not a row filter.
  filters: ["kind", "status", "condition", "loc", "cat", "tag", "model", "group"],
  sorts: ["assetTag", "model", "category", "serialNumber", "status", "condition", "location"],
  defaultSort: "assetTag:asc",
  views: ["table", "grid"],
};

/** Bulk stock has no per-unit status, deployment or test-tag schedule: only All and Retired apply. */
const SERIALIZED_ONLY_SEGMENTS: readonly string[] = ["available", "on-jobs", "maintenance", "due", "attention"];

/** The strip; counts come from `assetsMixed.listPage`'s `segmentCounts` (absent while loading). `Kind: Bulk` keeps only the two segments that apply to stock. */
export function assetSegments(kind: AssetKind | undefined, counts?: Record<string, number>): ListSegment[] {
  return SEGMENT_DEFS.filter((s) => kind !== "bulk" || !SERIALIZED_ONLY_SEGMENTS.includes(s.key)).map((s) => ({
    key: s.key,
    label: s.label,
    count: counts?.[s.key],
    alert: s.key === "attention",
  }));
}

/** `Group ▾`: rows sit under a head per model or location. The page is sorted by the same key. */
const GROUP_OPTIONS = [
  { value: "model", label: "Model" },
  { value: "location", label: "Location" },
  { value: "category", label: "Category" },
] as const;

export type AssetGroup = (typeof GROUP_OPTIONS)[number]["value"];

export function groupOf(state: ListUrlState): AssetGroup | undefined {
  const g = state.filters.group?.[0];
  return GROUP_OPTIONS.find((o) => o.value === g)?.value;
}

/** The head a row sits under for the chosen `Group ▾` (None when the row has no value for it). */
export function groupKeyOf(a: AssetSource, group: AssetGroup | undefined): string {
  const key = group === "location" ? a.location?.name : group === "category" ? a.model?.category?.name : a.model?.name;
  return key || "None";
}

/** The `Kind` filter word: one kind, or undefined for the mixed table (serial units and bulk lines together). */
export function kindOf(state: ListUrlState): AssetKind | undefined {
  const k = state.filters.kind?.[0];
  return k === "bulk" || k === "serialized" ? k : undefined;
}

/** A row's own kind (the mixed read stamps `kind`). */
export const rowKindOf = (a: Pick<AssetSource, "kind">): AssetKind => a.kind ?? "serialized";

// ─── Filter words ────────────────────────────────────────────────────────

const SERIALIZED_STATUSES = ["AVAILABLE", "CHECKED_OUT", "RESERVED", "IN_MAINTENANCE", "RETIRED", "LOST"] as const;
const BULK_STATUSES = ["ACTIVE", "LOW_STOCK", "OUT_OF_STOCK", "RETIRED"] as const;
const CONDITIONS = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"] as const;

function assetStatusLabel(kind: AssetKind, status: string): string {
  if (kind === "serialized" && status === "CHECKED_OUT") return OUT_LABEL;
  return (kind === "bulk" ? bulkAssetStatusLabels : assetStatusLabels)[status] ?? status;
}

/** The Status words for the table: a serial unit's, plus a bulk line's own (Retired is shared). */
const MIXED_STATUS_OPTIONS: Array<{ value: string; kind: AssetKind }> = [
  ...SERIALIZED_STATUSES.map((value) => ({ value: value as string, kind: "serialized" as const })),
  ...BULK_STATUSES.filter((s) => s !== "RETIRED").map((value) => ({ value: value as string, kind: "bulk" as const })),
];

function statusOptions(kind: AssetKind | undefined) {
  const list = kind === "bulk" ? BULK_STATUSES.map((value) => ({ value: value as string, kind: "bulk" as const })) : kind === "serialized" ? SERIALIZED_STATUSES.map((value) => ({ value: value as string, kind: "serialized" as const })) : MIXED_STATUS_OPTIONS;
  return list.map((s) => ({ value: s.value, label: assetStatusLabel(s.kind, s.value) }));
}

interface Named {
  id: string;
  name: string;
}

export interface AssetFilterSources {
  locations: Named[];
  categories: Named[];
  models: Named[];
  tags: string[];
  modelSearch: { value: string; onChange: (v: string) => void };
}

export function assetFilters(kind: AssetKind | undefined, src: AssetFilterSources): ListFilterDef[] {
  const needle = src.modelSearch.value.trim().toLowerCase();
  const models = needle ? src.models.filter((m) => m.name.toLowerCase().includes(needle)) : src.models;
  const words: ListFilterDef[] = [
    {
      key: "kind",
      label: "Kind",
      single: true,
      options: [
        { value: "serialized", label: "Serialised" },
        { value: "bulk", label: "Bulk" },
      ],
    },
    { key: "status", label: "Status", options: statusOptions(kind) },
  ];
  if (kind !== "bulk") {
    words.push({ key: "condition", label: "Condition", options: CONDITIONS.map((c) => ({ value: c, label: conditionLabels[c] ?? c })) });
  }
  words.push(
    { key: "group", label: "Group", single: true, options: GROUP_OPTIONS.map((o) => ({ ...o })) },
    { key: "loc", label: "Location", options: src.locations.map((l) => ({ value: l.id, label: l.name })) },
    { key: "cat", label: "Category", options: src.categories.map((c) => ({ value: c.id, label: c.name })) },
    { key: "tag", label: "Tags", options: src.tags.map((t) => ({ value: t, label: t })) },
    {
      key: "model",
      label: "Model",
      options: models.slice(0, 100).map((m) => ({ value: m.id, label: m.name })),
      search: { ...src.modelSearch, placeholder: "Search models" },
    },
  );
  return words;
}

// ─── Columns ─────────────────────────────────────────────────────────────

export const ASSET_ITEM_HEADER = "Tag";
export const ASSET_ITEM_SORT_KEY = "assetTag";

/** One column set for the mixed table: a bulk line prints `bulk` as its Serial and `37 of 48 in` under its model. */
export const ASSET_COLUMNS: FactColumn[] = [
  { id: "model", header: "Model", sortKey: "model", className: "min-w-40" },
  { id: "serial", header: "Serial", sortKey: "serialNumber", nowrap: true, hideOnTablet: true },
  { id: "status", header: "Status", sortKey: "status", nowrap: true },
  { id: "condition", header: "Condition", sortKey: "condition", nowrap: true, hideOnTablet: true },
  { id: "location", header: "Location", sortKey: "location" },
  { id: "nextDue", header: "Next due", nowrap: true, hideOnTablet: true },
  { id: "onJob", header: "On job", className: "min-w-40", hideOnTablet: true },
  // Opt-in from the page ⋯ › Columns. Value is cost: absent for a `noFinancials` key (the server omits it).
  { id: "value", header: "Value", align: "end", optional: true, nowrap: true },
  { id: "tags", header: "Tags", optional: true },
  { id: "owner", header: "Owner", optional: true },
];

// ─── Query ───────────────────────────────────────────────────────────────

/** The URL contract drops unknown values: keep only those in `allowed` (none left = no filter). */
function known(values: string[] | undefined, allowed?: readonly string[]): string[] | undefined {
  const kept = allowed ? values?.filter((v) => allowed.includes(v)) : values;
  return kept && kept.length > 0 ? kept : undefined;
}

/** The args of `assetsMixed.listPage`: the whole table's filters, one segment, `Kind`, the page and the sort. `now` is only read for the T&T segments. */
export function assetsQueryArgs(state: ListUrlState, now: number) {
  const f = state.filters;
  const segment = state.seg === "all" ? undefined : state.seg;
  return {
    kind: kindOf(state),
    conditionIn: known(f.condition, CONDITIONS),
    segment,
    now: segment === "due" || segment === "attention" ? now : undefined,
    search: state.q.trim() || undefined,
    statusIn: known(f.status, [...SERIALIZED_STATUSES, ...BULK_STATUSES]),
    locationIdIn: known(f.loc),
    categoryIdIn: known(f.cat),
    tagsHasSome: known(f.tag),
    modelIdIn: known(f.model),
    page: state.page,
    pageSize: LIST_PAGE_SIZE,
    // A grouped table is sorted by its group key, so a group is one contiguous run.
    sortBy: groupOf(state) ?? state.sortBy,
    sortOrder: groupOf(state) ? "asc" : state.sortOrder,
  };
}

// ─── Rows ────────────────────────────────────────────────────────────────

/** The fields of a listPage item the list reads (both kinds). */
export interface AssetSource {
  id: string;
  /** Stamped by `assetsMixed.listPage`; an absent kind is a serial unit. */
  kind?: AssetKind;
  assetTag: string;
  modelId: string;
  serialNumber?: string | null;
  customName?: string | null;
  status?: string | null;
  condition?: string | null;
  totalQuantity?: number;
  availableQuantity?: number;
  /** Bulk stock reported missing on a job return, off the total until found (absent = none). */
  missingQuantity?: number;
  /** Bulk stock returned damaged on a job, off the total until repaired (absent = none). */
  damagedQuantity?: number;
  tags?: string[] | null;
  replacementCost?: number | null;
  purchasePrice?: number | null;
  ownerUserId?: string | null;
  ownerName?: string | null;
  model?: { name?: string | null; category?: { name?: string | null } | null } | null;
  location?: { name?: string | null } | null;
  /** The enclosing place when `location` is a shelf inside another (derived server-side from `locationId`). */
  locationParentName?: string | null;
}

/** The page-scoped derived columns (`assets.rowExtras`). */
export interface AssetExtras {
  /** The owner in words (`ownerText`: needs the member roster, so the page supplies it). */
  owner?: string;
  nextDue?: number | null;
  /** The model's next service for this unit (`assets.rowExtras`, maintenance:read). */
  nextService?: { date: number; name: string } | null;
  job?: { id: string; name: string; number: string; overdue?: boolean } | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayMonth = (ms: number, config: FormatConfig) => formatDateDayMonth(ms, config);

/** The two kinds of due date a unit has: its test-and-tag, and its service (the model's schedule). */
export type DueKind = "T&T" | "Service";

/** `T&T 14 Aug` / `Service 14 Aug`: muted; amber inside 30 days; red `Service 5d overdue` once past (§9b.4). */
export function nextDueView(ms: number, now: number, kind: DueKind = "T&T", config: FormatConfig = DEFAULT_FORMAT_CONFIG): { label: string; tone: ColorIntent } {
  if (ms < now) return { label: `${kind} ${Math.max(1, Math.floor((now - ms) / DAY_MS))}d overdue`, tone: "error" };
  return { label: `${kind} ${dayMonth(ms, config)}`, tone: ms - now <= 30 * DAY_MS ? "warning" : "neutral" };
}

/** The NEARER of the unit's T&T and Service dates (absent when neither is known): what the Next due column prints. */
export function nearestDue(extras: Pick<AssetExtras, "nextDue" | "nextService">, now: number, config: FormatConfig = DEFAULT_FORMAT_CONFIG): { label: string; tone: ColorIntent } | undefined {
  const tt = extras.nextDue != null ? { ms: extras.nextDue, kind: "T&T" as DueKind } : undefined;
  const svc = extras.nextService ? { ms: extras.nextService.date, kind: "Service" as DueKind } : undefined;
  const pick = tt && svc ? (svc.ms < tt.ms ? svc : tt) : (tt ?? svc);
  return pick ? nextDueView(pick.ms, now, pick.kind, config) : undefined;
}

/** Poor and Damaged are the words that need a look; the rest print muted. */
export function conditionTone(condition: string | null | undefined): ColorIntent {
  return condition === "DAMAGED" ? "error" : condition === "POOR" ? "warning" : "neutral";
}

/** The columns that come from `assets.rowExtras` (and cost): present only when the server sent them. */
function derivedFacts(a: AssetSource, extras: AssetExtras, now: number, config: FormatConfig): Record<string, Fact> {
  const facts: Record<string, Fact> = {};
  const due = nearestDue(extras, now, config);
  if (due) facts.nextDue = { kind: "text", label: due.label };
  if (extras.job) facts.onJob = { kind: "text", label: `#${extras.job.number} ${extras.job.name}` };
  const value = a.replacementCost ?? a.purchasePrice;
  if (value != null) facts.value = { kind: "money", amount: value };
  return facts;
}

function serializedFacts(a: AssetSource, extras: AssetExtras, now: number, config: FormatConfig): Record<string, Fact> {
  const facts: Record<string, Fact> = {};
  if (a.model?.name) facts.model = { kind: "text", label: a.model.name };
  if (a.serialNumber) facts.serial = { kind: "text", label: a.serialNumber };
  facts.condition = { kind: "text", label: conditionLabels[a.condition ?? "GOOD"] ?? "" };
  // A shelf prints its enclosing place as the Location (the shelf itself is the cell's second line).
  const place = a.locationParentName ?? a.location?.name;
  if (place) facts.location = { kind: "place", label: place };
  if (extras.owner) facts.owner = { kind: "text", label: extras.owner };
  return { ...facts, ...derivedFacts(a, extras, now, config) };
}

function bulkFacts(a: AssetSource): Record<string, Fact> {
  // A bulk line is the same row: Serial reads `bulk`, and the count sits under the model (`modelSecondLine`).
  const facts: Record<string, Fact> = { serial: { kind: "text", label: "bulk" } };
  if (a.model?.name) facts.model = { kind: "text", label: a.model.name };
  const place = a.locationParentName ?? a.location?.name;
  if (place) facts.location = { kind: "place", label: place };
  return facts;
}

/** `job overdue` (red) after the tag for a unit still out on a job past its end date; `n missing` / `n damaged`
 *  (red) on bulk stock a job return took off the total (until `Mark found…` / `Mark repaired…`). */
function rowFlags(a: AssetSource, extras: AssetExtras): LineRowData["flags"] {
  const flags: NonNullable<LineRowData["flags"]> = [];
  if (extras.job?.overdue) flags.push({ label: "job overdue", tone: "error" });
  if ((a.missingQuantity ?? 0) > 0) flags.push({ label: `${a.missingQuantity} missing`, tone: "error" });
  if ((a.damagedQuantity ?? 0) > 0) flags.push({ label: `${a.damagedQuantity} damaged`, tone: "error" });
  return flags.length > 0 ? flags : undefined;
}

/** The status dot-word: the stored status through the kind's own labels and intent. */
function statusValueOf(a: AssetSource, kind: AssetKind) {
  const status = a.status ?? (kind === "bulk" ? "ACTIVE" : "AVAILABLE");
  return { label: assetStatusLabel(kind, status), intent: getStatusIntent(kind === "bulk" ? "bulkAsset" : "asset", status) };
}

export function assetRowOf(a: AssetSource, kind: AssetKind, extras: AssetExtras, menu?: ActionMenuSpec, now: number = 0, config: FormatConfig = DEFAULT_FORMAT_CONFIG): LineRowData {
  const facts = kind === "bulk" ? bulkFacts(a) : serializedFacts(a, extras, now, config);
  const tags = a.tags?.length ? a.tags : undefined;
  if (tags) facts.tags = { kind: "text", label: tags.join(", ") };
  return {
    id: a.id,
    kind: "gear",
    title: a.assetTag,
    // The model's category and tags sit under the Model cell (`modelSecondLine`), so the sub line is the unit's own name.
    subtitle: a.customName || undefined,
    tags,
    flags: rowFlags(a, extras),
    facts,
    status: statusValueOf(a, kind),
    menu,
    href: kind === "bulk" ? `/assets/registry/${a.id}?type=bulk` : `/assets/registry/${a.id}`,
  };
}

/** The Model cell's second line: `Audio · lead, cable` for a unit, `37 of 48 in` for a bulk line. */
export function modelSecondLine(a: AssetSource): string | undefined {
  if (rowKindOf(a) === "bulk") return `${a.availableQuantity ?? 0} of ${a.totalQuantity ?? 0} in`;
  return [a.model?.category?.name, a.tags?.length ? a.tags.join(", ") : undefined].filter(Boolean).join(" · ") || undefined;
}

// ─── Export ──────────────────────────────────────────────────────────────

/** The shelf line: the unit's own place when it sits inside another place (that parent prints as the Location). */
export function shelfOf(a: AssetSource): string | undefined {
  return a.locationParentName && a.location?.name ? a.location.name : undefined;
}

export const exportFilename = (kind: AssetKind | undefined) => (kind === "bulk" ? "bulk-assets.csv" : "assets.csv");

/**
 * The CSV of an `Export this view` (every row matching the filters, not just the page): the columns the table
 * prints that are not cost, every cell through `toCsv`'s formula guard. Cost never leaves: a `noFinancials` key
 * could not see it and the table shows it only when opted in.
 */
/** Serial / Available / Total / Condition: the cells that differ between a unit and a stock line. */
function kindCells(a: AssetSource): Array<string | null | undefined> {
  if (rowKindOf(a) === "bulk") return ["bulk", String(a.availableQuantity ?? 0), String(a.totalQuantity ?? 0), ""];
  return [a.serialNumber, "", "", conditionLabels[a.condition ?? "GOOD"]];
}

function csvRow(a: AssetSource): string[] {
  const kind = rowKindOf(a);
  const [serial, available, total, condition] = kindCells(a);
  const cells = [
    a.assetTag,
    a.model?.name,
    a.model?.category?.name,
    serial,
    available,
    total,
    assetStatusLabel(kind, a.status ?? (kind === "bulk" ? "ACTIVE" : "AVAILABLE")),
    condition,
    a.locationParentName ?? a.location?.name,
    shelfOf(a),
    (a.tags ?? []).join("; "),
  ];
  return cells.map((c) => c ?? "");
}

export function assetsViewCsv(rows: AssetSource[]): string {
  return toCsv(["Tag", "Model", "Category", "Serial", "Available", "Total", "Status", "Condition", "Location", "Shelf", "Tags"], rows.map(csvRow));
}

/** The label sheet for a view: one QR per row (bulk stock prints its tag too), in tag order. */
export function assetLabels(rows: AssetSource[]): Array<{ kind: AssetKind; tag: string; caption: string }> {
  return rows
    .map((a) => ({ kind: rowKindOf(a), tag: a.assetTag, caption: a.customName || a.model?.name || a.assetTag }))
    .sort((x, y) => x.tag.localeCompare(y.tag, undefined, { numeric: true }));
}
