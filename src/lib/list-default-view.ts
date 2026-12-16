/**
 * The saved DEFAULT view of each URL-state list, remembered in memory so a list you
 * come back to opens straight into that view (FEATUREDOCS/54).
 *
 * Without this, a list with a default view rendered its plain state first and only
 * switched to the default once the saved-views read resolved in an effect, so every
 * visit showed one list and then a different one (the filters, rows and statuses all
 * jumped). `SavedViewsMenu` records the default here whenever the user's views load
 * or change; `useListUrlState` reads it on mount, before the first render.
 *
 * Keyed by the list's spec (a module constant) and tagged with the user + org scope
 * from `server-query-cache`, so one user's or org's default never opens another's
 * list. Also saved on the device (`device-read-cache`, same scope), so the first
 * open after the app was closed starts in the default too.
 */
import type { ListUrlSpec } from "@/lib/list-url-state";
import { readDeviceCache, subscribeDeviceReadCache, writeDeviceCache } from "@/lib/device-read-cache";
import { currentServerQueryScope } from "@/lib/server-query-cache";

const defaults = new Map<ListUrlSpec, { scope: string; query: string }>();
const specKeys = new WeakMap<ListUrlSpec, string>();

/** A stable device-copy key for a spec (specs are module constants, so their JSON is). */
function specKey(spec: ListUrlSpec): string {
  let k = specKeys.get(spec);
  if (k === undefined) {
    k = JSON.stringify(spec);
    specKeys.set(spec, k);
  }
  return k;
}

/** Record (or with `null`, forget) the default view's query for a list. */
export function rememberDefaultViewQuery(spec: ListUrlSpec, query: string | null): void {
  if (query === null) defaults.delete(spec);
  else defaults.set(spec, { scope: currentServerQueryScope(), query });
  writeDeviceCache("d", specKey(spec), query);
}

/** The default view's query for a list under the current user + org, if known. */
export function defaultViewQueryFor(spec: ListUrlSpec): string | undefined {
  const hit = defaults.get(spec);
  if (hit && hit.scope === currentServerQueryScope()) return hit.query;
  const saved = readDeviceCache<string>("d", specKey(spec));
  return typeof saved === "string" ? saved : undefined;
}

/** Fires when the device copy loads (or the scope changes), so a list can pick its default up. */
export const subscribeDefaultViews = subscribeDeviceReadCache;

export function resetDefaultViewQueriesForTests(): void {
  defaults.clear();
}
