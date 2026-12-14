import "server-only";
import { prisma } from "@/lib/prisma";
import { createTtlValueCache } from "@/lib/ttl-value-cache";
import { noteAuthCacheSkip, reportAuthCacheLoad } from "@/lib/auth-cache-telemetry";

/**
 * The SSO provider ids Better Auth's account linking trusts
 * (`account.accountLinking.trustedProviders` in `src/lib/auth.ts`).
 *
 * Better Auth evaluates a FUNCTION-valued `trustedProviders` on every HTTP
 * request its handler serves (`auth/base.mjs`, per-request context clone) —
 * every `/api/auth/get-session`, `/api/auth/token`, `/api/auth/jwks` — AND
 * once when each Better Auth instance initialises (`create-context.mjs`, no
 * request). Uncached that was an `SsoProvider.findMany` per auth request (754
 * runs at p95 1.18 s in 30 days, PostHog 2026-12-11).
 *
 * Two layers keep it off the hot path:
 *
 * 1. **Only the paths that read the list load it** ({@link needsTrustedProviders}).
 *    The list is consumed only where an account can be linked (OAuth / SSO /
 *    SAML callbacks, social sign-in, `link-social`, one-tap, the OAuth proxy)
 *    and by `/sso/register`'s reserved-id check. Every other request — and the
 *    init-time call with no request, which only serves the direct `auth.api.*`
 *    calls we make (`getSession`, `getToken`, `signJWT`, none of which link) —
 *    gets `[]` with no DB read. That is what removed the cold-instance bursts:
 *    the 2026-12-14 bursts (4–6 reads inside a second, in hours with no page
 *    views) were Better Auth instances initialising on a cold process for
 *    API/agent auth, each running its own read.
 *    `sso-trusted-providers.drift.test.ts` scans Better Auth's dist for every
 *    consumer, so an upgrade that adds one fails CI instead of silently
 *    narrowing linking.
 * 2. **One 60 s cache per process** (`shareKey`), not per module copy, with
 *    in-flight dedupe — see `ttl-value-cache.ts`.
 *
 * Invalidation: `deleteSSOProvider` (src/server/sso.ts) and every Better Auth
 * `/api/auth/sso/*` POST (register / update / delete, routed through
 * `src/app/api/auth/[...all]/route.ts`) call `invalidateTrustedSsoProviders()`,
 * so a just-registered provider is trusted on the very next request. The TTL
 * only bounds a write that bypasses both (a direct DB edit).
 */
const TRUSTED_SSO_PROVIDERS_TTL_MS = 60 * 1000;

const cache = createTtlValueCache<string[]>({
  ttlMs: TRUSTED_SSO_PROVIDERS_TTL_MS,
  shareKey: "sso-trusted-providers",
  load: async () => {
    const providers = await prisma.ssoProvider.findMany({ select: { providerId: true } });
    return providers.map((p) => p.providerId);
  },
  onLoad: reportAuthCacheLoad("sso_trusted_providers"),
});

const AUTH_BASE_PATH = "/api/auth";

/**
 * Better Auth endpoints that read `ctx.context.trustedProviders` (paths relative
 * to the auth base path). Prefix match. Keep in step with the drift test.
 */
export const TRUSTED_PROVIDER_PATH_PREFIXES = [
  "/callback/", // core OAuth callback (+ /callback/:id/oauth-proxy)
  "/oauth-proxy-callback",
  "/oauth2/", // generic-oauth callback, if that plugin is ever enabled
  "/sign-in/social", // idToken sign-in links on the spot
  "/link-social",
  "/one-tap/",
  "/sso/", // SSO OIDC callback, SAML ACS, and /sso/register's reserved-id check
] as const;

/** Does this auth request read the trusted-provider list? */
export function needsTrustedProviders(request: Request | undefined): boolean {
  if (!request) return false;
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return true; // can't tell: load, the old behaviour
  }
  const rel = pathname.startsWith(AUTH_BASE_PATH) ? pathname.slice(AUTH_BASE_PATH.length) : pathname;
  return TRUSTED_PROVIDER_PATH_PREFIXES.some((p) => rel.startsWith(p));
}

export async function getTrustedSsoProviderIds(request?: Request): Promise<string[]> {
  if (!needsTrustedProviders(request)) {
    noteAuthCacheSkip("sso_trusted_providers");
    return [];
  }
  try {
    return await cache.get();
  } catch {
    // DB unavailable (build-time page-data collection, or a cold failure with
    // nothing cached): trust no providers. Linking falls back to the default
    // verified-email rule; SSO sign-in itself is unaffected.
    return [];
  }
}

export function invalidateTrustedSsoProviders(): void {
  cache.invalidate();
}

/** Better Auth SSO plugin endpoints that write provider rows. */
export function isSsoProviderWritePath(pathname: string): boolean {
  return pathname.startsWith("/api/auth/sso/");
}
