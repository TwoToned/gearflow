import { describe, test, expect } from "vitest";
import { assetScanBlock, checkoutLineFor, leftToPick, mostCommon, nearestFirst, placeLabel, type Place } from "./smartScan";

const places = new Map<string, Place>([
  ["wa", { id: "wa", name: "Warehouse A" }],
  ["b2", { id: "b2", name: "B2", parentId: "wa" }],
  ["b3", { id: "b3", name: "B3", parentId: "wa" }],
  ["cage", { id: "cage", name: "Cage" }],
]);

describe("smartScan rules", () => {
  test("block order: status, then test & tag, then a booking elsewhere", () => {
    expect(assetScanBlock({ status: "IN_MAINTENANCE" }, { status: "FAILED" }, "#1")?.kind).toBe("maintenance");
    expect(assetScanBlock({ status: "AVAILABLE" }, { status: "OVERDUE" }, "#1")?.kind).toBe("tt_overdue");
    expect(assetScanBlock({ status: "AVAILABLE" }, { status: "FAILED", isActive: false }, null)).toBeNull();
    expect(assetScanBlock({ status: "AVAILABLE" }, null, "#2342 Tour")).toEqual({ kind: "out_elsewhere", detail: "#2342 Tour" });
  });

  test("checkout line: same model, not a kit member, first with room (serialised) or first (bulk)", () => {
    const lines = [
      { id: "kit-m", modelId: "m", isKitChild: true, quantity: 1, sortOrder: 0 },
      { id: "full", modelId: "m", quantity: 1, assignedQuantity: 1, sortOrder: 1 },
      { id: "room", modelId: "m", quantity: 2, assignedQuantity: 1, sortOrder: 2 },
      { id: "x", modelId: "m", status: "CANCELLED", quantity: 5, sortOrder: -1 },
    ];
    expect(checkoutLineFor(lines, "m", "serialized")?.id).toBe("room");
    expect(checkoutLineFor(lines, "m", "bulk")?.id).toBe("full");
    expect(checkoutLineFor(lines, "other", "bulk")).toBeNull();
  });

  test("left to pick subtracts packed, out and back", () => {
    expect(leftToPick({ id: "l", quantity: 4, packedQuantity: 2, checkedOutQuantity: 1 })).toBe(2);
  });

  test("nearest first: same place, then the next shelf over, then by name, no place last", () => {
    const rows = [{ id: 1, locationId: null }, { id: 2, locationId: "cage" }, { id: 3, locationId: "b3" }, { id: 4, locationId: "b2" }];
    expect(nearestFirst(rows, "b2", places).map((r) => r.id)).toEqual([4, 3, 2, 1]);
    expect(placeLabel("b2", places)).toBe("Warehouse A / B2");
    expect(placeLabel("cage", places)).toBe("Cage");
    expect(mostCommon(["b2", null, "b3", "b3"])).toBe("b3");
  });
});
