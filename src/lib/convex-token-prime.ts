/**
 * A Convex user token minted during the (app) layout's SERVER render, handed to
 * the browser so the first Convex auth needs no round trip (LCP, R-8.9.3).
 *
 * Without it, a cold load waits for `useSession()` (GET /api/auth/get-session)
 * and THEN `GET /api/auth/token` (a DB read in `definePayload`) before the
 * socket authenticates and the first query can run: two serial round trips in
 * every page's element-render delay. The layout already has the session, so it
 * mints the token alongside it and `ConvexTokenPrimer` stores it here.
 *
 * - Browser only: `primeConvexToken` is a no-op on the server, where module
 *   state is shared by every request (a token stored there would leak across
 *   users).
 * - First fetch ONLY: the bridge's first `takePrimedConvexToken` closes the store, so
 *   every later fetch (refresh, org switch) goes to the endpoint as before, and
 *   a token primed later (a `router.refresh()` re-rendering the layout) is
 *   ignored rather than handed out after a switch with the old org in it.
 * - Never used stale: a token within `MIN_REMAINING_MS` of its `exp` is dropped
 *   (a page restored from the back/forward cache replays old props).
 *
 * A tiny external store so the auth bridge in the ROOT layout re-renders when a
 * primer deeper in the tree fills it.
 */

const MIN_REMAINING_MS = 60_000;

let primed: string | null = null;
let closed = false;
const listeners = new Set<() => void>();

function decodePayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed: unknown = JSON.parse(atob(padded));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The org a Convex user token was minted for (`orgId` claim), or null. */
export function convexTokenOrgId(token: string | null): string | null {
  if (!token) return null;
  const orgId = decodePayload(token)?.orgId;
  return typeof orgId === "string" ? orgId : null;
}

function isFresh(token: string, nowMs: number): boolean {
  const exp = decodePayload(token)?.exp;
  return typeof exp === "number" && exp * 1000 - nowMs > MIN_REMAINING_MS;
}

export function primeConvexToken(token: string, nowMs: number = Date.now()): void {
  if (typeof window === "undefined" || closed) return;
  if (!isFresh(token, nowMs)) return;
  primed = token;
  for (const l of listeners) l();
}

/** The primed token, once; null when none or no longer fresh. */
export function takePrimedConvexToken(nowMs: number = Date.now()): string | null {
  closed = true;
  const token = primed;
  if (token === null) return null;
  primed = null;
  for (const l of listeners) l();
  return isFresh(token, nowMs) ? token : null;
}

export function hasPrimedConvexToken(): boolean {
  return primed !== null;
}

export function subscribePrimedConvexToken(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tests only: module state outlives a test. */
export function resetConvexTokenPrimeForTests(): void {
  primed = null;
  closed = false;
}
