import { describe, it, expect, vi, beforeEach } from "vitest";
import { resetSharedTtlValueCaches } from "./ttl-value-cache";

const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: { ssoProvider: { findMany: (...a: unknown[]) => findMany(...a) } },
}));
const capture = vi.fn();
vi.mock("@/lib/posthog-server", () => ({ captureServerEvent: (...a: unknown[]) => capture(...a) }));

const req = (path: string) => new Request(`https://flow.example${path}`);
const LINKING = req("/api/auth/sso/callback/okta-1");

describe("getTrustedSsoProviderIds", () => {
  beforeEach(async () => {
    vi.resetModules();
    resetSharedTtlValueCaches();
    (await import("./auth-cache-telemetry")).resetAuthCacheTelemetry();
    findMany.mockReset();
    capture.mockReset();
  });

  it("runs ONE query for a burst of linking requests, then serves from memory", async () => {
    findMany.mockResolvedValue([{ providerId: "okta-1" }, { providerId: "entra-2" }]);
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    const burst = await Promise.all([1, 2, 3, 4].map(() => getTrustedSsoProviderIds(LINKING)));
    expect(burst.every((ids) => ids.join() === "okta-1,entra-2")).toBe(true);
    await getTrustedSsoProviderIds(LINKING);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("never touches the DB for hot non-linking paths or the init-time call", async () => {
    findMany.mockResolvedValue([{ providerId: "okta-1" }]);
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    for (const p of ["/api/auth/get-session", "/api/auth/token", "/api/auth/jwks", "/api/auth/organization/list"]) {
      expect(await getTrustedSsoProviderIds(req(p))).toEqual([]);
    }
    expect(await getTrustedSsoProviderIds(undefined)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("shares ONE cache across module copies (Next layers, two Better Auth instances)", async () => {
    findMany.mockResolvedValue([{ providerId: "okta-1" }]);
    const a = await import("./sso-trusted-providers");
    vi.resetModules(); // a second evaluation of the module, as another bundle layer would do
    const b = await import("./sso-trusted-providers");
    expect(a).not.toBe(b);
    await Promise.all([a.getTrustedSsoProviderIds(LINKING), b.getTrustedSsoProviderIds(LINKING)]);
    await b.getTrustedSsoProviderIds(LINKING);
    expect(findMany).toHaveBeenCalledTimes(1);
    findMany.mockResolvedValue([{ providerId: "new-idp" }]);
    a.invalidateTrustedSsoProviders(); // an invalidation in one copy reaches the other
    expect(await b.getTrustedSsoProviderIds(LINKING)).toEqual(["new-idp"]);
  });

  it("invalidation makes a just-registered provider trusted on the next request", async () => {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ providerId: "new-idp" }]);
    const { getTrustedSsoProviderIds, invalidateTrustedSsoProviders } = await import("./sso-trusted-providers");
    expect(await getTrustedSsoProviderIds(LINKING)).toEqual([]);
    invalidateTrustedSsoProviders();
    expect(await getTrustedSsoProviderIds(LINKING)).toEqual(["new-idp"]);
  });

  it("trusts no providers when the DB is unreachable and nothing is cached", async () => {
    findMany.mockRejectedValue(new Error("no db at build time"));
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    expect(await getTrustedSsoProviderIds(LINKING)).toEqual([]);
  });

  it("reports each load to PostHog with the skips and hits since the last one", async () => {
    findMany.mockResolvedValue([{ providerId: "okta-1" }]);
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    await getTrustedSsoProviderIds(req("/api/auth/get-session"));
    await getTrustedSsoProviderIds(LINKING);
    await getTrustedSsoProviderIds(LINKING);
    expect(capture).toHaveBeenCalledTimes(1);
    const [event, props] = capture.mock.calls[0];
    expect(event).toBe("auth_cache");
    expect(props).toMatchObject({ cache: "sso_trusted_providers", trigger: "load", outcome: "ok", first_load: true, misses: 1, skipped: 1 });
    expect(typeof props.instance_id).toBe("string");
  });

  it("treats every Better Auth /sso/ endpoint as a provider write path", async () => {
    const { isSsoProviderWritePath } = await import("./sso-trusted-providers");
    expect(isSsoProviderWritePath("/api/auth/sso/register")).toBe(true);
    expect(isSsoProviderWritePath("/api/auth/sso/update-provider")).toBe(true);
    expect(isSsoProviderWritePath("/api/auth/get-session")).toBe(false);
  });
});

describe("needsTrustedProviders", () => {
  it("loads on every path that links an account or checks reserved ids", async () => {
    const { needsTrustedProviders } = await import("./sso-trusted-providers");
    for (const p of [
      "/api/auth/callback/google",
      "/api/auth/callback/google/oauth-proxy",
      "/api/auth/oauth-proxy-callback",
      "/api/auth/oauth2/callback/x",
      "/api/auth/sign-in/social",
      "/api/auth/link-social",
      "/api/auth/one-tap/callback",
      "/api/auth/sso/callback/okta",
      "/api/auth/sso/saml2/sp/acs/okta",
      "/api/auth/sso/register",
    ]) {
      expect(needsTrustedProviders(req(p)), p).toBe(true);
    }
    for (const p of ["/api/auth/get-session", "/api/auth/token", "/api/auth/jwks", "/api/auth/sign-in/email"]) {
      expect(needsTrustedProviders(req(p)), p).toBe(false);
    }
    expect(needsTrustedProviders(undefined)).toBe(false);
  });
});
