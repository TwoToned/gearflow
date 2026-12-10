/**
 * The model page's derived facts and list rules (UX fidelity, §9e): tabs, stock line, health rows,
 * and the Assets tab's segments / filters / sort. Pure: no React, no Convex. Nothing here is stored:
 * stock and health are derived on read from the rows the page already loads.
 */
import type { TabStripItem } from "@/components/ui/tab-strip";

const MODEL_TAB_KEYS = ["overview", "assets", "checks", "documents", "photos", "roi"] as const;
export type ModelTabKey = (typeof MODEL_TAB_KEYS)[number];

const TAB_LABELS: Record<ModelTabKey, string> = {
  overview: "Overview",
  assets: "Assets",
  checks: "Checks",
  documents: "Documents",
  photos: "Photos",
  roi: "ROI",
};

/** The tab a `?tab=` value names; unknown (the old `details`) lands on Overview. */
export function resolveModelTab(raw: string | null | undefined): ModelTabKey {
  const key = (raw ?? "").toLowerCase();
  return (MODEL_TAB_KEYS as readonly string[]).includes(key) ? (key as ModelTabKey) : "overview";
}

export interface ModelTabCounts {
  assets?: number;
  checks?: number;
  documents?: number;
  photos?: number;
}

/** Counts sit in the count slot, never in the label; a zero count is omitted. */
export function modelTabItems(counts: ModelTabCounts): TabStripItem[] {
  return MODEL_TAB_KEYS.map((value) => {
    const n = value === "overview" || value === "roi" ? undefined : counts[value];
    return { value, label: TAB_LABELS[value], count: n && n > 0 ? n : undefined };
  });
}

// ─── Stock ───────────────────────────────────────────────────────────────

interface StockUnit {
  status?: string | null;
}
interface StockBulk {
  totalQuantity?: number | null;
  availableQuantity?: number | null;
  status?: string | null;
}

export interface ModelStock {
  owned: number;
  out: number;
  inService: number;
  free: number;
  reserved: number;
}

/** Retired and lost units are not owned stock. Bulk stock: out = total - available. */
export function modelStock(assetType: string, assets: StockUnit[], bulk: StockBulk[]): ModelStock {
  if (assetType !== "SERIALIZED") {
    const live = bulk.filter((b) => b.status !== "RETIRED");
    const owned = live.reduce((n, b) => n + (b.totalQuantity ?? 0), 0);
    const free = live.reduce((n, b) => n + (b.availableQuantity ?? 0), 0);
    return { owned, out: Math.max(0, owned - free), inService: 0, free, reserved: 0 };
  }
  const live = assets.filter((a) => a.status !== "RETIRED" && a.status !== "LOST");
  const count = (s: string) => live.filter((a) => (a.status ?? "AVAILABLE") === s).length;
  return { owned: live.length, out: count("CHECKED_OUT"), inService: count("IN_MAINTENANCE"), free: count("AVAILABLE"), reserved: count("RESERVED") };
}

/** `12 owned · 3 out · 1 in service` (a zero part is dropped). */
export function stockLine(s: ModelStock, outLabel: string): string {
  return [`${s.owned} owned`, s.out > 0 ? `${s.out} ${outLabel.toLowerCase()}` : null, s.inService > 0 ? `${s.inService} in service` : null]
    .filter(Boolean)
    .join(" · ");
}

/** A job holding units of this model today (`scheduleBoard.modelFree`'s `heldFor`: the availability core's own claims). */
export interface HeldFor {
  projectNumber: string;
  name: string;
  qty: number;
}

/** `#2341 Hilton gala` (the first job), plus `and 1 other job` when more than one holds it. */
function heldForWords(held: HeldFor[]): string {
  const [first, ...rest] = held;
  const others = rest.length ? ` and ${rest.length} other ${rest.length === 1 ? "job" : "jobs"}` : "";
  return `${first.projectNumber} ${first.name}${others}`;
}

/**
 * `4 free · 4 held for #2341 Hilton gala`. Held comes from the availability claims (the job that holds the
 * gear), never from a unit's status; before that read arrives (or when the caller cannot read jobs) the
 * unit status count stands in as `2 reserved`.
 */
