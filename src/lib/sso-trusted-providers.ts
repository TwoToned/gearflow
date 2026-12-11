import "server-only";
import { prisma } from "@/lib/prisma";
import { createTtlValueCache } from "@/lib/ttl-value-cache";

/**
 * The SSO provider ids Better Auth's account linking trusts
 * (`account.accountLinking.trustedProviders` in `src/lib/auth.ts`).
 *
 * Why a cache: better-auth evaluates a FUNCTION-valued `trustedProviders` on
 * every HTTP request its handler serves (`auth/base.mjs`, per-request context
 * clone) — every `/api/auth/get-session`, `/api/auth/token`, `/api/auth/jwks`.
 * Uncached that was an unfiltered `SsoProvider.findMany` per auth request:
 * 754 recorded runs at p95 1.18 s in 30 days, about half of all slow_query
 * time, fired in bursts of 3–4 parallel calls as each page load hit several
 * auth endpoints at once (PostHog, 2026-12-11). The id list changes only when
 * an admin adds or removes a provider.
 *
 * Invalidation: `deleteSSOProvider` (src/server/sso.ts) and every Better Auth
 * `/api/auth/sso/*` POST (register / update / delete, routed through
 * `src/app/api/auth/[...all]/route.ts`) call `invalidateTrustedSsoProviders()`,
 * so a just-registered provider is trusted on the very next request. The TTL
 * only bounds a write that bypasses both (a direct DB edit).
 */
export const TRUSTED_SSO_PROVIDERS_TTL_MS = 60 * 1000;

const cache = createTtlValueCache<string[]>({
  ttlMs: TRUSTED_SSO_PROVIDERS_TTL_MS,
  load: async () => {
    const providers = await prisma.ssoProvider.findMany({ select: { providerId: true } });
    return providers.map((p) => p.providerId);
  },
});

export async function getTrustedSsoProviderIds(): Promise<string[]> {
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
