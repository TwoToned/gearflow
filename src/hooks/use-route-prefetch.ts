"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Route prefetching for the app's own nav (FEATUREDOCS/06, "Instant navigation").
 *
 * The shell navigates with plain `<a>` + `router.push` (see `nav-link.tsx` for
 * why it can't use `<Link>`), and Next.js only auto-prefetches `<Link>`. Without
 * this, every tap waited for the server render AND the route's JS chunks before
 * anything changed on screen.
 *
 * Two levels:
 * - `"auto"` (the More sheet's rows, once it opens): the route down to its
 *   `loading.tsx` boundary — the `(app)/loading.tsx` skeleton.
 * - `"full"` (on intent — pointer enter, touch start, focus — or for the three
 *   phone bottom-nav tabs once idle after mount): the whole route, which also
 *   downloads its client JS. Kept to intent elsewhere so a sidebar of ~20 items
 *   doesn't fire ~20 server requests on every load.
 *
 * Whatever is not prefetched still shows the `(app)/loading.tsx` skeleton the
 * moment it is tapped, instead of leaving the old page frozen.
 *
 * Prefetched and visited routes are reused for `experimental.staleTimes.dynamic`
 * (next.config.ts). Pages read their data from Convex on the client, so the
 * cached payload holds no tenant data; the org switch still calls
 * `router.refresh()` to drop it.
 *
 * `router.prefetch` is a no-op in development, so this only acts in production.
 */
type Kind = "auto" | "full";

function isAppRoute(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/api/");
}

/** Runs `fn` once the main thread is idle (Safari has no requestIdleCallback). */
function whenIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(fn, 300);
  return () => window.clearTimeout(id);
}

/** Prefetches each href once the browser is idle after mount. */
export function usePrefetchOnMount(hrefs: readonly string[], kind: Kind = "auto"): void {
  const router = useRouter();
  const key = hrefs.join("\n");
  useEffect(() => {
    const targets = key.split("\n").filter(isAppRoute);
    if (targets.length === 0) return;
    return whenIdle(() => {
      for (const href of targets) router.prefetch(href, { kind });
    });
  }, [key, kind, router]);
}

/**
 * Returns a callback that prefetches the full route once (call it from
 * pointer/touch/focus handlers). Nothing on mount: the desktop sidebar has ~20
 * of these, and each prefetch is a server request.
 */
export function usePrefetchOnIntent(href: string): () => void {
  const router = useRouter();
  const done = useRef<string | null>(null);
  return useCallback(() => {
    if (done.current === href || !isAppRoute(href)) return;
    done.current = href;
    router.prefetch(href, { kind: "full" });
  }, [href, router]);
}
