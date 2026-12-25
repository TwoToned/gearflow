import "server-only";
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

/**
 * Convex half of API-key auth (`getApiKeyActorContext`): the key row plus its
 * org's kill switch, from `apiKeys.authLookupByTokenHash`.
 *
 * It ran on every API/MCP call. From 21 Dec 2026 an always-on agent client
 * drove it to 400-950 calls a day over the 300 ms `convex_op_latency` floor
 * (p50 ~550 ms), about a third of them within 30 s of the previous call
 * (PostHog, 2026-12-23). A live answer is reused for
 * {@link API_KEY_LOOKUP_TTL_MS}, and concurrent calls for the same token share
 * one round trip.
 *
 * What keeps a revoke instant:
 * - only a PASSING lookup is cached (key found, active, not revoked, not
 *   expired, kill switch off), so a failing key fails on every call;
 * - every write that can stop a key clears its entries in this process the
 *   moment it succeeds: revoke and rotate (settings and the OAuth revoke /
 *   refresh endpoints) by key, the kill switch by org
 *   ({@link invalidateApiKeyLookupsForKey}, {@link invalidateApiKeyLookupsForOrg});
 * - a lookup that was already in flight when such a write landed is not
 *   stored (generation check), so it cannot re-seed a stale answer;
 * - expiry is re-checked against the cached `expiresAt` on every call.
 *
 * The cost is bounded staleness only for a change made OUTSIDE those writes
 * (a direct Convex edit, or a second app instance): at most the TTL. The app
 * runs as one Node process (`pnpm start` in one container), so today the
 * settings and OAuth paths cover every instance.
 */
export const API_KEY_LOOKUP_TTL_MS = 30 * 1000;
const API_KEY_LOOKUP_MAX_ENTRIES = 500;

export type ApiKeyLookup = NonNullable<
  FunctionReturnType<typeof api.apiKeys.authLookupByTokenHash>
>;

type LookupCacheState = {
  cache: Map<string, { lookup: ApiKeyLookup; at: number }>;
  inFlight: Map<string, Promise<ApiKeyLookup | null>>;
  /** Bumped by every invalidation; an in-flight fetch that started before it is not stored. */
  generation: number;
};

// One state per PROCESS, not per module copy: Next bundles this module into
// several layers (route handlers, server actions), and a revoke in a server
// action must clear the copy the /api/v1 route handlers read from. Same
// globalThis pattern as `ttl-value-cache.ts`'s shareKey.
const STATE = Symbol.for("gearflow.apiKeyLookupCache.state");

function state(): LookupCacheState {
  const g = globalThis as unknown as Record<symbol, LookupCacheState | undefined>;
  return (g[STATE] ??= { cache: new Map(), inFlight: new Map(), generation: 0 });
}

function isCacheable(lookup: ApiKeyLookup | null, now: number): lookup is ApiKeyLookup {
  if (lookup == null) return false;
  const { key } = lookup;
  const unexpired =
    key.expiresAt == null || (Number.isFinite(key.expiresAt) && key.expiresAt > now);
  return key.isActive !== false && key.revokedAt == null && unexpired && !lookup.apiKillSwitchAt;
}

function store(tokenHash: string, lookup: ApiKeyLookup, at: number): void {
  const { cache } = state();
  cache.set(tokenHash, { lookup, at });
  while (cache.size > API_KEY_LOOKUP_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Return the cached lookup for `tokenHash` when it is younger than the TTL,
 * else run `fetchLookup` (sharing one in-flight call per token) and cache a
 * passing answer.
 */
export async function loadApiKeyLookup(
  tokenHash: string,
  fetchLookup: () => Promise<ApiKeyLookup | null>,
  now: number = Date.now(),
): Promise<ApiKeyLookup | null> {
  const st = state();
  const { cache, inFlight } = st;
  const hit = cache.get(tokenHash);
  if (hit && now - hit.at < API_KEY_LOOKUP_TTL_MS) return hit.lookup;

  const pending = inFlight.get(tokenHash);
  if (pending) return pending;

  const startedAt = st.generation;
  const request = fetchLookup()
    .then((lookup) => {
      cache.delete(tokenHash);
      if (isCacheable(lookup, now) && st.generation === startedAt) store(tokenHash, lookup, now);
      return lookup;
    })
    .finally(() => {
      if (inFlight.get(tokenHash) === request) inFlight.delete(tokenHash);
    });
  inFlight.set(tokenHash, request);
  return request;
}

/** Record a `lastUsedAt` stamp on the cached copy, so the per-minute touch throttle sees it. */
export function noteApiKeyTouched(tokenHash: string, at: number): void {
  const hit = state().cache.get(tokenHash);
  if (hit) hit.lookup = { ...hit.lookup, key: { ...hit.lookup.key, lastUsedAt: at } };
}

function invalidateWhere(match: (lookup: ApiKeyLookup) => boolean): void {
  const st = state();
  st.generation += 1;
  st.inFlight.clear();
  for (const [tokenHash, entry] of st.cache) {
    if (match(entry.lookup)) st.cache.delete(tokenHash);
  }
}

/** Drop every cached lookup for one key (revoke, rotate, OAuth refresh/revoke). */
export function invalidateApiKeyLookupsForKey(keyId: string): void {
  invalidateWhere((lookup) => lookup.key.id === keyId);
}

/** Drop every cached lookup for one org (kill switch toggled). */
export function invalidateApiKeyLookupsForOrg(organizationId: string): void {
  invalidateWhere((lookup) => lookup.key.organizationId === organizationId);
}

/** Test hook. */
export function clearApiKeyLookupCache(): void {
  const st = state();
  st.generation += 1;
  st.cache.clear();
  st.inFlight.clear();
}
