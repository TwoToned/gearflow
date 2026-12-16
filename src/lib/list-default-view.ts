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
 * list. Memory only: nothing here outlives the tab.
 */
import type { ListUrlSpec } from "@/lib/list-url-state";
import { currentServerQueryScope } from "@/lib/server-query-cache";

const defaults = new Map<ListUrlSpec, { scope: string; query: string }>();

/** Record (or with `null`, forget) the default view's query for a list. */
export function rememberDefaultViewQuery(spec: ListUrlSpec, query: string | null): void {
  if (query === null) defaults.delete(spec);
  else defaults.set(spec, { scope: currentServerQueryScope(), query });
}

/** The default view's query for a list under the current user + org, if known. */
export function defaultViewQueryFor(spec: ListUrlSpec): string | undefined {
  const hit = defaults.get(spec);
  return hit && hit.scope === currentServerQueryScope() ? hit.query : undefined;
}

export function resetDefaultViewQueriesForTests(): void {
  defaults.clear();
}
