/**
 * The words around Home's overdue-returns number (D85; one gear rule, 2026-12-08).
 * The number is JOBS with gear out past their end, whatever their status
 * (`convex/lib/overdueReturns.ts`). A job whose status says it is finished
 * (Completed, Invoiced, Returned, Cancelled) is named, so a closed job with gear
 * still out is never a silent count: the tile's sub-line and the Needs attention
 * line read these.
 */

/** `3 on closed jobs`, or nothing when none are closed. */
export function overdueClosedWords(closed: number | undefined): string | undefined {
  if (!closed || closed <= 0) return undefined;
  return `${closed} on closed job${closed === 1 ? "" : "s"}`;
}

/** The tile's sub-line: `all back`, or `12 items to chase · 3 on closed jobs`. */
export function overdueTileSub(s: { jobs: number; lines: number; closed?: number }): string {
  if (s.jobs <= 0) return "all back";
  const items = `${s.lines} item${s.lines === 1 ? "" : "s"} to chase`;
  return [items, overdueClosedWords(s.closed)].filter(Boolean).join(" · ");
}
