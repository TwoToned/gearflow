import { describe, expect, it } from "vitest";
import { overdueClosedWords, overdueTileSub } from "./overdue-returns-words";

describe("overdue returns words", () => {
  it("names closed jobs only when there are some", () => {
    expect(overdueClosedWords(undefined)).toBeUndefined();
    expect(overdueClosedWords(0)).toBeUndefined();
    expect(overdueClosedWords(1)).toBe("1 on closed job");
    expect(overdueClosedWords(6)).toBe("6 on closed jobs");
  });
  it("the tile's sub-line: all back, items to chase, and the closed jobs among them", () => {
    expect(overdueTileSub({ jobs: 0, lines: 0, closed: 0 })).toBe("all back");
    expect(overdueTileSub({ jobs: 2, lines: 1 })).toBe("1 item to chase");
    expect(overdueTileSub({ jobs: 6, lines: 12, closed: 6 })).toBe("12 items to chase · 6 on closed jobs");
  });
});