export function stockLead(s: ModelStock, held?: HeldFor[]): string {
  const heldQty = held?.reduce((n, h) => n + h.qty, 0) ?? 0;
  const tail = held ? (heldQty > 0 ? `${heldQty} held for ${heldForWords(held)}` : null) : s.reserved > 0 ? `${s.reserved} reserved` : null;
  return [`${s.free} free`, tail].filter(Boolean).join(" · ");
}

// ─── Free units, next 14 days (Overview) ─────────────────────────────────

/** One day of the strip: the free count off the availability core, or unknown (no number is ever guessed). */
export type FreeCell = { unknown: true } | { unknown: false; free: number };

/** A day is low at half the fleet or under (the mockup's rule); an unknown day is never low. */
export const isLowDay = (c: FreeCell, owned: number): boolean => !c.unknown && c.free * 2 <= owned;

/**
 * Does the 14-day strip say anything the stock line doesn't? Not when every day reads the same as today's
 * free count: fourteen identical numbers only repeat `4 free`. A day that could not be read always shows
 * (its dash is the news).
 */
export function freeStripVaries(cells: FreeCell[], freeToday: number): boolean {
  return cells.some((c) => c.unknown || c.free !== freeToday);
}

/**
 * `Free units never drop below 3 in the next 14 days` / `drop to 1`; blank when a day could not be read,
 * and blank when nothing changes from today's free count (the stock line already says it).
 */
export function freeStripSummary(cells: FreeCell[], freeToday?: number): string | null {
  if (cells.length === 0 || cells.some((c) => c.unknown)) return null;
  if (freeToday != null && !freeStripVaries(cells, freeToday)) return null;
  const min = Math.min(...cells.map((c) => (c.unknown ? 0 : c.free)));
  const days = `in the next ${cells.length} days`;
  return min >= 3 ? `Free units never drop below ${min} ${days}` : `Free units drop to ${Math.max(min, 0)} ${days}`;
}

// ─── Header words ────────────────────────────────────────────────────────

/** `$85/day`, `$340/wk`: sell rates, never cost. A blank rate is omitted. */
export function rateWords(m: { dailyRate?: number | null; weeklyRate?: number | null }, money: (n: number) => string): string[] {
  return [m.dailyRate != null ? `${money(m.dailyRate)}/day` : null, m.weeklyRate != null ? `${money(m.weeklyRate)}/wk` : null].filter(
    (w): w is string => !!w,
  );
}

// ─── Asset rows (the Assets tab) ─────────────────────────────────────────

export interface ModelAssetRow {
  id: string;
  assetTag: string;
  serialNumber?: string | null;
  customName?: string | null;
  status?: string | null;
  condition?: string | null;
  location?: { name?: string | null } | null;
}

export interface ModelAssetExtra {
  nextDue?: number | null;
  job?: { id: string; name: string; number: string } | null;
}

const DAY = 86_400_000;
const SOON_DAYS = 30;

export const overdue = (x: ModelAssetExtra | undefined, now: number) => x?.nextDue != null && x.nextDue < now;
const dueSoon = (x: ModelAssetExtra | undefined, now: number) => x?.nextDue != null && x.nextDue >= now && x.nextDue < now + SOON_DAYS * DAY;
const needsRepair = (a: ModelAssetRow) => a.condition === "POOR" || a.condition === "DAMAGED";

export const ASSET_SEGMENTS = [
  { key: "all", label: "All" },
  { key: "available", label: "Available" },
  { key: "on-jobs", label: "On jobs" },
  { key: "maintenance", label: "In maintenance" },
  { key: "due", label: "Due for T&T" },
  { key: "attention", label: "Needs attention" },
  { key: "retired", label: "Retired" },
] as const;
export type AssetSegmentKey = (typeof ASSET_SEGMENTS)[number]["key"];

type SegmentTest = (a: ModelAssetRow, status: string, x: ModelAssetExtra | undefined, now: number) => boolean;

/** One predicate per segment; a retired unit is only ever in `retired`. */
const SEGMENT_TESTS: Record<AssetSegmentKey, SegmentTest> = {
  all: (_a, s) => s !== "RETIRED",
  available: (_a, s) => s === "AVAILABLE",
  "on-jobs": (_a, s) => s === "CHECKED_OUT" || s === "RESERVED",
  maintenance: (_a, s) => s === "IN_MAINTENANCE",
  due: (_a, s, x, now) => s !== "RETIRED" && (overdue(x, now) || dueSoon(x, now)),
  attention: (a, s, x, now) => s !== "RETIRED" && (["IN_MAINTENANCE", "LOST"].includes(s) || needsRepair(a) || overdue(x, now)),
  retired: (_a, s) => s === "RETIRED",
};

