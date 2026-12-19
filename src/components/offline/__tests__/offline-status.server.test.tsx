// @vitest-environment node
import React from "react";
import { describe, it, expect } from "vitest";
import { renderToString } from "react-dom/server";
import { OfflineStatusChip } from "../offline-status";
import { offlineStatusText, SERVER_OFFLINE_STATUS } from "@/lib/offline/status";

describe("offline status on the server", () => {
  it("renders nothing, even though Node's navigator has no onLine", () => {
    // Regression: the server once read `navigator.onLine` (undefined in Node) as offline and printed
    // `Offline` into every page, which then failed hydration and re-rendered the whole app.
    expect(typeof navigator === "undefined" || navigator.onLine === undefined).toBe(true);
    expect(renderToString(<OfflineStatusChip />)).toBe("");
    expect(offlineStatusText(SERVER_OFFLINE_STATUS)).toBeNull();
  });
});
