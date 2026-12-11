import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { withJwksResponseCache } from "@/lib/jwks-route-cache";
import {
  invalidateTrustedSsoProviders,
  isSsoProviderWritePath,
} from "@/lib/sso-trusted-providers";
import { invalidateOrgLoginInfoCache } from "@/lib/org-login-info-cache";

const handlers = toNextJsHandler(auth);

// GET /api/auth/jwks is memoized in-process + served with Cache-Control (#803):
// Convex fetches it to verify the token on every function call, and Better
// Auth's own handler is an uncached DB read per request. All other auth routes
// pass through untouched. See src/lib/jwks-route-cache.ts for the full policy.
export const GET = withJwksResponseCache(handlers.GET);

// Better Auth's SSO plugin writes provider rows itself (register / update /
// delete under /api/auth/sso/*), bypassing src/server/sso.ts. Drop the two
// in-process caches that read those rows once the write has run, so a
// just-registered provider is trusted for account linking and shown on the
// login page on the very next request instead of after their TTLs.
export async function POST(request: Request): Promise<Response> {
  const response = await handlers.POST(request);
  if (isSsoProviderWritePath(new URL(request.url).pathname)) {
    invalidateTrustedSsoProviders();
    invalidateOrgLoginInfoCache();
  }
  return response;
}
