import { buildInternalIndex, type InternalIndex } from "../../convex/lib/internalLine";
import { marginFromStored } from "../../convex/lib/margin";

/**
 * Pure diff logic for the #792 Versions/compare UI — snapshot↔current or
 * snapshot↔snapshot. Kept framework-free so it's unit-testable without
 * rendering the panel. "Current" is passed in the SAME entry shape as a
 * snapshot's entries (entityType/entityId/data) so both comparisons share
 * one code path.
 */

/** #1080/#1101 widened (kept in lockstep with `convex/lib/projectSnapshots.ts`'s
 *  `SnapshotEntityType`, R-3.1) — `priceField`/`label` below both have generic
 *  fallbacks, so the four new types participate in the diff automatically
 *  (generic label, no price column) rather than needing dedicated cases. */
export type SnapshotEntityType =
  | "project"
  | "category"
  | "group"
  | "lineItem"
  | "service"
  | "crewAssignment"
  | "subHire"
  | "subHireItem"
  | "subHireGroup"
  | "categorySlot";

export interface SnapshotEntryLike {
  entityType: SnapshotEntityType;
  entityId: string;
  data: Record<string, unknown>;
}

export type DiffStatus = "added" | "removed" | "changed";

export interface DiffRow {
  entityType: SnapshotEntityType;
  entityId: string;
  status: DiffStatus;
  label: string;
  beforePrice: number | null;
  afterPrice: number | null;
}

/** The one price-bearing field per entity type used for the row's before/after
 *  display (mirrors the #791 locked-field tables — the fields that actually
 *  move the project's totals). */
function priceField(entityType: SnapshotEntityType): string | null {
  switch (entityType) {
    case "group": return "price";
    case "lineItem": return "unitPrice";
    case "service": return "costTotal";
    default: return null;
  }
}

function label(entityType: SnapshotEntityType, data: Record<string, unknown>): string {
  const name =
    (data.title as string | undefined) ??
    (data.description as string | undefined) ??
    (data.name as string | undefined) ??
    (data.crewMemberId as string | undefined);
  return name || entityType;
}

/**
 * Fields that never make a row "changed": bookkeeping (`updatedAt`/`createdAt`; _id/_creationTime are
 * stripped at capture) and values DERIVED from other rows. Revenue allocation and a group's suggested
 * price are recomputed whenever anything else on the job moves, and `sortOrder` is a raw position that
 * shifts when a line is added above (the order of what prints is unchanged). Counting them made a job
 * "no longer match" its quote after a change the client's document never shows.
 */
const NOT_A_CHANGE: ReadonlySet<string> = new Set([
  "updatedAt",
  "createdAt",
  "sortOrder",
  "allocatedRevenue",
  "allocationBasis",
  "suggestedPrice",
]);

/** True when the two entries' comparison-relevant fields differ. */
function hasChanged(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of NOT_A_CHANGE) keys.delete(k);
  for (const k of keys) {
    if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) return true;
  }
  return false;
}

type Row = { id: string } & Record<string, unknown>;
const rowsOf = (entries: SnapshotEntryLike[], type: SnapshotEntityType): Row[] =>
  entries.filter((e) => e.entityType === type).map((e) => ({ ...e.data, id: e.entityId }));

/** The internal verdicts of one side's rows, through the ONE predicate (`convex/lib/internalLine.ts`). */
function internalIndexOf(entries: SnapshotEntryLike[]): InternalIndex {
  return buildInternalIndex(rowsOf(entries, "lineItem"), rowsOf(entries, "group"), rowsOf(entries, "category"));
}

function isInternalEntry(e: SnapshotEntryLike, index: InternalIndex): boolean {
  if (e.entityType === "lineItem") return index.line(e.entityId).internal;
  if (e.entityType === "group") return index.group(e.entityId).internal;
  if (e.entityType === "category") return index.category(e.entityId);
  return false;
}

/** Diff `before` against `after` (both entry lists in the same shape). Only
 *  categories/groups/lineItems/services/crewAssignments participate — the
 *  single "project" entry is surfaced separately (financial totals delta).
 *  Every consumer compares a SENT quote with the job now, so Internal gear (never quoted, never on the
 *  client's document) is left out: a row that is Internal on every side it exists on is not a change,
 *  while a quoted line that became Internal (it leaves the document) still is. */
export function diffSnapshotEntries(before: SnapshotEntryLike[], after: SnapshotEntryLike[]): DiffRow[] {
  const beforeInternal = internalIndexOf(before);
  const afterInternal = internalIndexOf(after);
  const keyed = (entries: SnapshotEntryLike[]) =>
    new Map(entries.filter((e) => e.entityType !== "project").map((e) => [`${e.entityType}:${e.entityId}`, e]));
  const beforeMap = keyed(before);
  const afterMap = keyed(after);
  const internalThroughout = (key: string): boolean => {
    const b = beforeMap.get(key);
    const a = afterMap.get(key);
    return (!b || isInternalEntry(b, beforeInternal)) && (!a || isInternalEntry(a, afterInternal));
  };
  const rows: DiffRow[] = [];

  for (const [key, entry] of afterMap) {
    if (internalThroughout(key)) continue;
    const prior = beforeMap.get(key);
    const field = priceField(entry.entityType);
    const afterPrice = field ? Number(entry.data[field] ?? 0) : null;
    if (!prior) {
      rows.push({ entityType: entry.entityType, entityId: entry.entityId, status: "added", label: label(entry.entityType, entry.data), beforePrice: null, afterPrice });
      continue;
    }
    if (hasChanged(prior.data, entry.data)) {
      const beforePrice = field ? Number(prior.data[field] ?? 0) : null;
      rows.push({ entityType: entry.entityType, entityId: entry.entityId, status: "changed", label: label(entry.entityType, entry.data), beforePrice, afterPrice });
    }
  }
  for (const [key, entry] of beforeMap) {
    if (!afterMap.has(key) && !internalThroughout(key)) {
      const field = priceField(entry.entityType);
      const beforePrice = field ? Number(entry.data[field] ?? 0) : null;
      rows.push({ entityType: entry.entityType, entityId: entry.entityId, status: "removed", label: label(entry.entityType, entry.data), beforePrice, afterPrice: null });
    }
  }

  return rows;
}

export interface FinancialTotals {
  subtotal: number;
  total: number;
  /** Null when the read left it out: the margin is JOB cost, absent for a caller who fails the job-cost rule (`canSeeJobCost`: invoice:read, not a noFinancials key) — never a $0. */
  margin: number | null;
}

export function projectTotalsFromEntry(entry: SnapshotEntryLike | undefined): FinancialTotals | null {
  if (!entry || entry.entityType !== "project") return null;
  return {
    subtotal: Number(entry.data.subtotal ?? 0),
    total: Number(entry.data.total ?? 0),
    // A snapshot's STORED `margin` is whatever the formula was when it was taken (before the
    // GST fix it was `total - costs`). History is never rewritten, so the margin is DERIVED
    // from that snapshot's own buckets through the ONE formula, never read from `margin`.
    // Absent when the read left the job cost out (`margin` absent) or the buckets are missing.
    margin: entry.data.margin == null ? null : marginFromStored(entry.data),
  };
}
