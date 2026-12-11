import { describe, it, expect, vi, beforeEach } from "vitest";

const findMany = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: { ssoProvider: { findMany: (...a: unknown[]) => findMany(...a) } },
}));

describe("getTrustedSsoProviderIds", () => {
  beforeEach(() => {
    vi.resetModules();
    findMany.mockReset();
  });

  it("runs ONE query for a burst of auth requests, then serves from memory", async () => {
    findMany.mockResolvedValue([{ providerId: "okta-1" }, { providerId: "entra-2" }]);
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    const burst = await Promise.all([1, 2, 3, 4].map(() => getTrustedSsoProviderIds()));
    expect(burst.every((ids) => ids.join() === "okta-1,entra-2")).toBe(true);
    await getTrustedSsoProviderIds();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("invalidation makes a just-registered provider trusted on the next request", async () => {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ providerId: "new-idp" }]);
    const { getTrustedSsoProviderIds, invalidateTrustedSsoProviders } = await import("./sso-trusted-providers");
    expect(await getTrustedSsoProviderIds()).toEqual([]);
    invalidateTrustedSsoProviders();
    expect(await getTrustedSsoProviderIds()).toEqual(["new-idp"]);
  });

  it("trusts no providers when the DB is unreachable and nothing is cached", async () => {
    findMany.mockRejectedValue(new Error("no db at build time"));
    const { getTrustedSsoProviderIds } = await import("./sso-trusted-providers");
    expect(await getTrustedSsoProviderIds()).toEqual([]);
  });

  it("treats every Better Auth /sso/ endpoint as a provider write path", async () => {
    const { isSsoProviderWritePath } = await import("./sso-trusted-providers");
    expect(isSsoProviderWritePath("/api/auth/sso/register")).toBe(true);
    expect(isSsoProviderWritePath("/api/auth/sso/update-provider")).toBe(true);
    expect(isSsoProviderWritePath("/api/auth/get-session")).toBe(false);
  });
});
