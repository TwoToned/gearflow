"use client";
// use-client: hands a server-minted token to the browser-only Convex auth bridge (R-8.1.1)

import { useLayoutEffect } from "react";
import { primeConvexToken } from "@/lib/convex-token-prime";

/**
 * Stores the Convex user token the (app) layout minted during its server render
 * (`convex-token-prime.ts`). A layout effect, so it fills the store before the
 * first paint and before the provider's auth effect would otherwise go to the
 * network. Renders nothing; a null token changes nothing.
 */
export function ConvexTokenPrimer({ token }: { token: string | null }) {
  useLayoutEffect(() => {
    if (token) primeConvexToken(token);
  }, [token]);
  return null;
}
