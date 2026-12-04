import { describe, expect, it, vi } from "vitest";

import { buildBulkEquipmentActions } from "./bulk-equipment";

describe("bulk Confirm n orders", () => {
  it("is the one verb when only orders are selected, and counts the drafts", () => {
    const onConfirmOrders = vi.fn();
    const actions = buildBulkEquipmentActions([], { draftOrders: 2, onConfirmOrders, onEdit: vi.fn(), onDelete: vi.fn() });
    expect(actions.map((a) => a.key)).toEqual(["confirm-orders"]);
    expect(actions[0].label(2)).toBe("Confirm 2 orders");
    expect(actions[0].emphasis).toBe("primary");
    actions[0].onSelect();
    expect(onConfirmOrders).toHaveBeenCalled();
  });

  it("is absent with no drafts or no permission, and lines keep their verbs", () => {
    const row = { type: "EQUIPMENT", modelId: "m" };
    expect(buildBulkEquipmentActions([row], { draftOrders: 0, onConfirmOrders: vi.fn(), onEdit: vi.fn() }).map((a) => a.key)).toEqual(["edit"]);
    expect(buildBulkEquipmentActions([row], { draftOrders: 1, onEdit: vi.fn() }).map((a) => a.key)).toEqual(["edit"]);
    expect(buildBulkEquipmentActions([row], { draftOrders: 1, onConfirmOrders: vi.fn(), onEdit: vi.fn() }).map((a) => a.key)).toEqual(["confirm-orders", "edit"]);
  });
});
