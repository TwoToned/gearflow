import { describe, expect, it } from "vitest";
import { shouldGoBack } from "@/components/layout/edge-swipe-back";

describe("shouldGoBack", () => {
  it("goes back past 80px or on a flick, never on a leftward drag", () => {
    expect(shouldGoBack(40, 0.1)).toBe(false);
    expect(shouldGoBack(100, 0.1)).toBe(true);
    expect(shouldGoBack(30, 0.9)).toBe(true);
    expect(shouldGoBack(-100, 2)).toBe(false);
  });
});
