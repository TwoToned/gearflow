// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useServerQuery } from "./use-server-query";
import { resetServerQueryCacheForTests, setServerQueryScope } from "@/lib/server-query-cache";
import {
  deviceReadCacheIdleForTests,
  readDeviceCache,
  resetDeviceReadCacheForTests,
} from "@/lib/device-read-cache";

afterEach(() => {
  resetServerQueryCacheForTests();
  resetDeviceReadCacheForTests(null);
});

describe("useServerQuery", () => {
  it("fetches on mount and exposes the resolved data", async () => {
    const { result } = renderHook(() =>
      useServerQuery({ queryKey: ["k", 1], queryFn: async () => "value" })
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toBe("value");
    expect(result.current.error).toBeNull();
  });

  it("does not fetch when disabled", async () => {
    const queryFn = vi.fn(async () => "value");
    const { result } = renderHook(() =>
      useServerQuery({ queryKey: ["k"], queryFn, enabled: false })
    );

    // Give any stray microtask a chance to run.
    await act(async () => {});
    expect(queryFn).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("refetches and clears data when the key changes (per-key isolation)", async () => {
    const queryFn = vi.fn(async (key: string) => `data-for-${key}`);
    const { result, rerender } = renderHook(
      ({ k }: { k: string }) =>
        useServerQuery({ queryKey: ["item", k], queryFn: () => queryFn(k) }),
      { initialProps: { k: "a" } }
    );

    await waitFor(() => expect(result.current.data).toBe("data-for-a"));

    rerender({ k: "b" });
    // Data must clear immediately on key change — never surface "a" under "b".
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data).toBe("data-for-b"));
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("does NOT refetch when only queryFn identity changes (key is the cache id)", async () => {
    const calls: string[] = [];
    const { result, rerender } = renderHook(
      ({ tag }: { tag: string }) =>
        useServerQuery({
          queryKey: ["stable"],
          queryFn: async () => {
            calls.push(tag);
            return tag;
          },
        }),
      { initialProps: { tag: "first" } }
    );

    await waitFor(() => expect(result.current.data).toBe("first"));
    rerender({ tag: "second" }); // new closure, same key
    await act(async () => {});
    expect(calls).toEqual(["first"]);
    expect(result.current.data).toBe("first");
  });

  it("captures fetch errors", async () => {
    const { result } = renderHook(() =>
      useServerQuery({
        queryKey: ["err"],
        queryFn: async () => {
          throw new Error("boom");
        },
      })
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toBe("boom");
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("ignores a stale in-flight resolution after the key changes", async () => {
    let resolveA: (v: string) => void = () => {};
    const gateA = new Promise<string>((res) => {
      resolveA = res;
    });
    const queryFn = (k: string) =>
      k === "a" ? gateA : Promise.resolve(`data-${k}`);

    const { result, rerender } = renderHook(
      ({ k }: { k: string }) =>
        useServerQuery({ queryKey: ["x", k], queryFn: () => queryFn(k) }),
      { initialProps: { k: "a" } }
    );

    rerender({ k: "b" });
    await waitFor(() => expect(result.current.data).toBe("data-b"));

    // The slow "a" fetch resolves late — it must NOT clobber "b".
    await act(async () => {
      resolveA("data-a");
    });
    expect(result.current.data).toBe("data-b");
  });

  it("refetch() re-runs the query function", async () => {
    let n = 0;
    const { result } = renderHook(() =>
      useServerQuery({ queryKey: ["count"], queryFn: async () => ++n })
    );

    await waitFor(() => expect(result.current.data).toBe(1));
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.data).toBe(2));
  });

  it("shows the cached result at once on remount, then swaps in the fresh read", async () => {
    let n = 0;
    const queryFn = async () => `v${++n}`;
    const first = renderHook(() => useServerQuery({ queryKey: ["revisit"], queryFn }));
    await waitFor(() => expect(first.result.current.data).toBe("v1"));
    first.unmount();

    const second = renderHook(() => useServerQuery({ queryKey: ["revisit"], queryFn }));
    // No loading flash: the last result is there on the first render.
    expect(second.result.current.isLoading).toBe(false);
    expect(second.result.current.data).toBe("v1");
    // The background read lands and replaces it.
    await waitFor(() => expect(second.result.current.data).toBe("v2"));
  });

  it("never shows a cached result across a user or org change", async () => {
    setServerQueryScope("user-1:org-a");
    const first = renderHook(() => useServerQuery({ queryKey: ["prefs"], queryFn: async () => "org-a data" }));
    await waitFor(() => expect(first.result.current.data).toBe("org-a data"));
    first.unmount();

    setServerQueryScope("user-1:org-b");
    const second = renderHook(() => useServerQuery({ queryKey: ["prefs"], queryFn: async () => "org-b data" }));
    expect(second.result.current.isLoading).toBe(true);
    expect(second.result.current.data).toBeUndefined();
    await waitFor(() => expect(second.result.current.data).toBe("org-b data"));
  });

  it("does not cache a read that started before the scope changed", async () => {
    setServerQueryScope("user-1:org-a");
    let resolve!: (v: string) => void;
    const gate = new Promise<string>((r) => (resolve = r));
    const first = renderHook(() => useServerQuery({ queryKey: ["slow"], queryFn: () => gate }));
    setServerQueryScope("user-1:org-b");
    await act(async () => resolve("org-a data"));
    first.unmount();

    const second = renderHook(() => useServerQuery({ queryKey: ["slow"], queryFn: async () => "org-b data" }));
    expect(second.result.current.data).toBeUndefined();
    await waitFor(() => expect(second.result.current.data).toBe("org-b data"));
  });
});

describe("useServerQuery device copy", () => {
  it("shows the result saved on the device until its own read lands", async () => {
    const backend = {
      read: async () => ({
        scope: "u1:o1",
        entries: [['s:["counts"]', { v: { n: 1 }, t: Date.now(), n: 10 }]] as Array<
          [string, { v: unknown; t: number; n: number }]
        >,
      }),
      write: async () => {},
      reset: async () => {},
    };
    resetDeviceReadCacheForTests(backend);
    await act(async () => {
      setServerQueryScope("u1:o1");
      await deviceReadCacheIdleForTests();
    });
    let resolve: (v: { n: number }) => void = () => {};
    const { result } = renderHook(() =>
      useServerQuery({ queryKey: ["counts"], queryFn: () => new Promise<{ n: number }>((r) => (resolve = r)) }),
    );
    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.isLoading).toBe(false);
    await act(async () => resolve({ n: 2 }));
    expect(result.current.data).toEqual({ n: 2 });
    expect(readDeviceCache("s", '["counts"]')).toEqual({ n: 2 });
  });
});
