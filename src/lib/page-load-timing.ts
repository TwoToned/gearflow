/**
 * Pure helpers for the `page_load` event (FEATUREDOCS/61, "Page load timing").
 * The browser wiring lives in src/hooks/use-page-load-timing.ts; everything here
 * is deterministic so it can be unit-tested without a DOM.
 */

/** How the page was reached. */
export type PageLoadKind = "hard" | "reload" | "soft" | "back_forward";

/** A tap older than this before a route change didn't cause it (a redirect or a timer did). */
export const TAP_WINDOW_MS = 10_000;
/** A popstate this recent before a route change means Back/Forward caused it. */
export const POPSTATE_WINDOW_MS = 1_500;
/** Stop waiting for skeletons to clear after this long; report `timed_out`. */
export const READY_TIMEOUT_MS = 20_000;

/**
 * Route pattern for grouping: id-like path segments become `:id`, so
 * `/projects/jd7f…` and `/projects/k2a9…` land in one `/projects/:id` row.
 * Matches Convex ids (32 chars), cuids, uuids and plain numbers. Short words
 * (`/settings/billing`) are left alone.
 */
export function routeTemplate(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] || "/";
  const out = path
    .split("/")
    .map((seg) => (isIdSegment(seg) ? ":id" : seg))
    .join("/");
  return out.length > 1 && out.endsWith("/") ? out.slice(0, -1) : out;
}

function isIdSegment(seg: string): boolean {
  if (!seg) return false;
  if (/^\d+$/.test(seg)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return true;
  // Long alphanumeric tokens with at least one digit (Convex ids, cuids).
  return seg.length >= 16 && /^[a-z0-9_]+$/i.test(seg) && /\d/.test(seg);
}

/** The first load's kind, from the Navigation Timing entry type. */
export function hardLoadKind(navType: string | undefined): PageLoadKind {
  if (navType === "reload") return "reload";
  if (navType === "back_forward") return "back_forward";
  return "hard";
}

/**
 * Which in-app event started a route change, and when. Returns null when
 * neither a tap nor a Back/Forward is recent enough to have caused it (we then
 * don't know the start time, so nothing is reported).
 */
export function softNavStart(
  now: number,
  lastTapAt: number | null,
  lastPopstateAt: number | null,
): { kind: PageLoadKind; startedAt: number } | null {
  if (lastPopstateAt !== null && now - lastPopstateAt <= POPSTATE_WINDOW_MS) {
    return { kind: "back_forward", startedAt: lastPopstateAt };
  }
  if (lastTapAt !== null && now - lastTapAt <= TAP_WINDOW_MS) {
    return { kind: "soft", startedAt: lastTapAt };
  }
  return null;
}
