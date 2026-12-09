/**
 * The Locations list as data (UX unification §9g, Phase 14, D42/D78). Pure. Fill and the label state
 * are derived on the server (`convex/lib/locationFacts.ts`); `Last movement` is stamped by
 * `convex/lib/locationMovement.ts` and prints `—` when absent, never a guess.
 */
import { DEFAULT_FORMAT_CONFIG, formatDate, formatDateDayMonth, type FormatConfig } from "@/lib/formatters";
import type { ListFilterDef, ListSegment } from "@/components/ui/list-page-parts";
import { toCsv } from "@/lib/csv";
import { LIST_PAGE_SIZE, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData } from "@/lib/primitives/types";
import { locationTypeLabels } from "@/lib/status-labels";

const SEGMENT_DEFS = [
  { key: "all", label: "All" },
  { key: "warehouses", label: "Warehouses" },
  { key: "vehicles", label: "Vehicles" },
  { key: "sites", label: "Sites" },
  { key: "empty", label: "Empty" },
] as const;

const TYPES = ["WAREHOUSE", "VEHICLE", "VENUE", "OFFSITE"] as const;

export const LOCATIONS_SPEC: ListUrlSpec = {
  segments: SEGMENT_DEFS.map((s) => s.key),
  filters: ["type", "parent", "tag"],
  sorts: ["name", "type", "assets", "capacity", "lastMovement"],
  defaultSort: "name:asc",
};

export function locationSegments(counts: Record<string, number> | undefined): ListSegment[] {
  return SEGMENT_DEFS.map((s) => ({ key: s.key, label: s.label, count: counts?.[s.key] }));
}

export function locationFilters(tags: string[], parents: { id: string; name: string }[] = []): ListFilterDef[] {
  return [
    { key: "type", label: "Type", options: TYPES.map((t) => ({ value: t, label: locationTypeLabels[t] ?? t })) },
    { key: "parent", label: "Parent", options: parents.map((p) => ({ value: p.id, label: p.name })) },
    { key: "tag", label: "Tags", options: tags.map((t) => ({ value: t, label: t })) },
  ];
}

export const LOCATION_ITEM_HEADER = "Location";
export const LOCATION_ITEM_SORT_KEY = "name";

export const LOCATION_COLUMNS: FactColumn[] = [
  { id: "assets", header: "Assets", align: "end", sortKey: "assets", nowrap: true },
  { id: "capacity", header: "Capacity", align: "end", sortKey: "capacity", nowrap: true },
  { id: "lastMovement", header: "Last movement", sortKey: "lastMovement", nowrap: true },
  { id: "address", header: "Address", optional: true },
  { id: "tags", header: "Tags", optional: true },
];

export function locationsQueryArgs(state: ListUrlState) {
  const f = state.filters;
  return {
    search: state.q.trim() || undefined,
    typeIn: f.type?.filter((t) => (TYPES as readonly string[]).includes(t)).length ? f.type!.filter((t) => (TYPES as readonly string[]).includes(t)) : undefined,
    tagsHasSome: f.tag?.length ? f.tag : undefined,
    parentIdIn: f.parent?.length ? f.parent : undefined,
    segment: state.seg === "all" ? undefined : state.seg,
    page: state.page,
    pageSize: LIST_PAGE_SIZE,
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
  };
}

export interface LocationSource {
  id: string;
  name: string;
  type: string;
  address: string | null;
  tags: string[];
  parentName: string | null;
  stored: number;
  binCount: number;
  capacity: number | null;
  fill: number | null;
  lastMovement: number | null;
  labelState: "printed" | "not-printed";
}

const startOfDay = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();

/** `Today 09:00` for a movement today, `4 Nov` this year, `4 Nov 2025` otherwise; a dash while none is stamped (never a guess). */
export function lastMovementLabel(ms: number | null, now: number, config: FormatConfig = DEFAULT_FORMAT_CONFIG): string {
  if (ms == null) return "—";
  if (startOfDay(ms) === startOfDay(now)) return `Today ${new Date(ms).toLocaleTimeString(config.locale, { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  return new Date(ms).getFullYear() === new Date(now).getFullYear() ? formatDateDayMonth(ms, config) : formatDate(new Date(ms), config);
}

/**
 * `412 / 600 · 69%` with a capacity; a dash without one (never a 0%), as Last movement beside it. A phone card skips
 * the dash, where a folded `not set` had no header to say what wasn't set.
 */
export function capacityText(l: Pick<LocationSource, "stored" | "capacity" | "fill">): string {
  return l.capacity == null ? "—" : `${l.stored} / ${l.capacity} · ${l.fill}%`;
}

/** `Type · in <parent> · n bins`: the muted line under a location. */
function locationSubline(l: LocationSource): string {
  const bins = l.binCount > 0 ? `${l.binCount} bin${l.binCount === 1 ? "" : "s"}` : null;
  return [locationTypeLabels[l.type] ?? l.type, l.parentName ? `in ${l.parentName}` : null, bins].filter(Boolean).join(" · ");
}

export function locationRowOf(l: LocationSource, menu?: ActionMenuSpec, now: number = 0, config: FormatConfig = DEFAULT_FORMAT_CONFIG): LineRowData {
  const facts: Record<string, Fact> = {
    assets: { kind: "qty", value: l.stored },
    capacity: { kind: "text", label: capacityText(l) },
    lastMovement: { kind: "text", label: lastMovementLabel(l.lastMovement, now, config) },
  };
  if (l.address) facts.address = { kind: "text", label: l.address };
  if (l.tags.length) facts.tags = { kind: "text", label: l.tags.join(", ") };
  return { id: l.id, kind: "container", title: l.name, subtitle: locationSubline(l) || undefined, tags: l.tags.length ? l.tags : undefined, facts, menu, href: `/locations/${l.id}` };
}

// ─── Export ──────────────────────────────────────────────────────────────

/** The CSV of `Export this view` (every location matching the filters): place, type, inside, assets, capacity, address, tags. */
export function locationsViewCsv(rows: LocationSource[], now: number): string {
  return toCsv(
    ["Location", "Type", "Inside", "Assets", "Capacity", "Last movement", "Address", "Tags"],
    rows.map((l) => [l.name, locationTypeLabels[l.type] ?? l.type, l.parentName ?? "", String(l.stored), l.capacity == null ? "" : String(l.capacity), lastMovementLabel(l.lastMovement, now) === "—" ? "" : lastMovementLabel(l.lastMovement, now), l.address ?? "", l.tags.join("; ")]),
  );
}
