import { describe, expect, it } from "vitest";
import { binOptionsFor, joinPlace, rootPlaceId, splitPlace } from "./location-bin";

const places = [
  { id: "wa", name: "Warehouse A" },
  { id: "b2", name: "B2", parentId: "wa" },
  { id: "b2s", name: "Shelf 1", parentId: "b2" },
  { id: "wb", name: "Warehouse B" },
];

describe("location and bin", () => {
  it("finds the top-most place", () => {
    expect(rootPlaceId(places, "b2s")).toBe("wa");
    expect(rootPlaceId(places, "wa")).toBe("wa");
    expect(rootPlaceId(places, "unknown")).toBe("unknown");
  });
  it("splits a stored id into location and bin", () => {
    expect(splitPlace(places, "b2")).toEqual({ locationId: "wa", binId: "b2" });
    expect(splitPlace(places, "wb")).toEqual({ locationId: "wb", binId: "" });
    expect(splitPlace(places, undefined)).toEqual({ locationId: "", binId: "" });
  });
  it("lists every place under a location with its path", () => {
    expect(binOptionsFor(places, "wa")).toEqual([{ id: "b2", label: "B2" }, { id: "b2s", label: "B2 / Shelf 1" }]);
    expect(binOptionsFor(places, "wb")).toEqual([]);
    expect(binOptionsFor(places, "")).toEqual([]);
  });
  it("stores the bin when one is chosen", () => {
    expect(joinPlace("wa", "b2")).toBe("b2");
    expect(joinPlace("wa", "")).toBe("wa");
    expect(joinPlace("", "")).toBe("");
  });
  it("survives a cycle", () => {
    const loop = [{ id: "x", name: "X", parentId: "y" }, { id: "y", name: "Y", parentId: "x" }];
    expect(() => rootPlaceId(loop, "x")).not.toThrow();
  });
});
