import { describe, expect, it } from "vitest";
import { gatePrefill, gateSettlesItself, pickNarrowing } from "./scan-accessory-choice";

const opts = [
  { optional: false, assetIds: ["cable"] },
  { optional: true, assetIds: ["clamp"] },
];

describe("pickNarrowing", () => {
  it("asks only under Ask", () => expect(pickNarrowing("ask", opts)).toBeNull());
  it("All packs the full roll-up", () => expect(pickNarrowing("all", opts)).toEqual({}));
  it("Item only packs the parent alone", () => expect(pickNarrowing("item", opts)).toEqual({ includeAccessoryIds: [] }));
  it("Defaults narrows to the DEFAULT accessories", () => expect(pickNarrowing("defaults", opts)).toEqual({ includeAccessoryIds: ["cable"] }));
  it("Defaults with no OPTIONAL is the full roll-up", () => expect(pickNarrowing("defaults", [opts[0]])).toEqual({}));
});

describe("gatePrefill", () => {
  const rows = [{ id: "a", tier: "DEFAULT" as const }, { id: "b", tier: "OPTIONAL" as const }];
  it("Ask decides nothing", () => expect(gatePrefill("ask", rows)).toEqual({}));
  it("Defaults packs DEFAULT and leaves OPTIONAL", () => expect(gatePrefill("defaults", rows)).toEqual({ a: { action: "pack" }, b: { action: "leave" } }));
  it("All packs both", () => expect(gatePrefill("all", rows)).toEqual({ a: { action: "pack" }, b: { action: "pack" } }));
  it("Item only leaves both", () => expect(gatePrefill("item", rows)).toEqual({ a: { action: "leave" }, b: { action: "leave" } }));

  it("settles itself only when every row is an OPTIONAL left behind", () => {
    expect(gateSettlesItself([rows[1]], gatePrefill("defaults", [rows[1]]))).toBe(true);
    expect(gateSettlesItself(rows, gatePrefill("item", rows))).toBe(false); // the DEFAULT needs its reason
    expect(gateSettlesItself([rows[1]], gatePrefill("all", [rows[1]]))).toBe(false); // packing asks first
    expect(gateSettlesItself([], {})).toBe(false);
  });
});
