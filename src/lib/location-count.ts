/**
 * A location count (owner decision 2026-12-01: a SIMPLE count). The count is CLIENT state: nothing is stored, the activity
 * log is the record. Scan or tick what is on the shelf; this module sorts the result into what was found, what is Missing
 * (expected here, not seen) and what is Unexpected (seen, recorded elsewhere). Pure, so the sorting is tested without a dialog.
 *
 * A discrepancy resolved by an existing write leaves its list: `Move here` makes the unit part of what is here (it counts as
 * found), `Report missing` takes the unit out of Missing. Each is undone by its own write's Undo, which puts it back.
 */
export interface CountUnit {
  id: string;
  tag: string;
  name: string;
  binId: string | null;
  binName: string | null;
}

export interface SeenUnit extends CountUnit {
  /** Where the unit is recorded now (`Warehouse B / C3`), or null when it has no home. */
  recordedIn: string | null;
}

export interface CountState {
  expected: readonly CountUnit[];
  /** Ticked on the shelf by hand. */
  ticked: ReadonlySet<string>;
  /** Scanned (any tagged unit, expected or not). */
  scanned: ReadonlyMap<string, SeenUnit>;
  /** Unexpected units moved here since (they are now part of what is here). */
  moved: ReadonlyMap<string, SeenUnit>;
  /** Missing units already reported. */
  reported: ReadonlySet<string>;
}

export interface CountResult {
  /** Expected and seen, plus unexpected ones moved here. */
  found: CountUnit[];
  /** Expected, not seen, not yet reported. */
  missing: CountUnit[];
  /** Seen, not expected, not yet moved here. */
  unexpected: SeenUnit[];
  reported: number;
  /** `n of m seen`: seen counts only expected units. */
  seen: number;
  total: number;
}

export function emptyCount(expected: readonly CountUnit[]): CountState {
  return { expected, ticked: new Set(), scanned: new Map(), moved: new Map(), reported: new Set() };
}

const byTag = (a: { tag: string }, b: { tag: string }) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0);

export function tally(s: CountState): CountResult {
  const expectedIds = new Set(s.expected.map((u) => u.id));
  const isSeen = (id: string) => s.ticked.has(id) || s.scanned.has(id);
  const found = [...s.expected.filter((u) => isSeen(u.id)), ...[...s.moved.values()].filter((u) => !expectedIds.has(u.id))].sort(byTag);
  const missing = s.expected.filter((u) => !isSeen(u.id) && !s.reported.has(u.id)).sort(byTag);
  const unexpected = [...s.scanned.values()].filter((u) => !expectedIds.has(u.id) && !s.moved.has(u.id)).sort(byTag);
  return { found, missing, unexpected, reported: [...s.reported].filter((id) => expectedIds.has(id) && !isSeen(id)).length, seen: s.expected.filter((u) => isSeen(u.id)).length, total: s.expected.length };
}

/** The expected units grouped by bin (`null` = stored directly in the place), bins in name order, the place's own first. */
export function groupByBin(units: readonly CountUnit[]): { binId: string | null; binName: string | null; units: CountUnit[] }[] {
  const groups = new Map<string | null, { binId: string | null; binName: string | null; units: CountUnit[] }>();
  for (const u of units) {
    const g = groups.get(u.binId) ?? { binId: u.binId, binName: u.binName, units: [] };
    g.units.push(u);
    groups.set(u.binId, g);
  }
  return [...groups.values()].sort((a, b) => (a.binId === null ? -1 : b.binId === null ? 1 : (a.binName ?? "").localeCompare(b.binName ?? "")));
}

/** The immutable updates the dialog makes (one place, so the reducer cannot drift from `tally`). */
export const countOps = {
  toggleTick: (s: CountState, id: string): CountState => {
    const ticked = new Set(s.ticked);
    if (ticked.has(id)) ticked.delete(id); else ticked.add(id);
    return { ...s, ticked };
  },
  tickAll: (s: CountState, ids: readonly string[]): CountState => ({ ...s, ticked: new Set([...s.ticked, ...ids]) }),
  scan: (s: CountState, u: SeenUnit): CountState => ({ ...s, scanned: new Map(s.scanned).set(u.id, u) }),
  moved: (s: CountState, u: SeenUnit): CountState => ({ ...s, moved: new Map(s.moved).set(u.id, u) }),
  unmoved: (s: CountState, id: string): CountState => {
    const moved = new Map(s.moved);
    moved.delete(id);
    return { ...s, moved };
  },
  reported: (s: CountState, id: string): CountState => ({ ...s, reported: new Set(s.reported).add(id) }),
  unreported: (s: CountState, id: string): CountState => {
    const reported = new Set(s.reported);
    reported.delete(id);
    return { ...s, reported };
  },
};
