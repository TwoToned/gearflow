import { describe, expect, it } from "vitest";

import { assetSegmentCounts } from "./assetAttention";

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;

describe("assetSegmentCounts", () => {
  const rows = [
    { id: "a", status: "AVAILABLE", condition: "GOOD" },
    { id: "b", status: "CHECKED_OUT", condition: "POOR" },
    { id: "c", status: "IN_MAINTENANCE", condition: "GOOD" },
    { id: "d", status: "AVAILABLE", condition: "GOOD" },
    { id: "r", status: "RETIRED", condition: "GOOD", isActive: false },
  ];
  // d is overdue for T&T, a is due next week.
  const due = new Map([
    ["a", NOW + 7 * DAY],
    ["d", NOW - DAY],
  ]);

  it("counts every segment with the same test the filter uses", () => {
    const c = assetSegmentCounts(rows, due, NOW);
    expect(c).toEqual({ all: 4, available: 2, "on-jobs": 1, maintenance: 1, due: 2, attention: 3, retired: 1 });
  });

  it("a retired (inactive) unit counts only under Retired", () => {
    const c = assetSegmentCounts([{ id: "r", status: "RETIRED", isActive: false }], new Map(), NOW);
    expect(c.all).toBe(0);
    expect(c.retired).toBe(1);
  });
});
