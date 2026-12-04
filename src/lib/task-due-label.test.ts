// @vitest-environment node
import { describe, expect, test } from "vitest";
import { taskDueLabel } from "@/lib/task-due-label";

const keys = { today: "2026-11-07", tomorrow: "2026-11-08" };

describe("taskDueLabel", () => {
  test("today and tomorrow are words; any other day is weekday, day, month", () => {
    expect(taskDueLabel("2026-11-07T00:00:00.000Z", false, keys)).toBe("Today");
    expect(taskDueLabel("2026-11-08T00:00:00.000Z", false, keys)).toBe("Tomorrow");
    expect(taskDueLabel("2026-11-14T00:00:00.000Z", false, keys)).toMatch(/^Sat,? 14 Nov$/);
  });
  test("overdue follows the day, and an unknown clock never says Today", () => {
    expect(taskDueLabel("2026-11-07T00:00:00.000Z", true, keys)).toBe("Today · overdue");
    // A job day is tagged (`Today · load in`), but overdue wins the tag slot.
    expect(taskDueLabel("2026-11-07T00:00:00.000Z", false, keys, { loadIn: "2026-11-07" })).toBe("Today · load in");
    expect(taskDueLabel("2026-11-07T00:00:00.000Z", true, keys, { loadIn: "2026-11-07" })).toBe("Today · overdue");
    expect(taskDueLabel("2026-11-07T00:00:00.000Z", true)).toMatch(/^Sat,? 7 Nov · overdue$/);
  });
});
