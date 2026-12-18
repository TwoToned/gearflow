import { describe, it, expect } from "vitest";
import { offlineStatusText, SERVER_OFFLINE_STATUS } from "./status";

const s = SERVER_OFFLINE_STATUS;

describe("offline status words", () => {
  it("says nothing when online with nothing to send", () => {
    expect(offlineStatusText(s)).toBeNull();
  });
  it("names the waiting scans offline and online, and the sync", () => {
    expect(offlineStatusText({ ...s, online: false })).toBe("Offline");
    expect(offlineStatusText({ ...s, online: false, waiting: 12 })).toBe("Offline · 12 waiting");
    expect(offlineStatusText({ ...s, syncing: true })).toBe("Syncing…");
    expect(offlineStatusText({ ...s, waiting: 3 })).toBe("3 waiting");
  });
});
