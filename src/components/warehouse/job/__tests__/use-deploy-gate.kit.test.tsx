// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useDeployGate } from "@/components/warehouse/job/use-deploy-gate";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const prepKitChildren = vi.fn();
vi.mock("@/server/check-records", () => ({ prepKitChildren: (...a: unknown[]) => prepKitChildren(...a) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const extra = (over: Record<string, unknown> = {}) =>
  ({ id: "x1", childKind: "ACCESSORY", isKitChild: true, status: "CONFIRMED", prepStatus: "PENDING", accessoryInclusion: "DEFAULT", description: "Cloth", ...over }) as unknown as LineItem;
const kitLine = (children: LineItem[]) =>
  ({ id: "kl1", kitId: "k1", isKitChild: false, status: "CONFIRMED", prepStatus: "PACKED", description: "Rack", childLineItems: children }) as unknown as LineItem;

function setup(children: LineItem[]) {
  const setAccessoryGate = vi.fn();
  const kitBatchOut = vi.fn();
  const checkOut = vi.fn(() => Promise.resolve());
  const { result } = renderHook(() =>
    useDeployGate({
      projectId: "p1",
      lineItems: [kitLine(children)],
      gates: { verifiedKitItems: new Set<string>(), accessoryGate: null, setAccessoryGate, setAccessoryVerifyConfirm: vi.fn() } as never,
      mutations: { kitBatchOutMutation: { mutate: kitBatchOut }, checkOutMutation: { mutateAsync: checkOut } } as never,
      warehouseWrites: {} as never,
      stageActions: { takeAccessoryStage: (keys: Set<string>) => keys } as never,
      isManagerTier: false,
      packAccessories: vi.fn(),
      durableRef: { current: null },
      setSelectedOut: vi.fn(),
    }),
  );
  return { result, setAccessoryGate, kitBatchOut, checkOut };
}

describe("deploy gate over a kit line's extras", () => {
  beforeEach(() => prepKitChildren.mockReset());

  it("a kit whose Default extra is unpacked opens the gate and does NOT deploy", async () => {
    const { result, setAccessoryGate, kitBatchOut } = setup([extra()]);
    await result.current.handleCheckOutSelected(["kl1"]);
    expect(kitBatchOut).not.toHaveBeenCalled();
    expect(setAccessoryGate).toHaveBeenCalledTimes(1);
    const gate = setAccessoryGate.mock.calls[0][0];
    expect(gate.missingDefaults.map((m: { accessoryLineItemId: string }) => m.accessoryLineItemId)).toEqual(["x1"]);
  });

  it("a kit with every extra packed deploys straight through the kit batch", async () => {
    const { result, setAccessoryGate, kitBatchOut, checkOut } = setup([extra({ prepStatus: "PACKED" })]);
    await result.current.handleCheckOutSelected(["kl1"]);
    expect(setAccessoryGate).not.toHaveBeenCalled();
    expect(kitBatchOut).toHaveBeenCalledWith(["k1"]);
    expect(checkOut).not.toHaveBeenCalled();
  });
});

describe("deploy gate confirm over a kit", () => {
  it("Pack now packs the kit's extras through the kit's own prep, then deploys the kit", async () => {
    prepKitChildren.mockResolvedValue({ success: true });
    const setAccessoryGate = vi.fn();
    const kitBatchOut = vi.fn();
    const missing = { parentLineItemId: "kl1", parentName: "Rack", accessoryLineItemId: "x1", accessoryName: "Cloth", tier: "DEFAULT" as const, officeNote: "" };
    const { result } = renderHook(() =>
      useDeployGate({
        projectId: "p1",
        lineItems: [kitLine([extra()])],
        gates: {
          verifiedKitItems: new Set<string>(),
          accessoryGate: { pendingCheckOutItems: [{ lineItemId: "kl1" }], missingDefaults: [missing], missingOptionals: [] },
          setAccessoryGate, setAccessoryVerifyConfirm: vi.fn(),
        } as never,
        mutations: { kitBatchOutMutation: { mutate: kitBatchOut }, checkOutMutation: { mutateAsync: vi.fn() } } as never,
        warehouseWrites: {} as never,
        stageActions: { takeAccessoryStage: (keys: Set<string>) => keys } as never,
        isManagerTier: false,
        packAccessories: vi.fn(),
        durableRef: { current: null },
        setSelectedOut: vi.fn(),
      }),
    );
    await result.current.confirmAccessoryGate([{ id: "x1", action: "pack", reason: "" }] as never);
    expect(prepKitChildren).toHaveBeenCalledWith("p1", "kl1");
    expect(kitBatchOut).toHaveBeenCalledWith(["k1"]);
  });
});