export function inSegment(a: ModelAssetRow, seg: AssetSegmentKey, x: ModelAssetExtra | undefined, now: number): boolean {
  return SEGMENT_TESTS[seg](a, a.status ?? "AVAILABLE", x, now);
}

export interface AssetFilters {
  q: string;
  /** Location names. */
  location: string[];
  /** Condition enums. */
  condition: string[];
}

export function matchesFilters(a: ModelAssetRow, f: AssetFilters): boolean {
  const needle = f.q.trim().toLowerCase();
  if (needle && ![a.assetTag, a.serialNumber, a.customName].some((v) => v?.toLowerCase().includes(needle))) return false;
  if (f.location.length && !f.location.includes(a.location?.name ?? "")) return false;
  if (f.condition.length && !f.condition.includes(a.condition ?? "GOOD")) return false;
  return true;
}

/** The only sortable columns: an explicit allow-list, never `row[sortBy]`. Cost is not a column here. */
const ASSET_SORT_KEYS = ["assetTag", "serialNumber", "status", "condition", "location", "nextDue", "onJob"] as const;
export type AssetSortKey = (typeof ASSET_SORT_KEYS)[number];
export const resolveAssetSort = (raw: string | null | undefined): AssetSortKey =>
  (ASSET_SORT_KEYS as readonly string[]).includes(raw ?? "") ? (raw as AssetSortKey) : "assetTag";

type SortValue = string | number | null;
const SORT_VALUES: Record<AssetSortKey, (a: ModelAssetRow, extras: Record<string, ModelAssetExtra>) => SortValue> = {
  assetTag: (a) => a.assetTag,
  serialNumber: (a) => a.serialNumber ?? null,
  status: (a) => a.status ?? "AVAILABLE",
  condition: (a) => a.condition ?? "GOOD",
  location: (a) => a.location?.name ?? null,
  nextDue: (a, e) => e[a.id]?.nextDue ?? null,
  onJob: (a, e) => e[a.id]?.job?.number ?? null,
};

/** Compares two values; a blank is last in either direction (so the sign applies to present values only). */
function compareValues(x: SortValue, y: SortValue, sign: 1 | -1): number {
  if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
  const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
  return c * sign;
}

export function sortAssets(rows: ModelAssetRow[], key: AssetSortKey, dir: "asc" | "desc", extras: Record<string, ModelAssetExtra>): ModelAssetRow[] {
  const val = SORT_VALUES[key];
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => compareValues(val(a, extras), val(b, extras), sign));
}

// ─── Health (Overview) ───────────────────────────────────────────────────

export interface ModelHealthRow {
  key: string;
  text: string;
  tone: "error" | "warning";
  /** Where the muted `Action ›` goes. */
  action: { label: string; tab?: ModelTabKey; href?: string };
}

export interface FailureRate {
  label: string;
  pct: number;
}

/** At most three rows: units in service, units overdue for test and tag, checks that fail often. */
export function modelHealth(
  assets: ModelAssetRow[],
  extras: Record<string, ModelAssetExtra>,
  failures: FailureRate[],
  now: number,
  limit = 3,
): ModelHealthRow[] {
  const rows: ModelHealthRow[] = [];
  for (const a of assets.filter((u) => u.status === "IN_MAINTENANCE")) {
    rows.push({ key: `svc-${a.id}`, text: `${a.assetTag} in service`, tone: "warning", action: { label: "Open", href: `/assets/registry/${a.id}` } });
  }
  const od = assets.filter((a) => a.status !== "RETIRED" && overdue(extras[a.id], now));
  if (od.length) {
    rows.push({
      key: "tt",
      text: `${od.length} ${od.length === 1 ? "unit" : "units"} overdue for test & tag · ${od.map((a) => a.assetTag).join(", ")}`,
      tone: "error",
      action: { label: "Review", tab: "assets" },
    });
  }
  for (const f of failures.filter((x) => x.pct >= 25)) {
    rows.push({ key: `fail-${f.label}`, text: `${f.label} fails ${f.pct}% of checks`, tone: "error", action: { label: "Checks", tab: "checks" } });
  }
  return rows.slice(0, limit);
}
