/**
 * The Models list as data (UX unification §9g, Phase 14): segments, filter words, columns, URL
 * spec, query args and the row mapping. Pure: no React, no router, no Convex. The page
 * (`models-list.tsx`) supplies the query and the handlers.
 */
import type { ListFilterDef, ListSegment } from "@/components/ui/list-page-parts";
import { toCsv } from "@/lib/csv";
import { LIST_PAGE_SIZE, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData } from "@/lib/primitives/types";

const SEGMENT_DEFS = [
  { key: "all", label: "All" },
  { key: "stock", label: "With stock" },
  { key: "nostock", label: "No stock" },
  { key: "due", label: "Due for T&T" },
  { key: "archived", label: "Archived" },
] as const;

export const MODELS_SPEC: ListUrlSpec = {
  segments: SEGMENT_DEFS.map((s) => s.key),
  filters: ["cat", "type", "tag", "mfr"],
  sorts: ["name", "category", "assetType", "owned", "available", "dailyRate", "replacementCost"],
  defaultSort: "name:asc",
};

/** The strip: counts come from `modelsList.segmentCounts` (absent while loading). */
export function modelSegments(counts: Record<string, number> | undefined): ListSegment[] {
  return SEGMENT_DEFS.map((s) => ({ key: s.key, label: s.label, count: counts?.[s.key] }));
}

const TYPES = [
  { value: "SERIALIZED", label: "Serialised" },
  { value: "BULK", label: "Bulk" },
] as const;

export function modelFilters(categories: { id: string; name: string; parentName?: string | null }[], tags: string[], manufacturers: string[] = []): ListFilterDef[] {
  return [
    { key: "cat", label: "Category", options: categories.map((c) => ({ value: c.id, label: c.parentName ? `${c.parentName} → ${c.name}` : c.name })) },
    { key: "type", label: "Type", options: TYPES.map((t) => ({ value: t.value, label: t.label })) },
    { key: "mfr", label: "Manufacturer", options: manufacturers.map((m) => ({ value: m, label: m })) },
    { key: "tag", label: "Tags", options: tags.map((t) => ({ value: t, label: t })) },
  ];
}

export const MODEL_ITEM_HEADER = "Model";
export const MODEL_ITEM_SORT_KEY = "name";

/**
 * Owned / Available / Day rate by default. Value (replacement cost) and Type and Tags are opt-in from
 * ⋯ › Columns (D43): cost data is never on by default. Day rate is what the client pays, so it shows.
 */
export const MODEL_COLUMNS: FactColumn[] = [
  { id: "owned", header: "Owned", align: "end", sortKey: "owned", nowrap: true },
  { id: "available", header: "Available", align: "end", sortKey: "available", nowrap: true },
  { id: "dayRate", header: "Day rate", align: "end", sortKey: "dailyRate", nowrap: true },
  { id: "value", header: "Value", align: "end", sortKey: "replacementCost", optional: true, nowrap: true },
  // Derived on read from the revenue allocation over fleet capital (`roi.modelRoiPercents`); absent for a key without financials.
  { id: "roi", header: "ROI", align: "end", optional: true, nowrap: true },
  { id: "type", header: "Type", sortKey: "assetType", optional: true, nowrap: true },
  { id: "tags", header: "Tags", optional: true },
];

/** The URL contract drops unknown values: keep only those in `allowed` (none left = no filter). */
function known(values: string[] | undefined, allowed?: readonly string[]): string[] | undefined {
  const kept = allowed ? values?.filter((v) => allowed.includes(v)) : values;
  return kept && kept.length > 0 ? kept : undefined;
}

export function modelsQueryArgs(state: ListUrlState, now: number) {
  const f = state.filters;
  const due = state.seg === "due";
  return {
    search: state.q.trim() || undefined,
    categoryIdIn: known(f.cat),
    assetTypeIn: known(f.type, TYPES.map((t) => t.value)),
    tagsHasSome: known(f.tag),
    manufacturerIn: known(f.mfr),
    segment: state.seg === "all" ? undefined : state.seg,
    // `now` is only read for the Due segment; keep it out of every other query's key.
    now: due ? now : undefined,
    page: state.page,
    pageSize: LIST_PAGE_SIZE,
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
  };
}

