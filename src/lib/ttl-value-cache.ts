/**
 * A single cached value with a TTL, for the auth hot path's process-wide
 * lookups (`trustedProviders`, the JWT signing keyring). Four properties the
 * callers depend on:
 *
 * - **In-flight dedupe.** A page load fires several `/api/auth/*` requests in
 *   the same instant (get-session, token, …); without dedupe each one misses
 *   the cache together and runs its own query, which is exactly the burst that
 *   made `SsoProvider.findMany` the T-9 slow_query driver.
 * - **One cache per PROCESS, not per module copy** (`shareKey`). Next bundles
 *   the same server module into several layers (route handlers, RSC, server
 *   actions) and we run more than one Better Auth instance, so a module-level
 *   cache existed several times over: a cold process paid one full load per
 *   copy, in parallel (bursts of 4–6 `SsoProvider.findMany` inside one second,
 *   PostHog 2026-12-14). With a `shareKey` the state lives on `globalThis`
 *   (same pattern as the Prisma client), so every copy shares one value and
 *   one in-flight load.
 * - **Stale on error.** A failed reload serves the last value if there is one
 *   (auth staying up beats strict freshness) and rethrows only when there is
 *   nothing to serve. Same posture as `org-login-info-cache.ts`.
 * - **Explicit invalidation.** Writers that change the underlying rows call
 *   `invalidate()` so the next read is fresh; the TTL only covers writes that
 *   bypass the app (e.g. Better Auth's own endpoints).
 *
 * `onLoad` reports each load (duration, outcome, hits served since the last
 * one) so the caller can emit telemetry (`auth-cache-telemetry.ts`).
 *
 * Plain module (no `server-only`): it holds no secrets itself and is unit
 * tested directly.
 */
export interface TtlValueCacheStats {
  /** Reads served from memory. */
  hits: number;
  /** Reads that started a load (a shared in-flight load counts once). */
  misses: number;
  /** Reads that joined a load already in flight. */
  joined: number;
  /** Loads that failed. */
  errors: number;
}

export interface TtlValueCacheLoad {
  durationMs: number;
  ok: boolean;
  /** True for the first load this process ran for this cache (a cold start). */
  first: boolean;
  /** Counters accumulated since the previous load report, then reset. */
  since: TtlValueCacheStats;
}

export interface TtlValueCache<T> {
  get(): Promise<T>;
  invalidate(): void;
  /** Lifetime counters for this process. */
  stats(): TtlValueCacheStats;
}

const emptyStats = (): TtlValueCacheStats => ({ hits: 0, misses: 0, joined: 0, errors: 0 });

export function createTtlValueCache<T>(opts: {
  ttlMs: number;
  load: () => Promise<T>;
  now?: () => number;
  /** Process-wide identity: every module copy that passes the same key shares one cache. */
  shareKey?: string;
  onLoad?: (load: TtlValueCacheLoad) => void;
}): TtlValueCache<T> {
  if (opts.shareKey) {
    const registry = sharedRegistry();
    const existing = registry.get(opts.shareKey) as TtlValueCache<T> | undefined;
    if (existing) return existing;
    const created = buildCache(opts);
    registry.set(opts.shareKey, created);
    return created;
  }
  return buildCache(opts);
}

const REGISTRY = Symbol.for("gearflow.ttlValueCache.registry");

function sharedRegistry(): Map<string, unknown> {
  const g = globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>;
  return (g[REGISTRY] ??= new Map());
}

/** Test-only: forget every shared cache (vitest `resetModules` does not touch `globalThis`). */
export function resetSharedTtlValueCaches(): void {
  sharedRegistry().clear();
}

/** Lifetime + since-last-load counters, and the `onLoad` report that resets the latter. */
function createCounters(now: () => number, onLoad: ((load: TtlValueCacheLoad) => void) | undefined) {
  const lifetime = emptyStats();
  let since = emptyStats();
  return {
    lifetime: (): TtlValueCacheStats => ({ ...lifetime }),
    bump(k: keyof TtlValueCacheStats) {
      lifetime[k]++;
      since[k]++;
    },
    report(startedAt: number, ok: boolean, first: boolean) {
      if (!onLoad) return;
      const snapshot = since;
      since = emptyStats();
      try {
        onLoad({ durationMs: Math.max(0, Math.round(now() - startedAt)), ok, first, since: snapshot });
      } catch {
        // Telemetry must never break a read.
      }
    },
  };
}

function buildCache<T>(opts: {
  ttlMs: number;
  load: () => Promise<T>;
  now?: () => number;
  onLoad?: (load: TtlValueCacheLoad) => void;
}): TtlValueCache<T> {
  const now = opts.now ?? Date.now;
  let value: { v: T; at: number } | null = null;
  let inflight: Promise<T> | null = null;
  // Bumped by invalidate(): a load that started before it must not repopulate
  // the cache with what may be pre-write data.
  let generation = 0;
  let loadsRun = 0;
  const counters = createCounters(now, opts.onLoad);
  const { bump, report } = counters;

  return {
    get() {
      if (value && now() - value.at < opts.ttlMs) {
        bump("hits");
        return Promise.resolve(value.v);
      }
      if (inflight) {
        bump("joined");
        return inflight;
      }
      bump("misses");
      const gen = generation;
      const stale = value;
      const startedAt = now();
      const first = loadsRun++ === 0;
      const p: Promise<T> = opts
        .load()
        .then(
          (v) => {
            if (gen === generation) value = { v, at: now() };
            report(startedAt, true, first);
            return v;
          },
          (error) => {
            bump("errors");
            report(startedAt, false, first);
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
    stats: counters.lifetime,
  };
}
