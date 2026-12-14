import { describe, it, expect, vi } from "vitest";
import { createTtlValueCache } from "./ttl-value-cache";

function clock(start = 1_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("createTtlValueCache", () => {
  it("serves the cached value inside the TTL and reloads after it", async () => {
    const c = clock();
    const load = vi.fn().mockResolvedValueOnce(["a"]).mockResolvedValueOnce(["b"]);
    const cache = createTtlValueCache({ ttlMs: 100, load, now: c.now });
    expect(await cache.get()).toEqual(["a"]);
    c.advance(99);
    expect(await cache.get()).toEqual(["a"]);
    c.advance(1);
    expect(await cache.get()).toEqual(["b"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("dedupes concurrent misses into ONE load (the page-load burst)", async () => {
    let resolve!: (v: string[]) => void;
    const load = vi.fn(() => new Promise<string[]>((r) => (resolve = r)));
    const cache = createTtlValueCache({ ttlMs: 100, load });
    const all = Promise.all([cache.get(), cache.get(), cache.get()]);
    resolve(["x"]);
    expect(await all).toEqual([["x"], ["x"], ["x"]]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("serves the last value when a reload fails, and throws only with nothing to serve", async () => {
    const c = clock();
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce(["ok"])
      .mockRejectedValueOnce(new Error("db down again"));
    const cache = createTtlValueCache({ ttlMs: 10, load, now: c.now });
    await expect(cache.get()).rejects.toThrow("db down");
    expect(await cache.get()).toEqual(["ok"]);
    c.advance(10);
    expect(await cache.get()).toEqual(["ok"]);
  });

  it("invalidate() forces the next read to load, and a load started before it is not cached", async () => {
    let resolveFirst!: (v: string[]) => void;
    const load = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string[]>((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(["fresh"])
      .mockResolvedValueOnce(["later"]);
    const cache = createTtlValueCache({ ttlMs: 1_000, load });
    const pending = cache.get();
    cache.invalidate();
    resolveFirst(["pre-write"]);
    expect(await pending).toEqual(["pre-write"]);
    // The pre-write result was not stored: this read loads again.
    expect(await cache.get()).toEqual(["fresh"]);
    expect(await cache.get()).toEqual(["fresh"]);
    cache.invalidate();
    expect(await cache.get()).toEqual(["later"]);
  });
});

describe("createTtlValueCache shareKey + stats", () => {
  it("returns the SAME cache for the same shareKey (one per process)", async () => {
    const { resetSharedTtlValueCaches } = await import("./ttl-value-cache");
    resetSharedTtlValueCaches();
    const load = vi.fn().mockResolvedValue(1);
    const a = createTtlValueCache({ ttlMs: 1000, load, shareKey: "k" });
    const b = createTtlValueCache({ ttlMs: 1000, load: vi.fn(), shareKey: "k" });
    expect(a).toBe(b);
    await Promise.all([a.get(), b.get()]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(createTtlValueCache({ ttlMs: 1000, load, shareKey: "other" })).not.toBe(a);
    resetSharedTtlValueCaches();
  });

  it("counts hits, misses, joins and errors, and reports each load with the counts since the last", async () => {
    const c = clock();
    const onLoad = vi.fn();
    let fail = false;
    const cache = createTtlValueCache({
      ttlMs: 10,
      now: c.now,
      onLoad,
      load: () => (fail ? Promise.reject(new Error("x")) : Promise.resolve("v")),
    });
    await Promise.all([cache.get(), cache.get()]); // miss + joined
    await cache.get(); // hit
    await cache.get(); // hit
    c.advance(10);
    fail = true;
    await cache.get(); // miss, error -> stale value
    expect(cache.stats()).toEqual({ hits: 2, misses: 2, joined: 1, errors: 1 });
    expect(onLoad).toHaveBeenCalledTimes(2);
    expect(onLoad.mock.calls[0][0]).toMatchObject({ ok: true, first: true, since: { misses: 1, joined: 1, hits: 0 } });
    expect(onLoad.mock.calls[1][0]).toMatchObject({ ok: false, first: false, since: { hits: 2, misses: 1, errors: 1 } });
  });

  it("a throwing onLoad never breaks the read", async () => {
    const cache = createTtlValueCache({ ttlMs: 10, load: async () => 1, onLoad: () => { throw new Error("telemetry"); } });
    expect(await cache.get()).toBe(1);
  });
});
