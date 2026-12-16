"use client";

import { useState } from "react";

/**
 * A mount-time `Date.now()` snapshot that never changes for the life of the
 * component.
 *
 * ## The bug this fixes
 *
 * A Convex subscription is keyed by `(function, args)` — `createQueryKey` in
 * `convex-helpers/react/cache/hooks` JSON-stringifies the args into the cache
 * key, and `useQueries` tears down and restarts the subscription whenever that
 * key changes. So passing a *freshly evaluated* `Date.now()` in a query's args
 * is an infinite loading loop, not a one-off read:
 *
 * ```tsx
 * // BROKEN — the page is stuck on "Loading…" forever.
 * const cards = useAuthedQuery(api.dashboardLists.upcoming, { orgId, now: Date.now() });
 * ```
 *
 * Render evaluates `Date.now()` → subscribe → result arrives → re-render →
 * `Date.now()` is a different millisecond → new key → the result is `undefined`
 * again → subscribe → … The query never settles, so a `result === undefined`
 * loading branch renders forever (and a `return null` branch never appears at
 * all). This shipped twice (#1245) before the lint rule below existed.
 *
 * ```tsx
 * // CORRECT
 * const now = useStableNow();
 * const cards = useAuthedQuery(api.dashboardLists.upcoming, { orgId, now });
 * ```
 *
 * A `no-restricted-syntax` rule in `eslint.config.mjs` fails the build on a
 * `Date.now()` evaluated inside a `useQuery`/`useAuthedQuery` call, so the
 * mistake is a lint error rather than a discipline lapse.
 *
 * ## Shared across mounts (revisit = cache hit)
 *
 * The snapshot is shared by every mount for up to `STABLE_NOW_REUSE_MS` (the
 * same window the Convex query cache keeps an unmounted subscription alive, see
 * `convex-provider.tsx`). A per-mount `Date.now()` gave every revisit a new
 * `now`, so every `now`-keyed query (the Jobs list, segment counts, dashboard
 * lists, …) missed the cache and reloaded from scratch on each page switch.
 * Reusing the snapshot means "click out, click back in" lands on the same
 * subscription key and renders the kept-alive result at once; Convex keeps
 * pushing live changes into it. Once the window passes, the next mount takes a
 * fresh snapshot.
 *
 * ## When NOT to use it
 *
 * This is deliberately a *snapshot*: "what time is it" as a stable query input,
 * at most a few minutes old. A surface that must tick (a live countdown, a
 * relative-time label that has to age) needs its own interval and must keep that
 * ticking value OUT of any query's args.
 */

/** How long a snapshot is reused across mounts. Matches the query cache's keep-alive. */
export const STABLE_NOW_REUSE_MS = 5 * 60 * 1000;

let shared: number | undefined;

/** The shared snapshot, refreshed once it is older than the reuse window. */
function sharedNow(): number {
  const t = Date.now();
  if (shared === undefined || t - shared >= STABLE_NOW_REUSE_MS || t < shared) shared = t;
  return shared;
}

/** Test-only: forget the shared snapshot. */
export function resetStableNowForTests(): void {
  shared = undefined;
}

export function useStableNow(): number {
  const [now] = useState(sharedNow);
  return now;
}
