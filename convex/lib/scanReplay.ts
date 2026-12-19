/**
 * What a saved (offline) warehouse scan meets when it is sent (FEATUREDOCS/87, "When offline and online
 * clash"). A scan saved with no signal may arrive after someone else did the same job online. The server
 * stays the authority and nothing is overwritten:
 *
 * - `already`: the unit is already where the scan would put it (checked out, packed, or checked in with the
 *   SAME condition). The scan is confirmed with no second write, and says who did it.
 * - `conflict`: the unit was checked in online with a DIFFERENT condition. The first check-in stands; the scan
 *   is held with both conditions so a person decides (discard it, or fix the condition on the job).
 * - `clear`: nothing clashes; the scan goes through the normal write, where every gate runs again (a moved
 *   version, a unit in maintenance or on another job is refused there in the server's own words).
 */

export type ReplayOperation = "deploy" | "return" | "prep";
export type ReplayCondition = "GOOD" | "DAMAGED" | "MISSING";

export interface ReplayUnit {
  status: string | null;
  prepStatus: string | null;
  returnCondition: ReplayCondition | null;
  /** Who moved it last, in the direction that matters (checked out by / checked in by). */
  byName: string | null;
  at: number | null;
}

export type ReplayFinding =
  | { kind: "clear" }
  | { kind: "already"; words: string; at: number | null }
  | { kind: "conflict"; words: string; at: number | null };

const CONDITION_WORDS: Record<ReplayCondition, string> = { GOOD: "Good", DAMAGED: "Damaged", MISSING: "Missing" };

const by = (u: ReplayUnit) => (u.byName ? ` by ${u.byName}` : "");

function returnFinding(u: ReplayUnit, condition: ReplayCondition): ReplayFinding {
  if (u.status !== "RETURNED") return { kind: "clear" };
  const online = u.returnCondition ?? "GOOD";
  if (online === condition) return { kind: "already", words: `Already checked in${by(u)}`, at: u.at };
  return {
    kind: "conflict",
    words: `Checked in online as ${CONDITION_WORDS[online]}${by(u)}. This scan says ${CONDITION_WORDS[condition]}.`,
    at: u.at,
  };
}

export function classifyReplay(op: ReplayOperation, condition: ReplayCondition, unit: ReplayUnit | null): ReplayFinding {
  if (!unit) return { kind: "clear" };
  if (op === "deploy") return unit.status === "CHECKED_OUT" ? { kind: "already", words: `Already checked out${by(unit)}`, at: unit.at } : { kind: "clear" };
  if (op === "prep") return unit.prepStatus === "PACKED" ? { kind: "already", words: "Already packed", at: null } : { kind: "clear" };
  return returnFinding(unit, condition);
}
