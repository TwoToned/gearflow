/**
 * Pure date maths for moving a service's schedule (UX Phase 5, "linked
 * re-timing"). Service dates are UTC-midnight epoch-ms days, so a move by whole
 * days is plain addition; clock times (`startTime` / `endTime` / `scheduledTime`)
 * are strings and never change. The crew-assignment + shift re-sync that must
 * follow a changed schedule lives in `projectServicesWrites.ts`
 * (`syncServiceCrewSchedule`) and is shared by `updateServiceNative` and
 * `shiftScheduleNative`; this file is only the arithmetic and the caps.
 */

export const DAY_MS = 86_400_000;
/** A shift of more than a year is a typo, not a re-timing. */
export const MAX_SHIFT_DAYS = 366;
/** Distinct offsets in one call: load in and load out, with headroom. */
export const MAX_SHIFT_GROUPS = 4;
/** Services moved in one call (a job rarely has more than a few dozen). */
export const MAX_SHIFT_SERVICES = 200;

/** `ms` moved by `offsetDays` whole days; undefined stays undefined. */
export function shiftDay(ms: number | undefined, offsetDays: number): number | undefined {
  return ms == null ? undefined : ms + offsetDays * DAY_MS;
}

/** The crew-assignment phase a service of this type staffs. One definition for the
 *  service write path and the Logistics "Pick crew" sheet (src imports it). */
export function serviceTypeToPhase(type: string): string {
  switch (type) {
    case "DELIVERY": return "DELIVERY";
    case "PICKUP": return "PICKUP";
    case "CLIENT_PICKUP": return "HANDOVER";
    case "CLIENT_DROPOFF": return "RETURN";
    case "BUMP_IN": return "BUMP_IN";
    case "BUMP_OUT": return "BUMP_OUT";
    case "LABOUR": return "EVENT";
    default: return "FULL_DURATION"; // MISC
  }
}

/** A crew call's clock times on a service: its work window, or for a DELIVERY / PICKUP with
 *  no window, `scheduledTime` → +1 hr. One definition for the service write path and
 *  `crewAssignmentsWrites.createManyNative` (adding crew to a service). */
export function deriveCrewTimes(
  startTime: string | undefined,
  endTime: string | undefined,
  scheduledTime: string | undefined,
  type: string,
): { crewStart: string | null; crewEnd: string | null } {
  if (startTime) return { crewStart: startTime, crewEnd: endTime || null };
  if ((type === "DELIVERY" || type === "PICKUP") && scheduledTime) {
    const [h, m] = scheduledTime.split(":").map(Number);
    const endH = (h + 1) % 24;
    const padded = `${String(endH).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    return { crewStart: scheduledTime, crewEnd: padded };
  }
  return { crewStart: null, crewEnd: null };
}
