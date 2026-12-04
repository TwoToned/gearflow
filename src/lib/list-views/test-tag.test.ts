import { describe, expect, it } from "vitest";

import { overdueDays, testTagSegments, testTagViewCsv } from "./test-tag";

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

  it("the registry CSV names the state as its word and leaves untested dates blank", () => {
    const csv = testTagViewCsv([{ id: "t", testTagId: "TT-1", description: "Lead", equipmentClass: null, applianceType: null, profile: null, state: "FAILED", lastTestDate: null, nextDueDate: null, tester: null, linkedAsset: { id: "a", assetTag: "AV-1" } }]);
    expect(csv.split("\n")[1]).toBe("TT-1,Lead,,,,Failed,,,,AV-1");
  });
});
