import { describe, expect, it } from "vitest";

import { dayHeading, historyStream, inMaintenanceWord, laneSpan, laneWindow, todayPercent } from "./asset-record";

describe("lanes", () => {
  const win = laneWindow(new Date(2026, 10, 3, 15).getTime(), 8);
  it("places a booking as a percentage of the window, ends inclusive", () => {
    const span = laneSpan("2026-11-03", "2026-11-03", win)!;
    expect(span.left).toBe(0);
    expect(span.width).toBeCloseTo(100 / 56, 5);
  });
  it("clips a booking that starts before the window and drops one wholly outside", () => {
    expect(laneSpan("2026-10-01", "2026-11-04", win)!.left).toBe(0);
    expect(laneSpan("2026-09-01", "2026-09-30", win)).toBeNull();
    expect(laneSpan("2027-03-01", "2027-03-02", win)).toBeNull();
  });
  it("puts the Today line only inside the window", () => {
    expect(todayPercent(win.start, win)).toBe(0);
    expect(todayPercent(win.end + 1, win)).toBeNull();
  });
});

describe("maintenance words", () => {
  it("Open is the one open definition and Done is Completed", () => {
    expect(inMaintenanceWord("IN_PROGRESS", "open")).toBe(true);
    expect(inMaintenanceWord("COMPLETED", "open")).toBe(false);
    expect(inMaintenanceWord("COMPLETED", "done")).toBe(true);
    expect(inMaintenanceWord(null, "open")).toBe(false);
    expect(inMaintenanceWord(null, "all")).toBe(true);
  });
});

describe("history stream", () => {
  const jobs = [{ id: "j", at: 200, projectId: "p", projectNumber: "#1", projectName: "x", status: "RETURNED", span: "" }];
  const changes = [{ id: "c1", at: 300, who: "Sam", text: "Moved" }, { id: "c2", at: 100, who: null, text: "Created" }];
  it("interleaves newest first and honours the filter word", () => {
    expect(historyStream(jobs, changes, "all").map((e) => e.id)).toEqual(["c1", "j", "c2"]);
    expect(historyStream(jobs, changes, "jobs").map((e) => e.id)).toEqual(["j"]);
    expect(historyStream(jobs, changes, "changes").map((e) => e.id)).toEqual(["c1", "c2"]);
  });
  it("names today and yesterday", () => {
    const now = new Date(2026, 10, 10, 12).getTime();
    expect(dayHeading(now, now, () => "x")).toBe("Today");
    expect(dayHeading(now - 86_400_000, now, () => "x")).toBe("Yesterday");
    expect(dayHeading(now - 5 * 86_400_000, now, () => "5 days")).toBe("5 days");
  });
});
