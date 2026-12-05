import { describe, expect, test } from "vitest";
import { kitAccessoryAddSchema, kitAccessoryUpdateSchema } from "./kit-accessory";

describe("kitAccessoryAddSchema (mirrors convex/kitAccessoriesWrites.ts)", () => {
  test("accepts a stock item or a typed name, defaulting to DEFAULT", () => {
    expect(kitAccessoryAddSchema.parse({ bulkAssetId: "b1", quantity: 2 })).toMatchObject({ inclusion: "DEFAULT", quantity: 2 });
    expect(kitAccessoryAddSchema.parse({ name: "  Tape ", quantity: "3" })).toMatchObject({ name: "Tape", quantity: 3 });
  });

  test.each([
    ["neither", { quantity: 1 }],
    ["both", { bulkAssetId: "b1", name: "x", quantity: 1 }],
    ["quantity 0", { name: "x", quantity: 0 }],
    ["quantity 1000", { name: "x", quantity: 1000 }],
    ["fractional quantity", { name: "x", quantity: 1.5 }],
    ["name over 120", { name: "x".repeat(121), quantity: 1 }],
    ["blank name", { name: "   ", quantity: 1 }],
  ])("rejects %s", (_l, input) => {
    expect(kitAccessoryAddSchema.safeParse(input).success).toBe(false);
  });

  test("the update shape is the editable subset, all optional", () => {
    expect(kitAccessoryUpdateSchema.parse({})).toEqual({});
    expect(kitAccessoryUpdateSchema.safeParse({ quantity: 1000 }).success).toBe(false);
    expect(kitAccessoryUpdateSchema.parse({ name: "ignored" })).toEqual({});
  });
});
