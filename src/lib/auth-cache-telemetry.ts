import "server-only";
import { randomUUID } from "node:crypto";
import { env } from "@/env";
import { logger } from "@/lib/logger";
import { captureServerEvent } from "@/lib/posthog-server";
import { AnalyticsEvent } from "@/lib/analytics";
import { dbRegionFromUrl } from "@/lib/db-region";
import type { TtlValueCacheLoad } from "@/lib/ttl-value-cache";

/**
 * `auth_cache` events: does each process-wide auth cache actually hit?
 *
 * One event per LOAD (a miss that went to Postgres), carrying the counters
 * since the previous event (hits served from memory, reads that joined an
 * in-flight load, requests that skipped the cache because they never need it)
 * and the load's own duration. A cache that works shows few loads with large
 * hit counts; a cold-instance problem shows `first_load: true` events with a
 * low `uptime_s`. `instance_id` (random per process) separates instances.
 *
 * Bounded volume: a load happens at most once per TTL per process (60 s / 5
 * min), and `noteSkip` flushes at most every {@link INTERVAL_FLUSH_MS}.
 * Every property is a label or a count (R-8.12.4); `db_*` come from
 * `dbRegionFromUrl`, which returns region labels only, never the host.
 */
export type AuthCacheName = "sso_trusted_providers" | "jwt_keyring";

const INTERVAL_FLUSH_MS = 10 * 60 * 1000;

type ProcessState = {
  instanceId: string;
  startedAt: number;
  skipped: Partial<Record<AuthCacheName, number>>;
  lastEmitAt: Partial<Record<AuthCacheName, number>>;
};

// Shared across Next's module copies, like the caches themselves.
const STATE = Symbol.for("gearflow.authCacheTelemetry");
function state(): ProcessState {
  const g = globalThis as unknown as Record<symbol, ProcessState | undefined>;
  return (g[STATE] ??= { instanceId: randomUUID(), startedAt: Date.now(), skipped: {}, lastEmitAt: {} });
}

function baseProps(cache: AuthCacheName): Record<string, string | number | boolean> {
  const s = state();
  const db = dbRegionFromUrl(env.DATABASE_URL);
  const skipped = s.skipped[cache] ?? 0;
  s.skipped[cache] = 0;
  s.lastEmitAt[cache] = Date.now();
  return {
    cache,
    instance_id: s.instanceId,
    uptime_s: Math.round((Date.now() - s.startedAt) / 1000),
    skipped,
    db_provider: db.provider,
    db_region: db.region,
    db_sydney: db.sydney === null ? "unknown" : db.sydney ? "yes" : "no",
  };
}

/** Pass as a cache's `onLoad`. Never throws. */
export function reportAuthCacheLoad(cache: AuthCacheName): (load: TtlValueCacheLoad) => void {
  return (load) => {
    try {
      const props = {
        ...baseProps(cache),
        trigger: "load",
        outcome: load.ok ? "ok" : "error",
        duration_ms: load.durationMs,
        first_load: load.first,
        hits: load.since.hits,
        joined: load.since.joined,
        misses: load.since.misses,
        errors: load.since.errors,
      };
      if (load.first) logger.info(`[auth-cache] ${cache} first load ${load.durationMs}ms`, props);
      void captureServerEvent(AnalyticsEvent.AuthCache, props);
    } catch {
      // Telemetry must never affect auth.
    }
  };
}

/**
 * A request that did not need the cache at all (e.g. `get-session` asking for
 * trusted SSO providers it never reads). Counted, and flushed with the next
 * load or at most every 10 minutes so a cache that is almost always skipped
 * still reports.
 */
export function noteAuthCacheSkip(cache: AuthCacheName): void {
  try {
    const s = state();
    s.skipped[cache] = (s.skipped[cache] ?? 0) + 1;
    const last = s.lastEmitAt[cache];
    if (last === undefined) {
      s.lastEmitAt[cache] = Date.now();
      return;
    }
    if (Date.now() - last < INTERVAL_FLUSH_MS) return;
    void captureServerEvent(AnalyticsEvent.AuthCache, { ...baseProps(cache), trigger: "interval" });
  } catch {
    // Telemetry must never affect auth.
  }
}

/** Test-only. */
export function resetAuthCacheTelemetry(): void {
  const g = globalThis as unknown as Record<symbol, ProcessState | undefined>;
  g[STATE] = undefined;
}
