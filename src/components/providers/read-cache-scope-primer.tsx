"use client";
// use-client: hands the server-rendered user + org scope to the browser read caches

import { useLayoutEffect } from "react";
import { primeServerQueryScope } from "@/lib/server-query-cache";

/**
 * Sets the read caches' scope (`user:org`) from the (app) layout's server render,
 * so on a cold open the device copy of the last results (`device-read-cache.ts`)
 * can be shown before the browser's own session request returns. A layout effect,
 * so it runs before the page's reads start. Renders nothing.
 */
export function ReadCacheScopePrimer({ scope }: { scope: string }) {
  useLayoutEffect(() => {
    primeServerQueryScope(scope);
  }, [scope]);
  return null;
}
