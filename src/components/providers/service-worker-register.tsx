"use client";
// use-client: registers the service worker (navigator.serviceWorker is browser-only).

import { useEffect } from "react";

/**
 * Registers `/serwist/sw.js` with scope `/` (FEATUREDOCS/19, "Service worker").
 * A few lines instead of Serwist's `SerwistProvider`, which would add
 * `@serwist/window` to every page's first load for features the app doesn't
 * use (it also caches each visited page by default, which the app must not).
 * Registered as a classic script: the build is one self-contained file, and
 * classic workers run on older iPhones too. Off in development. Registering a new script for scope `/` replaces any worker
 * an older build left registered there.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV === "development" || !("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker
        .register("/serwist/sw.js", { scope: "/" })
        .catch(() => {
          // Private mode or a blocked worker: the app works without it.
        });
    };
    // After load, so the worker's precache download never competes with the page's own.
    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);
  return null;
}
