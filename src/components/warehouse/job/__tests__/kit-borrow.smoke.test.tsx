// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const prepItemsBatch = vi.fn();
vi.mock("@/server/check-records", () => ({
  prepItemsBatch: (...a: unknown[]) => prepItemsBatch(...a),
  prepItemDirect: vi.fn(), pullItem: vi.fn().mockResolvedValue(undefined), deprepItemsBatch: vi.fn(),
}));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }) }));
vi.mock("@/lib/warehouse-prep-announce", () => ({ announcePrepWrite: vi.fn().mockResolvedValue({ scanUndo: undefined }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import { rememberBorrow } from "@/lib/warehouse-scan-memory";
import { useScanPrep } from "../use-scan-prep";
import { KitBorrowDialog } from "@/components/warehouse/scan-prep-dialogs";

const line = { id: "L1", quantity: 3, units: [], modelId: "m1" };
const target = { lineItemId: "L1", assetId: "a1", assetName: "Lamp", kitTag: "K-0042" };

const checkFlow = { setCheckFormData: vi.fn(), setCheckFormOpen: vi.fn(), startCheckQueue: vi.fn() };
const checkedLine = { ...line, model: { _count: { modelCheckItems: 2 } } };

function Host({ checks = false }: { checks?: boolean }) {
  const scanPrep = useScanPrep({
    projectId: "P1", lineItems: [checks ? checkedLine : line] as never, cases: { selectedContainer: "", activeContainerId: undefined, ensureContainerIfNeeded: async () => {} } as never,
    checkFlow: checkFlow as never, warehouseWrites: {} as never,
    scanFeedback: { play: vi.fn() } as never, canUndoPrep: true, invalidate: vi.fn(), clearAccessoryVerification: vi.fn(),
    scanInputRef: { current: null },
  });
  return (
    <>
      <button onClick={() => void scanPrep.routeBorrow(target)}>scan</button>
      {scanPrep.scanModePrompt && (
        <>
          <button onClick={() => { const p = scanPrep.scanModePrompt!; scanPrep.setScanModePrompt(null); void scanPrep.proceedScanPrep(p.target, p.opts, "inline"); }}>inline</button>
          <button onClick={() => { const p = scanPrep.scanModePrompt!; scanPrep.setScanModePrompt(null); void scanPrep.proceedScanPrep(p.target, p.opts, "batch"); }}>batch</button>
        </>
      )}
      <button onClick={() => scanPrep.finishScanBatch()}>finish</button>
      {scanPrep.borrowPrompt && (
        <KitBorrowDialog prompt={scanPrep.borrowPrompt.data} onDecide={(r) => scanPrep.decideBorrow(scanPrep.borrowPrompt!, r)} onCancel={() => scanPrep.setBorrowPrompt(null)} />
      )}
    </>
  );
}

beforeEach(() => {
  rememberBorrow("P1", "L1", 0); // the memory is module state
  checkFlow.setCheckFormData.mockReset(); checkFlow.setCheckFormOpen.mockReset(); checkFlow.startCheckQueue.mockReset();
});
beforeEach(() => prepItemsBatch.mockReset().mockResolvedValue({ lines: [], packedAccessoryLineIds: [] }));

describe("kit borrow confirm (pick scan)", () => {
  it("asks first, and Take it sends borrowFromKit: true to the prep call", async () => {
    render(<Host />);
    fireEvent.click(screen.getByText("scan"));
    expect(await screen.findByText("Take from kit K-0042?")).toBeTruthy();
    expect(prepItemsBatch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Take it" }));
    await waitFor(() => expect(prepItemsBatch).toHaveBeenCalledTimes(1));
    expect(prepItemsBatch.mock.calls[0][1][0]).toMatchObject({ lineItemId: "L1", assetId: "a1", borrowFromKit: true });
  });

  it("Cancel writes nothing", async () => {
    render(<Host />);
    fireEvent.click(screen.getByText("scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(prepItemsBatch).not.toHaveBeenCalled();
    expect(screen.queryByText("Take from kit K-0042?")).toBeNull();
  });

  it("Remember for the next n: the next borrow onto the line skips the confirm", async () => {
    render(<Host />);
    fireEvent.click(screen.getByText("scan"));
    fireEvent.click(await screen.findByLabelText("Remember for the next 2"));
    fireEvent.click(screen.getByRole("button", { name: "Take it" }));
    await waitFor(() => expect(prepItemsBatch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("scan"));
    await waitFor(() => expect(prepItemsBatch).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Take from kit K-0042?")).toBeNull();
    expect(prepItemsBatch.mock.calls[1][1][0]).toMatchObject({ borrowFromKit: true });
  });

  it("a check-required model: the confirmed borrow opens the check form carrying borrowFromKit (no direct prep)", async () => {
    render(<Host checks />);
    fireEvent.click(screen.getByText("scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Take it" }));
    fireEvent.click(await screen.findByText("inline"));
    await waitFor(() => expect(checkFlow.setCheckFormData).toHaveBeenCalled());
    expect(checkFlow.setCheckFormData.mock.calls[0][0]).toMatchObject({ lineItemId: "L1", assetId: "a1", borrowFromKit: true, context: "PREP" });
    expect(prepItemsBatch).not.toHaveBeenCalled();
  });

  it("bulk after scanning: the queued check item keeps borrowFromKit", async () => {
    render(<Host checks />);
    fireEvent.click(screen.getByText("scan"));
    fireEvent.click(await screen.findByRole("button", { name: "Take it" }));
    fireEvent.click(await screen.findByText("batch"));
    await waitFor(() => { fireEvent.click(screen.getByText("finish")); expect(checkFlow.startCheckQueue).toHaveBeenCalled(); });
    expect(checkFlow.startCheckQueue.mock.calls[0][0][0]).toMatchObject({ assetId: "a1", borrowFromKit: true });
  });
});
