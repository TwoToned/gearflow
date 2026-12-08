/**
 * "Charge as extra" — a member of a Project Group that bills ON TOP of the group's bundle.
 *
 * A priced Project Group's flat price is the WHOLE charge for everything inside it, so a member's own
 * `lineTotal` never reaches revenue. `projectLineItems.chargeAsExtra` (BK-E4, owner decision 2026-12-01)
 * is the ONE way a member opts out of that: it keeps its own price and bills as an extra line beside the
 * bundle. Absent = included in the bundle (every pre-existing row, no backfill; `false` is stored as an
 * ABSENT field so "off" has one representation).
 *
 * ONE derived rule, ONE home. Nothing stores the extra's amount: it is the line's own `lineTotal`, and
 * every consumer asks THIS predicate whether it counts:
 *   - `recalcProjectTotals` (group revenue + the tax contributions),
 *   - revenue allocation / ROI (`allocation.ts`),
 *   - the finance snapshot behind quote/invoice rows (`financeSnapshot.ts`),
 *   - the Equipment tab's category subtotal (`equipment-summary.ts`, importing this pure module).
 *
 * Pure and ctx-free so `src/` can import it directly: a second hand-maintained copy of "does this member
 * bill on its own" is exactly how a quote and a total would come to disagree.
 *
 * A custom item in an UNPRICED group has always billed on its own (the group is then only an organiser);
 * that stays, so it is an extra there without the flag. A sub-hire line placed in a group bills through its
 * own bucket (`subHireGroupedRevenue`), so it is never counted here (no double count).
 */

import { isTextLine } from "./textLine";

type ExtraCandidate = {
  type?: string | null;
  groupId?: string | null;
  subHireId?: string | null;
  isOptional?: boolean | null;
  isKitChild?: boolean | null;
  isContainerLineItem?: boolean | null;
  kitId?: string | null;
  status?: string | null;
  isCustomItem?: boolean | null;
  chargeAsExtra?: boolean | null;
  internal?: boolean | null;
};

/** `internal` is the caller's effective verdict (an index it already holds); the line's own flag always counts. */
export interface ExtraOpts {
  internal?: boolean;
}

/** Strict: anything that is not exactly `true` is "included in the bundle", so a truthy non-boolean can't bill. */
export const isChargeAsExtraFlag = (value: unknown): boolean => value === true;

/**
 * Can this line be given the flag at all? A group member that is not a kit (parent or member), a sub-hire line
 * or a container row: those bill (or don't) by their own rules, and a flag on one would either double-count
 * or print a container nobody can price.
 */
export function canChargeAsExtra(line: ExtraCandidate, opts?: ExtraOpts): boolean {
  return (
    // Internal gear is never billed, so it can never bill as an extra.
    !opts?.internal &&
    line.internal !== true &&
    line.groupId != null &&
    // A text line is words, never money (convex/lib/textLine.ts).
    !isTextLine(line) &&
    line.subHireId == null &&
    !line.isKitChild &&
    !line.isContainerLineItem &&
    !line.kitId &&
    line.status !== "CANCELLED"
  );
}

/**
 * Does this GROUPED line bill its own `lineTotal` as an extra beside (or, for an unpriced group, instead of)
 * the group's bundle? `groupPriced` is `bundlePrice > 0`, the same test everything else uses.
 */
export function billsAsGroupExtra(line: ExtraCandidate, groupPriced: boolean, opts?: ExtraOpts): boolean {
  if (!isExtraEligible(line, opts)) return false;
  if (isChargeAsExtraFlag(line.chargeAsExtra)) return true;
  return !groupPriced && line.isCustomItem === true;
}

/** The structural half of `billsAsGroupExtra`: a grouped, non-Internal, non-text, non-optional, non-child live line. */
function isExtraEligible(line: ExtraCandidate, opts?: ExtraOpts): boolean {
  if (opts?.internal || line.internal === true) return false;
  if (line.groupId == null || line.subHireId != null || isTextLine(line)) return false;
  return !(line.isOptional || line.isKitChild || line.status === "CANCELLED");
}
