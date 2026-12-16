/// <reference lib="webworker" />
/// <reference lib="esnext" />

/**
 * The app's service worker (FEATUREDOCS/19, "Service worker"). Built by
 * Serwist's Turbopack route (`src/app/serwist/[path]/route.ts`) and served at
 * `/serwist/sw.js` with scope `/`.
 *
 * - Precaches the build's own JS/CSS/fonts, the manifest and `/offline`, so a
 *   page's code comes from the phone instead of the network after the first
 *   visit (each deploy installs the new set and removes the old one).
 * - Pages, RSC payloads and API calls are NEVER stored: navigations are
 *   NetworkOnly (with navigation preload) and fall back to `/offline` only when
 *   the network fails. Everything else that isn't precached goes to the network
 *   untouched. Signed-in data must not outlive a sign-out on a shared device.
 * - `./push` adds Web Push and the cleanup of caches older workers left behind.
 */

import { NetworkOnly, Serwist, type PrecacheEntry, type SerwistGlobalConfig } from "serwist";
import "./push";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    // Replaced at build time with the precache manifest.
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  disableDevLogs: true,
  runtimeCaching: [
    {
      matcher: ({ request, url }) =>
        request.mode === "navigate" && url.origin === self.location.origin && !url.pathname.startsWith("/api/"),
      handler: new NetworkOnly(),
    },
  ],
  fallbacks: {
    entries: [{ url: "/offline", matcher: ({ request }) => request.destination === "document" }],
  },
});

serwist.addEventListeners();
