// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { relocateAccessories } from "@/components/warehouse/relocate-accessories";
import { useMoveToCase } from "@/components/warehouse/job/use-move-to-case";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const moveUnits = vi.fn(async (ids: string[]) => ({ moved: ids.length }));
vi.mock("@/hooks/use-project-container-writes", () => ({ useProjectContainerWrites: () => ({ moveUnits }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const line = (id: string, unitId: string, packed = true) => ({
  id, type: "EQUIPMENT", status: "CONFIRMED", quantity: 1, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: `a-${id}`, bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "SM58" }, asset: null, bulkAsset: null, kit: null, prepStatus: "PACKED", prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null,
  units: [{ id: unitId, status: "PREPPED", prepStatus: packed ? "PACKED" : null }],
}) as unknown as LineItem;

describe("a drop on a case head (J19)", () => {
  it("runs the ONE existing moveUnits write for the dropped lines' packed units; Loose is null", async () => {
    const placed = relocateAccessories([line("l1", "u1"), line("l2", "u2")]);
    const { result } = renderHook(() => useMoveToCase(placed));
    let moved = 0;
    await act(async () => { moved = await result.current.dropOnCase(new Set(["l1", "l2"]), "case-1"); });
    expect(moved).toBe(2);
    expect(moveUnits).toHaveBeenLastCalledWith(expect.arrayContaining(["u1", "u2"]), "case-1");
    await act(async () => { await result.current.dropOnCase(new Set(["l1"]), null); });
    expect(moveUnits).toHaveBeenLastCalledWith(["u1"], null);
  });
  it("nothing movable means no write", async () => {
    moveUnits.mockClear();
    const placed = relocateAccessories([line("l1", "u1", false)]);
    const { result } = renderHook(() => useMoveToCase(placed));
    await act(async () => { await result.current.dropOnCase(new Set(["l1"]), "case-1"); });
    expect(moveUnits).not.toHaveBeenCalled();
  });
});
