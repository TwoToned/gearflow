/**
 * The smart scanner's rules, PURE (no ctx) so `convex/smartScan.ts` (the one scan lookup), the offline
 * `scanIntake` prep commit and the browser all read ONE copy (src imports `convex/lib/*`).
 *
 * - `assetScanBlock` — why a serialised unit can't go out (status, test & tag, out on another job). The
 *   lookup offers a swap for it and the offline prep commit refuses it, so the camera and the replay can
 *   never disagree about whether a unit may be packed.
 * - `checkoutLineFor` — which line on the job a scanned model fills: the same rule the warehouse job page's
 *   lookup uses (`lookupAssetForScan`): this model, not a kit member row, first by sort order with room left.
 * - `nearestFirst` — the "Next up, nearest first" order: same place as the last scan, then the same parent
 *   place (the next shelf over), then by place name. Derived from `locationId` only, never stored.
 */
import { lineUnitCounts } from "./warehouseStage";

export type ScanBlockKind = "maintenance" | "lost" | "retired" | "sold" | "tt_failed" | "tt_overdue" | "out_elsewhere";
export type ScanBlock = { kind: ScanBlockKind; detail: string | null };

/** The fields of an `assets` row the block rule reads. */
export interface BlockAsset {
  status?: string | null;
}
/** The newest active `testTagAssets` row for the unit, if any. */
export interface BlockTestTag {
  status?: string | null;
  isActive?: boolean | null;
}

/**
 * Why this unit cannot be packed, or null. Order: physical status, then test & tag (AS/NZS 3760 —
 * the same FAILED / OVERDUE statuses `testTagAssets.listBlockedForCheckout` blocks), then a booking on an
 * overlapping job (`outElsewhere`, the job's words, from `findAssetConflict` or a unit out on another job).
 */
export function assetScanBlock(asset: BlockAsset, tt: BlockTestTag | null, outElsewhere: string | null): ScanBlock | null {
  switch (asset.status) {
    case "IN_MAINTENANCE": return { kind: "maintenance", detail: null };
    case "LOST": return { kind: "lost", detail: null };
    case "RETIRED": return { kind: "retired", detail: null };
    case "SOLD": return { kind: "sold", detail: null };
  }
  if (tt && tt.isActive !== false) {
    if (tt.status === "FAILED") return { kind: "tt_failed", detail: null };
    if (tt.status === "OVERDUE") return { kind: "tt_overdue", detail: null };
  }
  if (outElsewhere) return { kind: "out_elsewhere", detail: outElsewhere };
  return null;
}

/** The one sentence for a block (the card's headline detail, and the offline replay's refusal). */
export function scanBlockWords(b: ScanBlock): string {
  switch (b.kind) {
    case "maintenance": return "In maintenance. It stays off the job.";
    case "lost": return "Marked lost. It stays off the job.";
    case "retired": return "Retired. It stays off the job.";
    case "sold": return "Sold. It stays off the job.";
    case "tt_failed": return "Failed its test & tag. It can't go out until it passes.";
    case "tt_overdue": return "Test & tag is overdue. It can't go out until it is retested.";
    case "out_elsewhere": return `Booked on ${b.detail ?? "another job"} for these dates.`;
  }
}

/** The subset of a `projectLineItems` row the line rules read. */
export interface ScanLine {
  id: string;
  modelId?: string | null;
  kitId?: string | null;
  isKitChild?: boolean | null;
  childKind?: string | null;
  parentLineItemId?: string | null;
  isContainerLineItem?: boolean | null;
  type?: string | null;
  status?: string | null;
  quantity?: number | null;
  assignedQuantity?: number | null;
  sortOrder?: number | null;
  packedQuantity?: number | null;
  checkedOutQuantity?: number | null;
  returnedQuantity?: number | null;
  prepStatus?: string | null;
  plannedContainerId?: string | null;
}

/**
 * The line a scanned unit of `modelId` fills (serialised: one with room for another unit; bulk: the first
 * line of the model). Never a kit member row (a kit member is scanned with its kit) or a cancelled line.
 */
export function checkoutLineFor<L extends ScanLine>(lines: readonly L[], modelId: string, kind: "serialized" | "bulk"): L | null {
  const candidates = lines
    .filter((l) => l.modelId === modelId && !l.isKitChild && l.status !== "CANCELLED")
    .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0));
  if (kind === "bulk") return candidates[0] ?? null;
  return candidates.find((l) => (l.assignedQuantity ?? 0) < (l.quantity ?? 0)) ?? null;
}

/** How many of a line are still to pick (ordered minus packed, out and back). */
export function leftToPick(line: ScanLine): number {
  const c = lineUnitCounts(line);
  return Math.max(0, c.qty - c.packed - c.out - c.back);
}

/** How many of a line are done (packed, out or back), capped at its quantity. */
export function doneOf(line: ScanLine): number {
  const c = lineUnitCounts(line);
  return Math.min(c.qty, c.packed + c.out + c.back);
}

export interface Place {
  id: string;
  name: string;
  parentId?: string | null;
}

/**
 * Sort rows by how near their place is to `here`: the same place, then a sibling (same parent, the next shelf
 * over), then everything else by place name; a row with no place last. Stable within a tier.
 */
export function nearestFirst<R extends { locationId: string | null }>(
  rows: readonly R[], here: string | null, places: ReadonlyMap<string, Place>,
): R[] {
  const hereParent = here ? places.get(here)?.parentId ?? null : null;
  const tier = (r: R) => {
    if (!r.locationId) return 3;
    if (here && r.locationId === here) return 0;
    if (hereParent && places.get(r.locationId)?.parentId === hereParent) return 1;
    return 2;
  };
  const name = (r: R) => (r.locationId ? places.get(r.locationId)?.name ?? "" : "");
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => tier(a.r) - tier(b.r) || name(a.r).localeCompare(name(b.r)) || a.i - b.i)
    .map((x) => x.r);
}

/** A place's printed name: `Warehouse A / B2` when it sits inside another, else its own name. */
export function placeLabel(locationId: string | null | undefined, places: ReadonlyMap<string, Place>): string | null {
  if (!locationId) return null;
  const p = places.get(locationId);
  if (!p) return null;
  const parent = p.parentId ? places.get(p.parentId) : undefined;
  return parent ? `${parent.name} / ${p.name}` : p.name;
}

/** The most common non-empty value, or null (where most of a model's free units live). */
export function mostCommon(values: readonly (string | null | undefined)[]): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  for (const v of values) {
    if (!v) continue;
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (best === null || n > (counts.get(best) ?? 0)) best = v;
  }
  return best;
}

interface AccessoryLine { childKind?: string | null; parentLineItemId?: string | null; status?: string | null; quantity?: number | null }

/** Live ACCESSORY child lines grouped under their parent line's id (a kit's extras sit under the kit line), bounded. */
export function accessoriesByParent<L extends AccessoryLine>(lines: readonly L[], cap: number): Map<string, L[]> {
  const by = new Map<string, L[]>();
  const live = lines.filter((l) => l.childKind === "ACCESSORY" && l.parentLineItemId && l.status !== "CANCELLED" && (l.quantity ?? 0) > 0);
  for (const l of live.slice(0, cap)) by.set(l.parentLineItemId!, [...(by.get(l.parentLineItemId!) ?? []), l]);
  return by;
}
