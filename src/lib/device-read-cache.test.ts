import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  clearDeviceReadCache,
  deviceReadCacheIdleForTests,
  flushDeviceReadCache,
  readDeviceCache,
  resetDeviceReadCacheForTests,
  setDeviceCacheScope,
  subscribeDeviceReadCache,
  writeDeviceCache,
  type DeviceReadCacheBackendForTests,
} from "@/lib/device-read-cache";

type Entry = { v: unknown; t: number; n: number };

/** An in-memory stand-in for IndexedDB that keeps what a previous "run" saved. */
function fakeDevice(initial: { scope: string | null; entries?: Record<string, Entry> } = { scope: null }) {
  const disk = { scope: initial.scope, entries: new Map(Object.entries(initial.entries ?? {})) };
  const backend: DeviceReadCacheBackendForTests = {
    read: async () => ({ scope: disk.scope, entries: [...disk.entries] }),
    write: async (scope, puts, deletes) => {
      disk.scope = scope;
      for (const [k, e] of puts) disk.entries.set(k, e);
      for (const k of deletes) disk.entries.delete(k);
    },
    reset: async (scope) => {
      disk.scope = scope;
      disk.entries.clear();
    },
  };
  return { disk, backend };
}

const now = Date.now();
const saved = (v: unknown, t = now): Entry => ({ v, t, n: 10 });

beforeEach(() => resetDeviceReadCacheForTests(null));

describe("device read cache", () => {
  it("serves nothing until a signed-in scope is set", () => {
    writeDeviceCache("c", "jobs", [1]);
    expect(readDeviceCache("c", "jobs")).toBeUndefined();
  });

  it("loads the copy saved under the same user + org and tells subscribers", async () => {
    const { backend } = fakeDevice({ scope: "u1:o1", entries: { "c:jobs": saved([1, 2]) } });
    resetDeviceReadCacheForTests(backend);
    const listener = vi.fn();
    subscribeDeviceReadCache(listener);
    setDeviceCacheScope("u1:o1");
    await deviceReadCacheIdleForTests();
    expect(readDeviceCache("c", "jobs")).toEqual([1, 2]);
    expect(listener).toHaveBeenCalled();
  });

  it("never serves another user's or org's copy, and wipes it", async () => {
    const { disk, backend } = fakeDevice({ scope: "u1:o1", entries: { "c:jobs": saved([1]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope("u2:o1");
    await deviceReadCacheIdleForTests();
    expect(readDeviceCache("c", "jobs")).toBeUndefined();
    expect(disk.entries.size).toBe(0);
    expect(disk.scope).toBe("u2:o1");
  });

  it("drops entries older than a week", async () => {
    const old = now - 8 * 24 * 60 * 60 * 1000;
    const { backend } = fakeDevice({ scope: "u1:o1", entries: { "c:old": saved([1], old), "c:new": saved([2]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope("u1:o1");
    await deviceReadCacheIdleForTests();
    expect(readDeviceCache("c", "old")).toBeUndefined();
    expect(readDeviceCache("c", "new")).toEqual([2]);
  });

  it("keeps a write made before the copy finished loading", async () => {
    const { backend } = fakeDevice({ scope: "u1:o1", entries: { "c:jobs": saved(["old"]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope("u1:o1");
    writeDeviceCache("c", "jobs", ["live"]);
    await deviceReadCacheIdleForTests();
    expect(readDeviceCache("c", "jobs")).toEqual(["live"]);
  });

  it("saves writes to the device on flush, and forgets null results", async () => {
    const { disk, backend } = fakeDevice({ scope: "u1:o1", entries: { "c:gone": saved([1]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope("u1:o1");
    await deviceReadCacheIdleForTests();
    writeDeviceCache("s", "counts", { a: 1 });
    writeDeviceCache("c", "gone", null);
    flushDeviceReadCache();
    await deviceReadCacheIdleForTests();
    expect(disk.entries.get("s:counts")?.v).toEqual({ a: 1 });
    expect(disk.entries.has("c:gone")).toBe(false);
    expect(readDeviceCache("c", "gone")).toBeUndefined();
  });

  it("ignores a result fetched under an older scope", () => {
    setDeviceCacheScope("u1:o2");
    writeDeviceCache("s", "counts", { a: 1 }, "u1:o1");
    expect(readDeviceCache("s", "counts")).toBeUndefined();
  });

  it("skips results too big to keep", () => {
    setDeviceCacheScope("u1:o1");
    writeDeviceCache("c", "huge", "x".repeat(300 * 1024));
    expect(readDeviceCache("c", "huge")).toBeUndefined();
  });

  it("keeps at most 300 entries, dropping the oldest", () => {
    setDeviceCacheScope("u1:o1");
    for (let i = 0; i < 305; i++) writeDeviceCache("c", `k${i}`, i);
    expect(readDeviceCache("c", "k0")).toBeUndefined();
    expect(readDeviceCache("c", "k304")).toBe(304);
  });

  it("wipes the device copy on sign-out", async () => {
    const { disk, backend } = fakeDevice({ scope: "u1:o1", entries: { "c:jobs": saved([1]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope("u1:o1");
    await deviceReadCacheIdleForTests();
    clearDeviceReadCache();
    await deviceReadCacheIdleForTests();
    expect(readDeviceCache("c", "jobs")).toBeUndefined();
    expect(disk.entries.size).toBe(0);
    expect(disk.scope).toBeNull();
  });

  it("wipes the device copy when the session settles signed out", async () => {
    const { disk, backend } = fakeDevice({ scope: "u1:o1", entries: { "c:jobs": saved([1]) } });
    resetDeviceReadCacheForTests(backend);
    setDeviceCacheScope(":");
    await deviceReadCacheIdleForTests();
    expect(disk.entries.size).toBe(0);
  });
});
