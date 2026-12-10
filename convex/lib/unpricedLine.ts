import { isTextLine } from "./textLine";

/**
 * THE rule for "this row is unpriced" (UX sweep 25, owner ruling 2026-12-10: readiness matches Equipment). Pure, so
 * the Equipment tab (row word, category head, footer count, `Unpriced` filter) and the job's readiness check
 * (`projectReadiness.forProject`) read ONE definition and can never disagree about the same job.
 *
 * A row is unpriced when its price is BLANK (absent, never `$0`: a deliberate free line is priced) or the server forced
 * it to $0 when it was added under a price lock (`pricedUnderLock`). Never unpriced: a text line (words, no price), an
 * Internal row (never billed; the caller passes the EFFECTIVE verdict from `internalLine.ts`), a kit / accessory /
 * sub-hire child (priced through its parent) and a container line.
 */

export interface UnpricedLineFacts {
  type?: string | null;
  /** Effectively Internal (the inherited verdict), not just the row's own flag. */
  internal?: boolean | null;
  pricedUnderLock?: boolean | null;
  isKitChild?: boolean | null;
  isContainerLineItem?: boolean | null;
  unitPrice?: unknown;
}

export interface UnpricedGroupFacts {
  internal?: boolean | null;
  pricedUnderLock?: boolean | null;
  price?: unknown;
}

/** A blank price box (absent, null, `""`) is missing; any finite number, `0` included, is a price. */
export function priceOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function isUnpricedLine(line: UnpricedLineFacts): boolean {
  if (isTextLine(line) || line.internal) return false;
  if (line.pricedUnderLock) return true;
  return !line.isKitChild && !line.isContainerLineItem && priceOrNull(line.unitPrice) == null;
}

/** A Project Group is priced by its bundle `price`; its members are covered by it and never count on their own. */
export function isUnpricedGroup(group: UnpricedGroupFacts): boolean {
  if (group.internal) return false;
  return !!group.pricedUnderLock || priceOrNull(group.price) == null;
}

/**
 * Is this line counted on its own in a job's unpriced count? Only a row shown in its own right: not inside a Project
 * Group (the group is counted instead), not a kit / accessory / sub-hire child, not a cancelled merge tombstone and not
 * the synthetic parent line of a sub-hire group. The same rows the Equipment tab's loose buckets hold.
 */
export function countsOnItsOwn(line: {
  groupId?: string | null;
  isKitChild?: boolean | null;
  status?: string | null;
  subHireGroupId?: string | null;
}): boolean {
  if (line.groupId) return false;
  if (line.isKitChild) return false;
  if (line.status === "CANCELLED") return false;
  return line.subHireGroupId == null;
}
