"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ConvexReactClient, ConvexProviderWithAuth } from "convex/react";
import { logger } from "@/lib/logger";
import { AnalyticsEvent, capture } from "@/lib/analytics";
import { withServerErrorReporting } from "@/lib/convex-server-error";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache";
import { ServerQueryCacheScope } from "@/components/providers/server-query-cache-scope";
import { authClient, useActiveOrganization } from "@/lib/auth-client";
import { fetchConvexAccessToken } from "@/lib/convex-token-fetch";
import {
  convexTokenOrgId,
  hasPrimedConvexToken,
  subscribePrimedConvexToken,
  takePrimedConvexToken,
} from "@/lib/convex-token-prime";

/**
 * Convex client provider — the reactive data layer (Phase 5: now authenticated).
 *
 * Wraps the app so components subscribe to Convex queries via useQuery from
 * "convex/react". Reads NEXT_PUBLIC_CONVEX_URL (inlined at build time).
 *
 * The browser now talks to Convex with a real identity: a USER token minted by
 * Better Auth (GET /api/auth/token), forwarded to Convex via
 * ConvexProviderWithAuth. Convex validates it (convex/auth.config.ts) and scopes
 * reads to the user's org. Writes still flow browser → server action → Convex
 * (service token); the browser cannot call Convex mutations directly.
 *
 * Inert if NEXT_PUBLIC_CONVEX_URL is unset (a deploy without the backend).
 *
 * Phase 0 (native read layer): wrapped in ConvexQueryCacheProvider from
 * convex-helpers so a query subscription survives unmount for a bounded window —
 * back-navigation reloads instantly instead of paying a cold round trip. This is
 * additive: it only affects call sites that opt in by importing the cached hooks
 * from "convex-helpers/react/cache"; the default `useQuery` from "convex/react"
 * is unchanged.
 */
const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

// Bounded cache: keep an unmounted subscription alive for 5 minutes, cap the
// number of idle (unmounted-but-retained) entries so a long session can't grow
// the open-subscription set without limit.
const CACHE_EXPIRATION_MS = 5 * 60 * 1000;
const CACHE_MAX_IDLE_ENTRIES = 250;

/**
 * Bridges Better Auth → Convex. `fetchAccessToken` returns the current user's
 * ES256 JWT (or null when logged out / on error); Convex calls it on mount and
 * refreshes it before expiry (forceRefreshToken just re-fetches — the endpoint
 * always mints a fresh token from the live session).
 *
 * The org switcher's sharp edge (design doc §4.3.1, A2): `organization.setActive()`
 * updates the Better Auth session, but the JWT bakes `orgId` in as a claim
 * (`definePayload`, src/lib/auth.ts) and Convex only refetches that token on its
 * own schedule (mount + pre-expiry). Left alone, every live subscription would
 * keep serving the PREVIOUS org's data until the token happened to expire: a
 * cross-tenant read produced by the switcher itself.
 *
 * `ConvexProviderWithAuth` calls `client.setAuth(fetchAccessToken, ...)` inside a
 * `useEffect` keyed on `fetchAccessToken`'s identity AND `isLoading`, and
 * `setAuth` pauses the socket, force-fetches a token and re-authenticates. So a
 * new callback identity forces a re-auth. It gets one exactly when the active
 * org differs from the org IN the token Convex holds (`tokenOrgId`, read from
 * each token this callback returns): a real switch, or `OrgActivator` choosing
 * an org after a token minted without one. It does NOT when the org merely
 * resolves to the token's own org on a cold load (undefined → X): keying on the
 * org id itself made every page load re-auth a second time before its first
 * query (LCP, R-8.9.3). One re-auth per target org at most, so a token the
 * server refuses to mint for that org can't loop.
 *
 * A token primed by the (app) layout (`convex-token-prime.ts`) lets Convex
 * authenticate before `useSession()` answers: auth is reported settled (not
 * loading) from the first render, so the effect does not run `setAuth` again
 * when the session lands. A session that resolves to none still de-auths.
 */
export function useBetterAuthForConvex() {
  const { data: session, isPending } = authClient.useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const primed = useSyncExternalStore(
    subscribePrimedConvexToken,
    hasPrimedConvexToken,
    () => false,
  );
  // Primed once → treat as signed in until the session says otherwise.
  const [primedOnce, setPrimedOnce] = useState(false);
  if (primed && !primedOnce) setPrimedOnce(true);

  // undefined = no token yet; null = a token with no org claim.
  const [tokenOrgId, setTokenOrgId] = useState<string | null | undefined>(undefined);
  const [epoch, setEpoch] = useState(0);
  const reauthedFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!orgId || tokenOrgId === undefined || tokenOrgId === orgId) return;
    if (reauthedFor.current === orgId) return;
    reauthedFor.current = orgId;
    setEpoch((e) => e + 1);
  }, [orgId, tokenOrgId]);

  const fetchAccessToken = useCallback(
    // forceRefreshToken is ignored — /api/auth/token always mints a fresh token
    // from the live session, so there is nothing stale to bust. The fetch is
    // resilient: a TRANSIENT /api/auth/token failure is retried rather than
    // collapsed to null (null de-auths Convex and makes every live subscription
    // throw "Unauthorized" — the "random client crash"). See convex-token-fetch.ts.
    async (): Promise<string | null> => {
      // The token the (app) layout minted server-side, on the first fetch only.
      const token = takePrimedConvexToken() ?? (await fetchConvexAccessToken());
      setTokenOrgId(convexTokenOrgId(token));
      return token;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- epoch only forces a new identity (a re-auth), see above
    [epoch],
  );

  const settledBySession = !isPending;
  return useMemo(
    () => ({
      isLoading: !settledBySession && !primedOnce,
      isAuthenticated: settledBySession ? !!session : primedOnce,
      fetchAccessToken,
    }),
    [settledBySession, primedOnce, session, fetchAccessToken],
  );
}

export function ConvexClientProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  // Every query / mutation / action call through this client reports a server-side failure
  // nobody wrote for a user (the real cause, from convex/lib/functions.ts) to PostHog as
  // `convex_server_error`, then rethrows it unchanged.
  const [client] = useState(() =>
    convexUrl
      ? withServerErrorReporting(new ConvexReactClient(convexUrl), ["query", "mutation", "action"], (props) =>
          capture(AnalyticsEvent.ConvexServerError, { ...props, path: window.location.pathname }),
        )
      : null,
  );

  // If Convex isn't configured (e.g. a deploy without the backend yet), render
  // children unwrapped rather than crashing. useQuery sites are gated behind the
  // per-domain migration, so nothing depends on Convex until its domain lands.
  if (!client) {
    if (process.env.NODE_ENV !== "production") {
      logger.warn(
        "[convex] NEXT_PUBLIC_CONVEX_URL is not set — Convex provider is inert.",
      );
    }
    return (
      <>
        <ServerQueryCacheScope />
        {children}
      </>
    );
  }

  return (
    <ConvexProviderWithAuth client={client} useAuth={useBetterAuthForConvex}>
      <ConvexQueryCacheProvider
        expiration={CACHE_EXPIRATION_MS}
        maxIdleEntries={CACHE_MAX_IDLE_ENTRIES}
      >
        <ServerQueryCacheScope />
        {children}
      </ConvexQueryCacheProvider>
    </ConvexProviderWithAuth>
  );
}
