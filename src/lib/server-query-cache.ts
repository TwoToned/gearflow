/**
 * In-memory result cache for `useServerQuery` (server-action reads), so a page
 * you come back to renders its last data at once while the read re-runs in the
 * background — the same "click out, click back in" behaviour the Convex query
 * cache gives the reactive reads (FEATUREDOCS/54).
 *
 * Entries are tagged with a SCOPE (the signed-in user and active org). Many keys
 * carry no org id (`["notification-preferences"]`, `["mira-access"]`), so the
 * scope, not the key, is what stops one org's or one user's result showing under
 * another: a scope change drops every entry, and a read that started under an
 * older scope is never stored. Bounded (LRU) so a long session can't grow it
 * without limit. Each result is also saved on the device under the same scope
 * (`device-read-cache`), so a cold reopen of the app can show it too.
 */
import { setDeviceCacheScope, writeDeviceCache } from "@/lib/device-read-cache";

const MAX_ENTRIES = 300;

let scope = "";
const entries = new Map<string, { data: unknown }>();

/** Set by `ServerQueryCacheScope` from the session; a change clears the cache. */
export function setServerQueryScope(next: string): void {
  if (next === scope) return;
  scope = next;
  entries.clear();
  setDeviceCacheScope(next);
}

/**
 * The scope the (app) layout's server render saw, set before the session has loaded
 * in the browser so a cold open can use the device copy at once. Ignored once the
 * session has set a scope (the session is the authority from then on).
 */
export function primeServerQueryScope(next: string): void {
  if (scope === "") setServerQueryScope(next);
}

export function currentServerQueryScope(): string {
  return scope;
}

/** The last result stored for `key` under the current scope, or undefined. */
export function readServerQueryCache<T>(key: string): { data: T } | undefined {
  const hit = entries.get(key);
  if (!hit) return undefined;
  // Refresh recency for the LRU bound.
  entries.delete(key);
  entries.set(key, hit);
  return hit as { data: T };
}

/** Store a result fetched under `forScope`; dropped if the scope has moved on since. */
export function writeServerQueryCache(forScope: string, key: string, data: unknown): void {
  if (forScope !== scope) return;
  writeDeviceCache("s", key, data, forScope);
  entries.delete(key);
  entries.set(key, { data });
  if (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
}

/** Test-only: empty the cache and reset the scope. */
export function resetServerQueryCacheForTests(): void {
  scope = "";
  entries.clear();
}
