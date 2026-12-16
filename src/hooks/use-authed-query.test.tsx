// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

// Mock so we can observe exactly what `useQuery` is called with for each auth
// state — that argument (real args vs the "skip" sentinel) IS the fix. `useQuery`
// now comes from the convex-helpers CACHE hooks (Phase 0 keep-alive); `useConvexAuth`
// still comes from convex/react. Mock both modules accordingly.
const useConvexAuth = vi.fn();
const useQuery = vi.fn();
vi.mock("convex/react", () => ({
  useConvexAuth: () => useConvexAuth() as { isLoading: boolean; isAuthenticated: boolean },
}));
vi.mock("convex-helpers/react/cache/hooks", () => ({
  useQuery: (...args: unknown[]) => useQuery(...args) as unknown,
}));

import { useAuthedQuery } from "./use-authed-query";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import {
  deviceReadCacheIdleForTests,
  readDeviceCache,
  resetDeviceReadCacheForTests,
  setDeviceCacheScope,
} from "@/lib/device-read-cache";

// A stand-in FunctionReference — the wrapper only forwards it, never inspects it.
const ref = { __fakeQueryRef: true } as unknown as FunctionReference<"query">;

beforeEach(() => {
  useConvexAuth.mockReset();
  useQuery.mockReset();
  resetDeviceReadCacheForTests(null);
});

describe("useAuthedQuery", () => {
  it("forces 'skip' while the Convex token is not attached (the crash guard)", () => {
    // Before the user token attaches, requireOrgRead* on the server would throw
    // "Unauthorized: authentication required." and crash the page. The wrapper
    // must NOT run the query — it must pass "skip" and ignore the real args.
    useConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    useQuery.mockReturnValue(undefined);

    const { result } = renderHook(() => useAuthedQuery(ref, { projectId: "p1" }));

    expect(useQuery).toHaveBeenCalledWith(ref, "skip");
    expect(result.current).toBeUndefined();
  });

  it("forwards the real args once authenticated (Convex re-runs on auth change)", () => {
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue({ ok: true });

    const { result } = renderHook(() => useAuthedQuery(ref, { projectId: "p1" }));

    expect(useQuery).toHaveBeenCalledWith(ref, { projectId: "p1" });
    expect(result.current).toEqual({ ok: true });
  });

  it("re-skips if auth is later lost (mid-session token-refresh failure)", () => {
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue({ ok: true });
    const { rerender } = renderHook(() => useAuthedQuery(ref, { projectId: "p1" }));
    expect(useQuery).toHaveBeenLastCalledWith(ref, { projectId: "p1" });

    // Convex de-auths the client when a token refresh fails; isAuthenticated flips
    // false. The query must drop back to "skip" rather than re-run and throw.
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: false });
    rerender();
    expect(useQuery).toHaveBeenLastCalledWith(ref, "skip");
  });

  it("keeps a caller-supplied 'skip' skipped even when authenticated", () => {
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue(undefined);

    renderHook(() => useAuthedQuery(ref, "skip"));

    expect(useQuery).toHaveBeenCalledWith(ref, "skip");
  });
});

describe("useAuthedQuery device copy", () => {
  const jobs = makeFunctionReference<"query">("jobs:listPage");

  it("saves the live result, keyed without the `now` snapshot", () => {
    setDeviceCacheScope("u1:o1");
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue([{ id: "j1" }]);
    renderHook(() => useAuthedQuery(jobs, { orgId: "o1", now: 123 }));
    expect(readDeviceCache("c", 'jobs:listPage|{"orgId":"o1"}')).toEqual([{ id: "j1" }]);
  });

  it("shows the saved result before the live one lands (even before auth), then the live one", async () => {
    const backend = {
      read: async () => ({
        scope: "u1:o1",
        entries: [['c:jobs:listPage|{"orgId":"o1"}', { v: [{ id: "saved" }], t: Date.now(), n: 10 }]] as Array<
          [string, { v: unknown; t: number; n: number }]
        >,
      }),
      write: async () => {},
      reset: async () => {},
    };
    resetDeviceReadCacheForTests(backend);
    useConvexAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    useQuery.mockReturnValue(undefined);
    const { result, rerender } = renderHook(() => useAuthedQuery(jobs, { orgId: "o1", now: 999 }));
    expect(result.current).toBeUndefined();

    await act(async () => {
      setDeviceCacheScope("u1:o1");
      await deviceReadCacheIdleForTests();
    });
    expect(result.current).toEqual([{ id: "saved" }]);

    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue([{ id: "live" }]);
    rerender();
    expect(result.current).toEqual([{ id: "live" }]);
  });

  it("does not save a null result", () => {
    setDeviceCacheScope("u1:o1");
    useConvexAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
    useQuery.mockReturnValue(null);
    renderHook(() => useAuthedQuery(jobs, { id: "x" }));
    expect(readDeviceCache("c", 'jobs:listPage|{"id":"x"}')).toBeUndefined();
  });
});
