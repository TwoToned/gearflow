import { describe, it, expect } from "vitest";
import { canHandBack, jumpTo, skipCurrent, stillToCheck } from "./check-run";

const item = (id: string, assetId = `a-${id}`, extra: object = {}) => ({ lineItemId: id, assetId, context: "PREP" as const, ...extra });

describe("the scanner's check run", () => {
  const q = [item("A"), item("B"), item("C")];

  it("Skip for now sends the current item to the back, and leaves the last one alone", () => {
    expect(skipCurrent(q, 0).map((i) => i.lineItemId)).toEqual(["B", "C", "A"]);
    expect(skipCurrent(q, 1).map((i) => i.lineItemId)).toEqual(["A", "C", "B"]);
    expect(skipCurrent(q, 2)).toEqual(q);
  });

  it("a scan of an item still to check makes it the current one; a checked or unknown one does not", () => {
    expect(jumpTo(q, 0, { lineItemId: "C", assetId: "a-C" })?.map((i) => i.lineItemId)).toEqual(["C", "A", "B"]);
    expect(jumpTo(q, 1, { lineItemId: "A", assetId: "a-A" })).toBeNull(); // already checked
    expect(jumpTo(q, 0, { lineItemId: "Z" })).toBeNull();
    expect(jumpTo(q, 0, { lineItemId: "B", assetId: "other" })).toBeNull(); // another unit of the line
    expect(jumpTo(q, 1, { lineItemId: "B", assetId: "a-B" })).toEqual(q); // already current
  });

  it("a bulk line (no unit) matches by its line", () => {
    const bulk = [item("A"), item("B", "")];
    expect(jumpTo(bulk, 0, { lineItemId: "B", assetId: "bin-1" })?.[0].lineItemId).toBe("B");
  });

  it("only a plain To pick check can be handed back; a kit, de-prep or return check is one flow", () => {
    expect(canHandBack(item("A"))).toBe(true);
    expect(canHandBack(item("A", "", { kitQueueKitId: "k1" }))).toBe(false);
    expect(canHandBack(item("A", "", { fromDeprep: true }))).toBe(false);
    expect(canHandBack({ ...item("A"), context: "RETURN" })).toBe(false);
    expect(stillToCheck(q, 1).map((i) => i.lineItemId)).toEqual(["B", "C"]);
  });
});
