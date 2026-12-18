import { describe, it, expect } from "vitest";
import { inSyncWindow, isOfflineLocked } from "./policy";

const DAY = 24 * 60 * 60 * 1000;
const now = 100 * DAY;

describe("offline sync window", () => {
  it("keeps jobs from 7 days back to 30 days ahead", () => {
    expect(inSyncWindow(now - 10 * DAY, now - 7 * DAY, now)).toBe(true);
    expect(inSyncWindow(now - 10 * DAY, now - 7 * DAY - 1, now)).toBe(false);
    expect(inSyncWindow(now + 30 * DAY, now + 32 * DAY, now)).toBe(true);
    expect(inSyncWindow(now + 30 * DAY + 1, now + 32 * DAY, now)).toBe(false);
  });

  it("keeps a long job that spans the whole window", () => {
    expect(inSyncWindow(now - 60 * DAY, now + 60 * DAY, now)).toBe(true);
  });

  it("keeps an undated job and uses one end when only one is set", () => {
    expect(inSyncWindow(null, null, now)).toBe(true);
    expect(inSyncWindow(new Date(now + DAY).toISOString(), null, now)).toBe(true);
    expect(inSyncWindow(null, now - 20 * DAY, now)).toBe(false);
  });
});

describe("offline lock", () => {
  it("locks after 7 days or before the first online sign-in", () => {
    expect(isOfflineLocked(null, now)).toBe(true);
    expect(isOfflineLocked(now - 7 * DAY, now)).toBe(false);
    expect(isOfflineLocked(now - 7 * DAY - 1, now)).toBe(true);
  });
});
