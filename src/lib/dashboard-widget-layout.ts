/**
 * How a Home widget lays its own rows out, by the width the user gave it on the
 * 12-column board (UX mockup fidelity H6 / H7). Pure, so the thresholds are one
 * decision and testable: the prototype's `.acts` is 3 / 2 / 1 columns at
 * 9+ / 6-8 / under 6 wide, and `.na` (Needs attention) is two columns from 6.
 */
export function activityColumns(boardColumns: number): 1 | 2 | 3 {
  if (boardColumns >= 9) return 3;
  if (boardColumns >= 6) return 2;
  return 1;
}

export function needsAttentionColumns(boardColumns: number): 1 | 2 {
  return boardColumns >= 6 ? 2 : 1;
}

/** A hairline sits above every row except those in the first grid row. */
export function hasTopRule(index: number, columns: number): boolean {
  return index >= columns;
}
