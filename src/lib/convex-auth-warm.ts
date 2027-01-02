import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import { convexFetch } from "./convex-fetch";

/**
 * Keep Convex's copy of our public signing keys fresh in the background.
 *
 * Convex checks every token against the key set we serve at `/api/auth/jwks`
 * and reuses its copy for the 5 minutes our `Cache-Control` allows
 * (`jwks-route-cache.ts`; Convex's own cap is 10). Whichever call comes next
 * waits while Convex downloads it again, which since the 20 Dec 2026 server
 * move is another long trip: every second poll of the always-on API client took
 * 520-980 ms (PostHog, 2027-01-01), 6 minutes apart.
 *
 * So one small authenticated query runs every 28 s, and usually takes that wait
 * instead of a real request. It reads one settings row and changes nothing about
 * how tokens or API keys are checked. It deliberately skips `withConvexOpTiming`:
 * being slow is its job, and it must not show up as a slow op.
 */

// 11 rounds are 308 s, so once a round has refreshed the copy, the next refresh comes about 8 s
// after it expires. At 30 s the 300 s round would land just too early and leave a 30 s gap.
export const CONVEX_AUTH_WARM_INTERVAL_MS = 28_000;

const STARTED = Symbol.for("gearflow.convexAuthWarm.started");

/** Start the process's one background query. Unref'd, so it never holds a script open. */
export function keepConvexAuthWarm(url: string, getToken: () => Promise<string>): void {
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[STARTED]) return;
  g[STARTED] = true;
  const client = new ConvexHttpClient(url, { fetch: convexFetch, logger: false });
  setInterval(() => {
    void (async () => {
      try {
        client.setAuth(await getToken());
        await client.query(api.systemFlags.getFlags, {});
      } catch {
        // Best effort: the next real call does the same work itself, and reports its own errors.
      }
    })();
  }, CONVEX_AUTH_WARM_INTERVAL_MS).unref();
}
