// @vitest-environment jsdom
// UX sweep 6: a warehouse job opened from the floor (no `?stage=`) lands where its gear is, not on an empty To pick.
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { openingStage, stageInUrl, useOpeningStage } from "./use-opening-stage";

const counts = (over: Partial<Record<"pick" | "prepped" | "out" | "returned" | "deprepped", number>> = {}) =>
  ({ pick: 0, prepped: 0, out: 0, returned: 0, deprepped: 0, ...over });
const params = (q: string) => new URLSearchParams(q);

describe("openingStage", () => {
  it("the first stage holding lines, in work order; To pick when there is none", () => {
    expect(openingStage(counts({ pick: 3, out: 5 }))).toBe("pick");
    expect(openingStage(counts({ prepped: 2, out: 5 }))).toBe("prepped");
    expect(openingStage(counts({ out: 23, returned: 1 }))).toBe("out");
    expect(openingStage(counts({ deprepped: 9 }))).toBe("deprepped");
    expect(openingStage(counts())).toBe("pick");
  });
});

describe("stageInUrl", () => {
  it("a `?stage=` or an old `?tab=` deep link has chosen; nothing else has", () => {
    expect(stageInUrl(params("stage=pick"))).toBe(true);
    expect(stageInUrl(params("tab=check-in"))).toBe(true);
    expect(stageInUrl(params("q=x"))).toBe(false);
  });
});

describe("useOpeningStage", () => {
  it("waits for the counts, applies once, then leaves the stage to the user", () => {
    const apply = vi.fn();
    const { rerender } = renderHook(({ c }) => useOpeningStage(false, c, apply), { initialProps: { c: null as ReturnType<typeof counts> | null } });
    expect(apply).not.toHaveBeenCalled();
    rerender({ c: counts({ out: 23 }) });
    expect(apply).toHaveBeenCalledExactlyOnceWith("out");
    rerender({ c: counts({ returned: 23 }) });
    expect(apply).toHaveBeenCalledOnce();
  });

  it("never overrides a stage the URL chose, and stays put when To pick is right", () => {
    const apply = vi.fn();
    renderHook(() => useOpeningStage(true, counts({ out: 23 }), apply));
    renderHook(() => useOpeningStage(false, counts({ pick: 4 }), apply));
    expect(apply).not.toHaveBeenCalled();
  });
});
