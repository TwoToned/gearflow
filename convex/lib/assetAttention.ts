import type { QueryCtx } from "../_generated/server";
import { DEFAULT_DUE_SOON_DAYS, deriveTestTagState } from "./testTagListState";

/**
 * The Assets list's derived segments (UX unification §9b, D13): "Due for T&T" and
 * "Needs attention". Derived on read from rows that already exist (test-tag
 * schedules, condition, status); nothing here is stored.
 */

export const ASSET_SEGMENT_KEYS = ["all", "available", "on-jobs", "maintenance", "retired", "due", "attention"] as const;
export type AssetSegmentKey = (typeof ASSET_SEGMENT_KEYS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * An asset is "due" exactly when the Test & tag list says one of its items is Due or Overdue: the ONE rule,
 * `deriveTestTagState` at the T&T list's own horizon (`DEFAULT_DUE_SOON_DAYS`), so `Due for T&T n` on Assets and
 * `Due n` on Test & tag can never disagree. A never-tested item is due (it has no date to be overdue by).
 */
const DUE_HORIZON_MS = DEFAULT_DUE_SOON_DAYS * DAY_MS;
/** Upper bound on test-tag schedules read for the due set. */
export const DUE_READ_CAP = 2000;

const ATTENTION_CONDITIONS: readonly string[] = ["POOR", "DAMAGED"];

export function parseAssetSegment(raw: string | undefined): AssetSegmentKey {
  return ASSET_SEGMENT_KEYS.find((k) => k === raw) ?? "all";
}

/**
 * assetId -> earliest next T&T date of its Due / Overdue items (`Infinity` for one never tested: due, never overdue).
 * One indexed range read on `by_organizationId_nextDueDate` (org-scoped by the index, capped): the range holds every
 * item dated inside the horizon and every undated one (an absent date sorts first), and each is judged by
 * `deriveTestTagState`. A never-tested item that somehow carries a FUTURE date is outside the range.
 */
export async function dueAssetMap(
  ctx: QueryCtx,
  orgId: string,
  now: number,
  cap: number = DUE_READ_CAP,
): Promise<{ due: Map<string, number>; truncated: boolean; cap: number }> {
  // Inactive schedules are filtered BEFORE the cap, so they cannot use it up.
  // One extra row is read to know whether the cap was hit.
  const rows = await ctx.db
    .query("testTagAssets")
    .withIndex("by_organizationId_nextDueDate", (q) => q.eq("organizationId", orgId).lte("nextDueDate", now + DUE_HORIZON_MS))
    .filter((q) => q.neq(q.field("isActive"), false))
    .take(cap + 1);
  const truncated = rows.length > cap;
  const due = new Map<string, number>();
  for (const r of rows.slice(0, cap)) {
    if (!r.assetId) continue;
    const state = deriveTestTagState(r, now, DEFAULT_DUE_SOON_DAYS);
    if (state !== "DUE" && state !== "OVERDUE") continue;
    const at = r.nextDueDate ?? Number.POSITIVE_INFINITY;
    const prior = due.get(r.assetId);
    if (prior === undefined || at < prior) due.set(r.assetId, at);
  }
  return { due, truncated, cap };
}

interface SegmentRow {
  id: string;
  status?: string | null;
  condition?: string | null;
}

type SegmentTest = (r: SegmentRow, due: Map<string, number>, now: number) => boolean;

const statusIs = (...s: string[]) => (r: SegmentRow): boolean => s.includes(r.status ?? "AVAILABLE");

const SEGMENT_TESTS: Record<AssetSegmentKey, SegmentTest> = {
  all: () => true,
  available: statusIs("AVAILABLE"),
  "on-jobs": statusIs("CHECKED_OUT", "RESERVED"),
  maintenance: statusIs("IN_MAINTENANCE"),
  retired: statusIs("RETIRED"),
  due: (r, due) => due.has(r.id),
  attention: (r, due, now) =>
    ATTENTION_CONDITIONS.includes(r.condition ?? "GOOD") || statusIs("IN_MAINTENANCE")(r) || (due.get(r.id) ?? Infinity) < now,
};

/** Pure: does the asset belong in `segment`? `due` is `dueAssetMap`'s result. */
export function assetInSegment(r: SegmentRow, segment: AssetSegmentKey, due: Map<string, number>, now: number): boolean {
  return SEGMENT_TESTS[segment](r, due, now);
}

interface CountRow extends SegmentRow {
  isActive?: boolean | null;
}

/**
 * One number per segment for the strip: `retired` counts the retired (inactive) units, every other
 * key the active ones. Uses `assetInSegment`, so a count can never disagree with the list it opens.
 */
export function assetSegmentCounts(rows: readonly CountRow[], due: Map<string, number>, now: number): Record<AssetSegmentKey, number> {
  const counts = Object.fromEntries(ASSET_SEGMENT_KEYS.map((k) => [k, 0])) as Record<AssetSegmentKey, number>;
  for (const r of rows) {
    const active = r.isActive ?? true;
    for (const key of ASSET_SEGMENT_KEYS) {
      if ((key === "retired") === !active && assetInSegment(r, key, due, now)) counts[key] += 1;
    }
  }
  return counts;
}
