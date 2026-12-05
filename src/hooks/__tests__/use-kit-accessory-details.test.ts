import { describe, it, expect } from "vitest";
import { kitExtrasAsDetails } from "@/hooks/use-kit-accessory-details";

describe("kitExtrasAsDetails", () => {
  it("keys a stock extra by its bulk asset and a typed extra by k:<rowId>; absent inclusion is DEFAULT", () => {
    const rows = [
      { id: "r1", bulkAssetId: "ba1", quantity: 2 },
      { id: "r2", name: "Gaffer tape", quantity: 1, inclusion: "OPTIONAL" },
    ] as never;
    const out = kitExtrasAsDetails(rows, new Map([["ba1", "XLR"]]));
    expect(out.map((a) => [a.id, a.bulkAssetId, a.inclusion, a.modelName])).toEqual([
      ["r1", "ba1", "DEFAULT", "XLR"],
      ["r2", "k:r2", "OPTIONAL", "Gaffer tape"],
    ]);
  });
});
