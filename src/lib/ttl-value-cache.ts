/**
 * A single cached value with a TTL, for the auth hot path's process-wide
 * lookups (`trustedProviders`, the JWT signing keyring). Three properties the
 * callers depend on:
 *
 * - **In-flight dedupe.** A page load fires several `/api/auth/*` requests in
 *   the same instant (get-session, token, …); without dedupe each one misses
 *   the cache together and runs its own query, which is exactly the burst that
 *   made `SsoProvider.findMany` the T-9 slow_query driver.
 * - **Stale on error.** A failed reload serves the last value if there is one
 *   (auth staying up beats strict freshness) and rethrows only when there is
 *   nothing to serve. Same posture as `org-login-info-cache.ts`.
 * - **Explicit invalidation.** Writers that change the underlying rows call
 *   `invalidate()` so the next read is fresh; the TTL only covers writes that
 *   bypass the app (e.g. Better Auth's own endpoints).
 *
 * Plain module (no `server-only`): it holds no secrets itself and is unit
 * tested directly.
 */
export interface TtlValueCache<T> {
  get(): Promise<T>;
  invalidate(): void;
}

export function createTtlValueCache<T>(opts: {
  ttlMs: number;
  load: () => Promise<T>;
  now?: () => number;
}): TtlValueCache<T> {
  const now = opts.now ?? Date.now;
  let value: { v: T; at: number } | null = null;
  let inflight: Promise<T> | null = null;
  // Bumped by invalidate(): a load that started before it must not repopulate
  // the cache with what may be pre-write data.
  let generation = 0;

  return {
    get() {
      if (value && now() - value.at < opts.ttlMs) return Promise.resolve(value.v);
      if (inflight) return inflight;
      const gen = generation;
      const stale = value;
      const p: Promise<T> = opts
        .load()
        .then(
          (v) => {
            if (gen === generation) value = { v, at: now() };
            return v;
          },
          (error) => {
            if (stale) return stale.v;
            throw error;
          },
        )
        .finally(() => {
          if (inflight === p) inflight = null;
        });
      inflight = p;
      return p;
    },
    invalidate() {
      generation++;
      value = null;
      inflight = null;
    },
  };
}
