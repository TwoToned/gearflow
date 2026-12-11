// @vitest-environment jsdom
/**
 * The Better Auth → Convex bridge's re-auth rule (LCP, R-8.9.3): a new
 * `fetchAccessToken` identity makes Convex pause the socket and re-authenticate,
 * so it must change only when the active org differs from the org IN the token,
 * never when the org merely resolves on a cold load.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchSpy = vi.hoisted(() => ({ calls: 0 }));
const state = vi.hoisted(() => ({
  session: null as unknown,
  isPending: true,
  orgId: undefined as string | undefined,
  token: null as string | null,
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: state.session, isPending: state.isPending }) },
  useActiveOrganization: () => ({ data: state.orgId ? { id: state.orgId } : null }),
}));
vi.mock("@/lib/convex-token-fetch", () => ({
  fetchConvexAccessToken: async () => {
    fetchSpy.calls++;
    return state.token;
  },
}));

import { useBetterAuthForConvex } from "@/components/providers/convex-provider";
import { primeConvexToken, resetConvexTokenPrimeForTests } from "@/lib/convex-token-prime";

function jwt(orgId: string | null): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${b64({ alg: "ES256" })}.${b64({ exp: Date.now() / 1000 + 900, ...(orgId ? { orgId } : {}) })}.sig`;
}

beforeEach(() => {
  resetConvexTokenPrimeForTests();
  state.session = null;
  state.isPending = true;
  state.orgId = undefined;
  state.token = null;
  fetchSpy.calls = 0;
});

describe("useBetterAuthForConvex", () => {
  it("does not re-auth when the org resolves to the token's own org (cold load)", async () => {
    const { result, rerender } = renderHook(() => useBetterAuthForConvex());
    state.session = { user: { id: "u" } };
    state.isPending = false;
    rerender();
    const first = result.current.fetchAccessToken;
    state.token = jwt("org_a");
    await act(async () => { await first(); });
    state.orgId = "org_a";
    rerender();
    expect(result.current.fetchAccessToken).toBe(first);
  });

  it("re-auths once on a real switch, and does not loop if the token keeps the old org", async () => {
    state.session = { user: { id: "u" } };
    state.isPending = false;
    state.orgId = "org_a";
    state.token = jwt("org_a");
    const { result, rerender } = renderHook(() => useBetterAuthForConvex());
    await act(async () => { await result.current.fetchAccessToken(); });
    const before = result.current.fetchAccessToken;

    state.orgId = "org_b";
    rerender();
    const afterSwitch = result.current.fetchAccessToken;
    expect(afterSwitch).not.toBe(before);

    // The server would not mint org_b: the token still says org_a. One re-auth, no loop.
    await act(async () => { await afterSwitch(); });
    expect(result.current.fetchAccessToken).toBe(afterSwitch);
  });

  it("re-auths when OrgActivator picks an org after a token minted without one", async () => {
    state.session = { user: { id: "u" } };
    state.isPending = false;
    state.token = jwt(null);
    const { result, rerender } = renderHook(() => useBetterAuthForConvex());
    await act(async () => { await result.current.fetchAccessToken(); });
    const before = result.current.fetchAccessToken;
    state.orgId = "org_a";
    rerender();
    expect(result.current.fetchAccessToken).not.toBe(before);
  });

  it("a primed token settles auth before the session, and the session landing changes nothing", () => {
    const { result, rerender } = renderHook(() => useBetterAuthForConvex());
    expect(result.current).toMatchObject({ isLoading: true, isAuthenticated: false });
    act(() => primeConvexToken(jwt("org_a")));
    expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: true });
    const fetchBefore = result.current.fetchAccessToken;
    state.session = { user: { id: "u" } };
    state.isPending = false;
    rerender();
    expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: true });
    expect(result.current.fetchAccessToken).toBe(fetchBefore);
  });

  it("the first fetch returns the primed token with no request; later ones go to the endpoint", async () => {
    const primed = jwt("org_a");
    const { result } = renderHook(() => useBetterAuthForConvex());
    act(() => primeConvexToken(primed));
    state.token = jwt("org_a");
    let first: string | null = null;
    await act(async () => { first = await result.current.fetchAccessToken(); });
    expect(first).toBe(primed);
    expect(fetchSpy.calls).toBe(0);
    await act(async () => { await result.current.fetchAccessToken(); });
    expect(fetchSpy.calls).toBe(1);
  });

  it("a primed load whose session resolves to none de-auths", () => {
    const { result, rerender } = renderHook(() => useBetterAuthForConvex());
    act(() => primeConvexToken(jwt("org_a")));
    state.isPending = false;
    rerender();
    expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: false });
  });
});
