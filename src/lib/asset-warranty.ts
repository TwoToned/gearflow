import { formatDate } from "@/lib/formatters";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The asset page's Warranty line: `to 5 Jan 2027` while it runs (through its last day), `expired 1 Jan 2000` once
 * it has ended. `to <a past date>` read as cover the unit no longer has. Pure: `now` is the page's stable clock.
 */
export function warrantyText(expiry: Date, now: number): string {
  const endsAfterToday = expiry.getTime() + DAY_MS > now;
  return `${endsAfterToday ? "to" : "expired"} ${formatDate(expiry)}`;
}
