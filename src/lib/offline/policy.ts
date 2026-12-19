/**
 * Offline warehouse mode: what the device keeps and for how long (FEATUREDOCS/87, spec "Feature: offline
 * warehouse mode"). The numbers are the owner's suggested defaults (desktop spec, open question 5): jobs from
 * 7 days back to 30 days ahead, and local data locks after 7 days without a sign-in online.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const OFFLINE_DAYS_BACK = 7;
const OFFLINE_DAYS_AHEAD = 30;
const OFFLINE_MAX_AGE_DAYS = 7;
/** At most this many jobs are kept on the device, nearest start first. */
export const OFFLINE_MAX_JOBS = 60;

type DateLike = number | string | Date | null | undefined;

function toMs(d: DateLike): number | null {
  if (d === null || d === undefined || d === "") return null;
  const ms = d instanceof Date ? d.getTime() : typeof d === "number" ? d : Date.parse(d);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A job belongs on the device when its window overlaps today − 7 days … today + 30 days. A job with no dates
 * at all is kept (the warehouse pipeline still shows it); one with only a start or only an end uses that day
 * for both ends.
 */
export function inSyncWindow(start: DateLike, end: DateLike, now: number): boolean {
  const s = toMs(start) ?? toMs(end);
  const e = toMs(end) ?? toMs(start);
  if (s === null || e === null) return true;
  return e >= now - OFFLINE_DAYS_BACK * DAY_MS && s <= now + OFFLINE_DAYS_AHEAD * DAY_MS;
}

/** Local data is locked once the last online sign-in is older than the maximum offline age. */
export function isOfflineLocked(lastOnlineAt: number | null, now: number): boolean {
  return lastOnlineAt === null || now - lastOnlineAt > OFFLINE_MAX_AGE_DAYS * DAY_MS;
}

export function startMs(d: DateLike): number {
  return toMs(d) ?? Number.MAX_SAFE_INTEGER;
}
