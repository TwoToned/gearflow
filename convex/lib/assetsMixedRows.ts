import type { Doc } from "../_generated/dataModel";
import { assetInSegment, type AssetSegmentKey, type TagAttention } from "./assetAttention";
import { compareValues, matchesSearch } from "./listQuery";
import { placeParentName } from "./placeShelf";

/**
 * The pure half of the Assets registry's MIXED table (`convex/assetsMixed.ts`): which serial units and bulk lines
 * belong in a view, in what order, and the shape each prints. Plain functions over already-read rows and the
 * catalog maps, so each stays a few branches and the read itself is just loading.
 */
export const MIXED_SORT_KEYS = ["assetTag", "model", "category", "serialNumber", "status", "condition", "location"] as const;

const A_STATUS_RANK: Record<string, number> = { AVAILABLE: 0, CHECKED_OUT: 1, IN_MAINTENANCE: 2, RETIRED: 3, LOST: 4, RESERVED: 5, SOLD: 6 };
const B_STATUS_RANK: Record<string, number> = { ACTIVE: 0, LOW_STOCK: 1, OUT_OF_STOCK: 2, RETIRED: 3 };
const A_CONDITION_RANK: Record<string, number> = { NEW: 0, GOOD: 1, FAIR: 2, POOR: 3, DAMAGED: 4 };

export interface MixedFilter {
  search?: string;
  statusIn?: string[];
  conditionIn?: string[];
  locationIdIn?: string[];
  categoryIdIn?: string[];
  tagsHasSome?: string[];
  modelIdIn?: string[];
}

export interface MixedCatalog {
  models: Map<string, Doc<"models">>;
  categories: Map<string, Doc<"categories">>;
  locations: Map<string, Doc<"locations">>;
}

export type MixedRow = { kind: "serialized"; doc: Doc<"assets"> } | { kind: "bulk"; doc: Doc<"bulkAssets"> };

const anyOf = (list: string[] | undefined, v: string | null | undefined) => !list || list.length === 0 || (v != null && list.includes(v));
const anyTag = (list: string[] | undefined, tags: string[] | null | undefined) => !list || list.length === 0 || (tags ?? []).some((t) => list.includes(t));

const categoryIdOf = (cat: MixedCatalog, modelId: string) => cat.models.get(modelId)?.categoryId;
const locationName = (cat: MixedCatalog, id: string | null | undefined) => (id ? cat.locations.get(id)?.name : undefined) ?? null;

/** The filters both kinds share (status, place, category, model, tags). */
function sharedMatch(f: MixedFilter, cat: MixedCatalog, r: { status: string; locationId?: string | null; modelId: string; tags?: string[] | null }): boolean {
  return (
    anyOf(f.statusIn, r.status) &&
    anyOf(f.locationIdIn, r.locationId) &&
    anyOf(f.categoryIdIn, categoryIdOf(cat, r.modelId)) &&
    anyOf(f.modelIdIn, r.modelId) &&
    anyTag(f.tagsHasSome, r.tags)
  );
}

export function serialMatches(a: Doc<"assets">, f: MixedFilter, cat: MixedCatalog, seg: { key: AssetSegmentKey; tags: TagAttention; now: number }): boolean {
  if (!sharedMatch(f, cat, { ...a, status: a.status ?? "AVAILABLE" }) || !anyOf(f.conditionIn, a.condition ?? "GOOD")) return false;
  if (!assetInSegment(a, seg.key, seg.tags, seg.now)) return false;
  return !f.search || matchesSearch([a.assetTag, a.serialNumber, a.customName, cat.models.get(a.modelId)?.name, locationName(cat, a.locationId)], f.search);
}

export function bulkMatches(b: Doc<"bulkAssets">, f: MixedFilter, cat: MixedCatalog): boolean {
  if (!sharedMatch(f, cat, { ...b, status: b.status ?? "ACTIVE" })) return false;
  return !f.search || matchesSearch([b.assetTag, cat.models.get(b.modelId)?.name, locationName(cat, b.locationId)], f.search);
}

type KeyFn = (r: MixedRow, cat: MixedCatalog) => unknown;

const SORT_KEY: Record<string, KeyFn> = {
  assetTag: (r) => r.doc.assetTag,
  model: (r, cat) => cat.models.get(r.doc.modelId)?.name,
  category: (r, cat) => cat.categories.get(categoryIdOf(cat, r.doc.modelId) ?? "")?.name ?? "",
  serialNumber: (r) => (r.kind === "serialized" ? r.doc.serialNumber : null),
  status: (r) => (r.kind === "serialized" ? A_STATUS_RANK[r.doc.status ?? "AVAILABLE"] : B_STATUS_RANK[r.doc.status ?? "ACTIVE"]),
  condition: (r) => (r.kind === "serialized" ? A_CONDITION_RANK[r.doc.condition ?? "GOOD"] : null),
  location: (r, cat) => locationName(cat, r.doc.locationId),
};

/** The sort key to use: the request when on the allow-list (no cost key is on it), else the tag. */
export function mixedSortKey(requested: string | undefined): string {
  return (MIXED_SORT_KEYS as readonly string[]).includes(requested ?? "") ? (requested as string) : "assetTag";
}

export function sortMixed(rows: MixedRow[], sortBy: string, dir: 1 | -1, cat: MixedCatalog): MixedRow[] {
  const key = SORT_KEY[sortBy] ?? SORT_KEY.assetTag;
  return [...rows].sort((x, y) => compareValues(key(x, cat), key(y, cat), dir));
}

interface Joined {
  model: unknown;
  location: Doc<"locations"> | null;
  locationParentName: string | null;
}

/** The model (with its category), place and shelf a row prints, shared by both kinds. */
export function joinRow(r: MixedRow, cat: MixedCatalog, redactModel: (m: Doc<"models">) => Record<string, unknown>): Joined {
  const model = cat.models.get(r.doc.modelId) ?? null;
  const category = model?.categoryId ? (cat.categories.get(model.categoryId) ?? null) : null;
  return {
    model: model ? { ...redactModel(model), category } : null,
    location: r.doc.locationId ? (cat.locations.get(r.doc.locationId) ?? null) : null,
    locationParentName: placeParentName(r.doc.locationId, cat.locations),
  };
}

/** A bulk line's printed fields (cost stripped by the caller's guard). */
export function bulkPrint(b: Doc<"bulkAssets">) {
  return {
    id: b.id,
    organizationId: b.organizationId,
    modelId: b.modelId,
    assetTag: b.assetTag,
    totalQuantity: b.totalQuantity ?? 0,
    availableQuantity: b.availableQuantity ?? 0,
    purchasePricePerUnit: b.purchasePricePerUnit ?? null,
  };
}
