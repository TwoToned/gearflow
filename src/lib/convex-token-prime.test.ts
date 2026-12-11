// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  convexTokenOrgId,
  hasPrimedConvexToken,
  primeConvexToken,
  resetConvexTokenPrimeForTests,
  subscribePrimedConvexToken,
  takePrimedConvexToken,
} from "@/lib/convex-token-prime";

const NOW = 1_800_000_000_000;
function jwt(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "ES256" })}.${b64(payload)}.sig`;
}
const fresh = (orgId?: string) => jwt({ exp: NOW / 1000 + 900, ...(orgId ? { orgId } : {}) });

afterEach(() => resetConvexTokenPrimeForTests());

describe("convex token prime", () => {
  it("hands the primed token out once, then closes", () => {
    const token = fresh("org_a");
    primeConvexToken(token, NOW);
    expect(hasPrimedConvexToken()).toBe(true);
    expect(takePrimedConvexToken(NOW)).toBe(token);
    expect(takePrimedConvexToken(NOW)).toBeNull();
    // A later prime (router.refresh) is ignored: it could carry an old org after a switch.
    primeConvexToken(fresh("org_b"), NOW);
    expect(hasPrimedConvexToken()).toBe(false);
  });

  it("never stores or hands out a token near expiry", () => {
    primeConvexToken(jwt({ exp: NOW / 1000 + 30 }), NOW);
    expect(hasPrimedConvexToken()).toBe(false);
    primeConvexToken(fresh(), NOW);
    expect(takePrimedConvexToken(NOW + 15 * 60_000)).toBeNull();
  });

  it("ignores a token that is not a JWT", () => {
    primeConvexToken("not-a-jwt", NOW);
    expect(hasPrimedConvexToken()).toBe(false);
  });

  it("notifies subscribers when filled and when taken", () => {
    const l = vi.fn();
    const off = subscribePrimedConvexToken(l);
    primeConvexToken(fresh(), NOW);
    takePrimedConvexToken(NOW);
    off();
    expect(l).toHaveBeenCalledTimes(2);
  });

  it("reads the org claim", () => {
    expect(convexTokenOrgId(fresh("org_a"))).toBe("org_a");
    expect(convexTokenOrgId(fresh())).toBeNull();
    expect(convexTokenOrgId(null)).toBeNull();
  });

  it("is a no-op on the server, where module state is shared by every request", () => {
    vi.stubGlobal("window", undefined);
    try {
      primeConvexToken(fresh("org_a"), NOW);
      expect(hasPrimedConvexToken()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
