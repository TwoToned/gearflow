import { describe, expect, it } from "vitest";

import { returnSplitTarget, splitReturnItems, splitStillOut, splitValid } from "./warehouse-return-split";

const line = (over: Record<string, unknown> = {}) =>
  ({ id: "bl", quantity: 10, bulkAssetId: "ba1", model: { name: "Mic belt" }, ...over }) as never;

describe("returnSplitTarget", () => {
  it("one line with several units still out gets a split", () => {
    const keys = Array.from({ length: 10 }, (_, i) => `bl:${i}`);
    expect(returnSplitTarget([line()], keys)).toEqual({ lineItemId: "bl", assetId: undefined, name: "Mic belt", out: 10, offStock: true });
  });
  it("no split for one unit, two lines, a whole-line key or an accessory key", () => {
    expect(returnSplitTarget([line()], ["bl:0"])).toBeNull();
    expect(returnSplitTarget([line(), line({ id: "b2" })], ["bl:0", "bl:1", "b2:0"])).toBeNull();
    expect(returnSplitTarget([line()], ["bl"])).toBeNull();
    expect(returnSplitTarget([line()], ["bl:0", "bl:1", "acc~x"])).toBeNull();
  });
  it("no split for a kit parent (kits return through their own path)", () => {
    expect(returnSplitTarget([line({ kitId: "k1", isKitChild: false })], ["bl:0", "bl:1"])).toBeNull();
  });
});

describe("split counts", () => {
  it("one return item per non-zero condition; notes only on a bad condition", () => {
    expect(splitReturnItems({ lineItemId: "bl" }, { good: 9, damaged: 0, missing: 1 }, "left at venue")).toEqual([
      { lineItemId: "bl", assetId: undefined, returnCondition: "GOOD", quantity: 9 },
      { lineItemId: "bl", assetId: undefined, returnCondition: "MISSING", quantity: 1, notes: "left at venue" },
    ]);
  });
  it("what is not counted stays out; nothing counted or more than out is invalid", () => {
    expect(splitStillOut(10, { good: 9, damaged: 0, missing: 0 })).toBe(1);
    expect(splitValid(10, { good: 9, damaged: 0, missing: 0 })).toBe(true);
    expect(splitValid(10, { good: 0, damaged: 0, missing: 0 })).toBe(false);
    expect(splitValid(10, { good: 9, damaged: 1, missing: 1 })).toBe(false);
    expect(splitValid(10, { good: 1.5, damaged: 0, missing: 0 })).toBe(false);
    expect(splitValid(10, { good: -1, damaged: 2, missing: 0 })).toBe(false);
  });
});
