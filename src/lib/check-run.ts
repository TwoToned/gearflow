/**
 * The scanner's check run (docs/designs/scanner-run-mode.md §4): the held checks done one item at a time, in the
 * scanner's panel. Pure reorderings of the page's ONE check queue, so `Skip for now`, a scan that jumps to the item in
 * your hand and `Back to scanning` never write anything and never lose a queued check.
 */

/** What identifies a queued check: its line and (for a serial) its unit. */
export interface CheckRunItem {
  lineItemId: string;
  assetId: string;
  context: "PREP" | "RETURN";
  kitQueueKitId?: string;
  fromDeprep?: boolean;
}

/** `Skip for now`: the current item goes to the back; the next one is shown. Unchanged with one item left. */
export function skipCurrent<T>(queue: readonly T[], index: number): T[] {
  if (index < 0 || index >= queue.length - 1) return [...queue];
  return [...queue.slice(0, index), ...queue.slice(index + 1), queue[index]];
}

/**
 * A scan during a check run: the queued item it names (not yet checked) becomes the current one, or null when the
 * scan is not in the run. A serial matches by its unit; a line with no unit by the line (the first one waiting).
 */
export function jumpTo<T extends CheckRunItem>(
  queue: readonly T[], index: number, target: { lineItemId: string; assetId?: string | null },
): T[] | null {
  const at = queue.findIndex((q, i) =>
    i >= index && q.lineItemId === target.lineItemId && (!target.assetId || !q.assetId || q.assetId === target.assetId));
  if (at < 0) return null;
  if (at === index) return [...queue];
  return [...queue.slice(0, index), queue[at], ...queue.slice(index, at), ...queue.slice(at + 1)];
}

/**
 * Whether `Back to scanning` can hand an item back to the held list: only a plain To pick check (a kit's, a de-prep's or
 * a return's is finished as one flow, so leaving it is today's Cancel).
 */
export const canHandBack = (item: CheckRunItem) => item.context === "PREP" && !item.kitQueueKitId && !item.fromDeprep;

/** The items still to check from `index` on (the current one included). */
export const stillToCheck = <T>(queue: readonly T[], index: number): T[] => queue.slice(Math.max(0, index));
