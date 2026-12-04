import { describe, expect, it } from "vitest";
import { contentsList, contentsOf, contentsSegmentsFor } from "./location-record";

const items = contentsOf({
  assets: [
    { id: "a1", assetTag: "A-1", status: "AVAILABLE", model: { name: "Par" }, binId: null, binName: null },
    { id: "a2", assetTag: "A-2", status: "AVAILABLE", model: { name: "Par" }, binId: "b2", binName: "B2", inCase: { id: "k1", assetTag: "K-1" } },
    { id: "a3", assetTag: "A-3", status: "CHECKED_OUT", model: { name: "Fresnel" }, binId: "b4", binName: "B4", job: { id: "p1", number: "#2341", name: "Hilton gala" } },
  ],
  bulkAssets: [],
  kits: [{ id: "k1", assetTag: "K-1", name: "Mic case", status: "AVAILABLE", binId: "b2", binName: "B2" }],
});

describe("Contents with bins' gear", () => {
  it("carries bin, case and job per item", () => {
    expect(items.find((i) => i.id === "a2")).toMatchObject({ binName: "B2", inCase: { assetTag: "K-1" }, job: null });
    expect(items.find((i) => i.id === "a3")?.job?.number).toBe("#2341");
  });
  it("the No bin segment is what is stored directly in the place; a bin filter narrows to one bin or to none", () => {
    expect(contentsList(items, "nobin", "").map((i) => i.id)).toEqual(["a1"]);
    expect(contentsList(items, "all", "", "b2").map((i) => i.id)).toEqual(["a2", "k1"]);
    expect(contentsList(items, "all", "", "").map((i) => i.id)).toEqual(["a1"]);
  });
  it("search reaches the bin and the case", () => {
    expect(contentsList(items, "all", "b4").map((i) => i.id)).toEqual(["a3"]);
    expect(contentsList(items, "all", "K-1").map((i) => i.id)).toEqual(["a2", "k1"]);
  });
  it("No bin is offered only where there are bins", () => {
    expect(contentsSegmentsFor(true).map((s) => s.key)).toContain("nobin");
    expect(contentsSegmentsFor(false).map((s) => s.key)).not.toContain("nobin");
  });
});
