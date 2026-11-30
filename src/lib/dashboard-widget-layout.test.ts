import { describe, expect, it } from "vitest";
import { activityColumns, hasTopRule, needsAttentionColumns } from "./dashboard-widget-layout";

describe("dashboard widget layout", () => {
  it("activity is 1 / 2 / 3 columns by widget width", () => {
    expect([4, 5, 6, 8, 9, 12].map(activityColumns)).toEqual([1, 1, 2, 2, 3, 3]);
  });
  it("needs attention is two columns from 6 wide", () => {
    expect([4, 5, 6, 12].map(needsAttentionColumns)).toEqual([1, 1, 2, 2]);
  });
  it("only the first grid row has no top rule", () => {
    expect([0, 1, 2, 3].map((i) => hasTopRule(i, 2))).toEqual([false, false, true, true]);
  });
});
