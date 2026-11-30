import { describe, expect, it } from "vitest";

import { overdueDays, testTagSegments } from "./test-tag";

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;

describe("test and tag list", () => {
  it("overdue days: whole days past due, at least 1, only for OVERDUE items", () => {
    expect(overdueDays({ state: "OVERDUE", nextDueDate: NOW - 7 * DAY }, NOW)).toBe(7);
    expect(overdueDays({ state: "OVERDUE", nextDueDate: NOW - 1000 }, NOW)).toBe(1);
    expect(overdueDays({ state: "DUE", nextDueDate: NOW - 7 * DAY }, NOW)).toBeUndefined();
    expect(overdueDays({ state: "OVERDUE", nextDueDate: null }, NOW)).toBeUndefined();
  });

  it("the Overdue segment is the red exception", () => {
    expect(testTagSegments({ overdue: 3 }).find((s) => s.key === "overdue")).toMatchObject({ alert: true, count: 3 });
  });
});
