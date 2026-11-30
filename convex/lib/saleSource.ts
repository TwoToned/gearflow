/**
 * Sale source switch (BK-E3): the pure rules for moving a SALE line from the new-stock pool to the rental fleet.
 *
 * Owner decision 2026-12-01: the source may be switched ONLY BEFORE THE LINE IS PREPPED. Once a packer has picked the
 * line (`salePickedAt`), or any unit of it is prepped / packed / out / back, the stock has a physical story and the
 * switch is refused. One predicate, here; the write, its Undo and the menu builder (via the row's own facts) read it.
 */

const STARTED_STATUSES = new Set(["PREPPED", "CHECKED_OUT", "RETURNED"]);

interface PrepFacts {
  status?: string | null;
  prepStatus?: string | null;
  containerId?: string | null;
}

/** One row (a line or one of its units) has moved past "confirmed, nothing done". */
function rowStarted(r: PrepFacts): boolean {
  if (r.status && STARTED_STATUSES.has(r.status)) return true;
  if (r.prepStatus && r.prepStatus !== "PENDING") return true;
  return !!r.containerId;
}

/** True when the sale line (or any of its units) has been picked, prepped, packed, sent out or returned. */
export function saleLineHasPrepProgress(
  line: PrepFacts & { salePickedAt?: number | null; checkedOutQuantity?: number | null; returnedQuantity?: number | null },
  units: readonly PrepFacts[],
): boolean {
  if (line.salePickedAt != null) return true;
  if ((line.checkedOutQuantity ?? 0) > 0 || (line.returnedQuantity ?? 0) > 0) return true;
  return rowStarted(line) || units.some(rowStarted);
}

/** The same test for any line (a kit member's per-job edit reads it): picked, prepped, packed, out or back. */
export const lineHasPrepProgress = saleLineHasPrepProgress;