/** The fields of a `modelsList.listPage` item the list reads. */
export interface ModelSource {
  id: string;
  name: string;
  manufacturer?: string | null;
  modelNumber?: string | null;
  assetType?: string | null;
  dailyRate?: number | null;
  weeklyRate?: number | null;
  monthlyRate?: number | null;
  replacementCost?: number | null;
  tags?: string[] | null;
  isActive?: boolean | null;
  owned: number;
  available: number;
  category?: { name: string; parentName?: string | null } | null;
  media?: { url: string | null; thumbnailUrl: string | null } | null;
}

/** All three rates set = complete pricing; some = incomplete; none = no mark (the old table's dot). */
export function pricingState(m: Pick<ModelSource, "dailyRate" | "weeklyRate" | "monthlyRate">): "complete" | "incomplete" | "none" {
  const n = [m.dailyRate, m.weeklyRate, m.monthlyRate].filter((r) => r != null).length;
  return n === 3 ? "complete" : n > 0 ? "incomplete" : "none";
}

/** The ROI cell: `214%`, `at least 214%` when the read cut the model's rollups, a dash when there is no capital to measure against. */
export function roiLabel(r: { roiPct: number | null; truncated: boolean } | undefined): string {
  if (!r || r.roiPct == null) return "—";
  return `${r.truncated ? "at least " : ""}${r.roiPct}%`;
}

/** Available prints red at 0 (nothing left to hire out), as the prototype does. */
export const isOutOfStock = (m: Pick<ModelSource, "available">) => m.available <= 0;

/** Category · maker · model number, less a maker or model number the name already says (`4061 Lav Mic`, not `… · 4061`). */
function modelSubtitle(m: ModelSource, category: string | null): string | undefined {
  const name = m.name.toLowerCase();
  const said = (part: string | null | undefined) => !!part && name.includes(part.toLowerCase());
  return [category, said(m.manufacturer) ? null : m.manufacturer, said(m.modelNumber) ? null : m.modelNumber].filter(Boolean).join(" · ") || undefined;
}

export function modelRowOf(m: ModelSource, menu?: ActionMenuSpec): LineRowData {
  const facts: Record<string, Fact> = {
    owned: { kind: "qty", value: m.owned },
    available: { kind: "qty", value: m.available, of: m.owned },
    dayRate: { kind: "money", amount: m.dailyRate ?? null },
    value: { kind: "money", amount: m.replacementCost ?? null },
    type: { kind: "text", label: m.assetType === "BULK" ? "Bulk" : "Serialised" },
  };
  if (m.tags?.length) facts.tags = { kind: "text", label: m.tags.join(", ") };
  const category = m.category ? (m.category.parentName ? `${m.category.parentName} → ${m.category.name}` : m.category.name) : null;
  return {
    id: m.id,
    kind: "gear",
    title: m.name,
    subtitle: modelSubtitle(m, category),
    // `rates incomplete`: some, but not all, of the day/week/month rates are set (an unpriced model has no mark).
    flags: pricingState(m) === "incomplete" ? [{ label: "rates incomplete", tone: "warning" }] : undefined,
    facts,
    menu,
    href: `/assets/models/${m.id}`,
  };
}

// ─── Export ──────────────────────────────────────────────────────────────

/**
 * The CSV of `Export this view` (every model matching the filters): the columns the table prints that are not
 * cost (rates are what the client pays), each cell through `toCsv`'s formula guard. Cost never leaves.
 */
export function modelsViewCsv(rows: ModelSource[]): string {
  const category = (m: ModelSource) => (m.category ? (m.category.parentName ? `${m.category.parentName} → ${m.category.name}` : m.category.name) : "");
  const money = (n: number | null | undefined) => (n == null ? "" : String(n));
  return toCsv(
    ["Name", "Category", "Manufacturer", "Model number", "Type", "Owned", "Available", "Day rate", "Week rate", "Month rate", "Tags", "Archived"],
    rows.map((m) => [m.name, category(m), m.manufacturer ?? "", m.modelNumber ?? "", m.assetType === "BULK" ? "Bulk" : "Serialised", String(m.owned), String(m.available), money(m.dailyRate), money(m.weeklyRate), money(m.monthlyRate), (m.tags ?? []).join("; "), m.isActive === false ? "yes" : ""]),
  );
}
