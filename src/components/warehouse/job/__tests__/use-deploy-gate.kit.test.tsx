// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useDeployGate } from "@/components/warehouse/job/use-deploy-gate";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const prepItemsBatch = vi.fn();
vi.mock("@/server/check-records", () => ({ prepItemsBatch: (...a: unknown[]) => prepItemsBatch(...a) }));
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
  beforeEach(() => prepItemsBatch.mockReset());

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
    expect(kitBatchOut).toHaveBeenCalledWith({ kitIds: ["k1"], leaveAccessoryLineIds: [] });
    expect(checkOut).not.toHaveBeenCalled();
  });
});

function confirmSetup(extras: LineItem[], missing: Array<Record<string, unknown>>) {
  const setAccessoryGate = vi.fn();
  const kitBatchOut = vi.fn();
  const logOverride = vi.fn(() => Promise.resolve());
  const { result } = renderHook(() =>
    useDeployGate({
      projectId: "p1",
      lineItems: [kitLine(extras)],
      gates: {
        verifiedKitItems: new Set<string>(),
        accessoryGate: { pendingCheckOutItems: [{ lineItemId: "kl1" }], missingDefaults: missing, missingOptionals: [] },
        setAccessoryGate, setAccessoryVerifyConfirm: vi.fn(),
      } as never,
      mutations: { kitBatchOutMutation: { mutate: kitBatchOut }, checkOutMutation: { mutateAsync: vi.fn() } } as never,
      warehouseWrites: { logAccessoryCheckoutOverride: logOverride } as never,
      stageActions: { takeAccessoryStage: (keys: Set<string>) => keys } as never,
      isManagerTier: false,
      packAccessories: vi.fn(),
      durableRef: { current: null },
      setSelectedOut: vi.fn(),
    }),
  );
  return { result, kitBatchOut, logOverride, setAccessoryGate };
}
const missingRow = (id: string) => ({ parentLineItemId: "kl1", parentName: "Rack", accessoryLineItemId: id, accessoryName: id, tier: "DEFAULT" as const, officeNote: "" });

describe("deploy gate confirm over a kit", () => {
  beforeEach(() => prepItemsBatch.mockReset());

  it("Pack now packs exactly the marked extras of the kit line, then deploys the kit", async () => {
    prepItemsBatch.mockResolvedValue({ packedAccessoryLineIds: ["x1"] });
    const { result, kitBatchOut } = confirmSetup([extra()], [missingRow("x1")]);
    await result.current.confirmAccessoryGate([{ id: "x1", action: "pack", reason: "" }] as never);
    expect(prepItemsBatch).toHaveBeenCalledWith("p1", [{ lineItemId: "kl1", accessoriesOnly: true, includeAccessoryIds: ["x1"] }]);
    expect(kitBatchOut).toHaveBeenCalledWith({ kitIds: ["k1"], leaveAccessoryLineIds: [] });
  });

  it("mixed Pack / Leave packs only the Pack extra and deploys the kit leaving the Leave extra behind", async () => {
    prepItemsBatch.mockResolvedValue({ packedAccessoryLineIds: ["x1"] });
    const { result, kitBatchOut, logOverride } = confirmSetup([extra(), extra({ id: "x2" })], [missingRow("x1"), missingRow("x2")]);
    await result.current.confirmAccessoryGate([
      { id: "x1", action: "pack", reason: "" },
      { id: "x2", action: "leave", reason: "Not needed" },
    ] as never);
    expect(prepItemsBatch).toHaveBeenCalledWith("p1", [{ lineItemId: "kl1", accessoriesOnly: true, includeAccessoryIds: ["x1"] }]);
    expect(logOverride).toHaveBeenCalledWith("p1", "Rack", [{ accessoryLineItemId: "x2", tier: "DEFAULT", reason: "Not needed" }]);
    expect(kitBatchOut).toHaveBeenCalledWith({ kitIds: ["k1"], leaveAccessoryLineIds: ["x2"] });
  });

  it("a short kit-extras pack keeps the gate open and deploys nothing", async () => {
    prepItemsBatch.mockResolvedValue({ packedAccessoryLineIds: [] });
    const { result, kitBatchOut, setAccessoryGate } = confirmSetup([extra()], [missingRow("x1")]);
    await result.current.confirmAccessoryGate([{ id: "x1", action: "pack", reason: "" }] as never);
    expect(kitBatchOut).not.toHaveBeenCalled();
    expect(setAccessoryGate).not.toHaveBeenCalled();
  });
});

describe("deploy gate over a SCANNED kit (durable review)", () => {
  beforeEach(() => prepItemsBatch.mockReset());

  function durableSetup(missing: Array<Record<string, unknown>>) {
    const review = vi.fn(() => true);
    const kitBatchOut = vi.fn();
    const logOverride = vi.fn();
    const { result } = renderHook(() =>
      useDeployGate({
        projectId: "p1",
        lineItems: [kitLine([extra(), extra({ id: "x2" })])],
        gates: {
          verifiedKitItems: new Set<string>(),
          accessoryGate: { durableOperationId: "op1", pendingCheckOutItems: [{ lineItemId: "kl1" }], missingDefaults: missing, missingOptionals: [] },
          setAccessoryGate: vi.fn(), setAccessoryVerifyConfirm: vi.fn(),
        } as never,
        mutations: { kitBatchOutMutation: { mutate: kitBatchOut }, checkOutMutation: { mutateAsync: vi.fn() } } as never,
        warehouseWrites: { logAccessoryCheckoutOverride: logOverride } as never,
        stageActions: { takeAccessoryStage: (keys: Set<string>) => keys } as never,
        isManagerTier: false,
        packAccessories: vi.fn(),
        durableRef: { current: { review } as never },
        setSelectedOut: vi.fn(),
      }),
    );
    return { result, review, kitBatchOut, logOverride };
  }

  it("mixed Pack / Leave hands the kit's decision to the saved scan: kit identity, Leave rows, no narrowing", async () => {
    prepItemsBatch.mockResolvedValue({ packedAccessoryLineIds: ["x1"] });
    const { result, review, kitBatchOut, logOverride } = durableSetup([missingRow("x1"), missingRow("x2")]);
    await result.current.confirmAccessoryGate([
      { id: "x1", action: "pack", reason: "" },
      { id: "x2", action: "leave", reason: "Not needed" },
    ] as never);
    expect(prepItemsBatch).toHaveBeenCalledWith("p1", [{ lineItemId: "kl1", accessoriesOnly: true, includeAccessoryIds: ["x1"] }]);
    expect(review).toHaveBeenCalledWith("op1", {
      lineItemId: "kl1", kitId: "k1", accessoryDecision: "override",
      skippedAccessories: [{ accessoryLineItemId: "x2", tier: "DEFAULT", reason: "Not needed" }],
    });
    // The server commit deploys and logs; the browser does neither for a saved scan.
    expect(kitBatchOut).not.toHaveBeenCalled();
    expect(logOverride).not.toHaveBeenCalled();
  });

  it("Pack now on every extra reviews the scan as all", async () => {
    prepItemsBatch.mockResolvedValue({ packedAccessoryLineIds: ["x1"] });
    const { result, review } = durableSetup([missingRow("x1")]);
    await result.current.confirmAccessoryGate([{ id: "x1", action: "pack", reason: "" }] as never);
    expect(review).toHaveBeenCalledWith("op1", { lineItemId: "kl1", kitId: "k1", accessoryDecision: "all" });
  });
});
