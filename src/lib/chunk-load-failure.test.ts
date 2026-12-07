import { describe, expect, it } from "vitest";
import { CHUNK_RELOAD_WINDOW_MS, isChunkLoadFailure, shouldReloadForChunk } from "./chunk-load-failure";

describe("isChunkLoadFailure", () => {
  it("recognises the ways a stale chunk fails", () => {
    expect(isChunkLoadFailure(Object.assign(new Error("x"), { name: "ChunkLoadError" }))).toBe(true);
    expect(isChunkLoadFailure(new Error("Failed to load chunk /_next/static/chunks/4251h65_foudc.js from module 277479"))).toBe(true);
    expect(isChunkLoadFailure(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isChunkLoadFailure(new TypeError("Importing a module script failed."))).toBe(true);
  });

  it("leaves every other error alone", () => {
    expect(isChunkLoadFailure(new Error("Unauthorized"))).toBe(false);
    expect(isChunkLoadFailure(null)).toBe(false);
    expect(isChunkLoadFailure(42)).toBe(false);
  });
});

describe("shouldReloadForChunk", () => {
  it("reloads once per window, never in a loop", () => {
    expect(shouldReloadForChunk(null, 1_000_000)).toBe(true);
    expect(shouldReloadForChunk(1_000_000, 1_000_000 + 5_000)).toBe(false);
    expect(shouldReloadForChunk(1_000_000, 1_000_000 + CHUNK_RELOAD_WINDOW_MS + 1)).toBe(true);
    expect(shouldReloadForChunk(Number.NaN, 1_000_000)).toBe(true);
  });
});
