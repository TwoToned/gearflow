// @vitest-environment jsdom
//
// The scanner run's prompt queue (docs/designs/scanner-run-mode.md): two fast scans that both need a question keep
// both questions (the old single slot let the second replace the first), the card shows `n waiting` + `Later`, and the
// same head renders as a dialog when the camera is closed.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const prepItemsBatch = vi.fn();
vi.mock("@/server/check-records", () => ({
  prepItemsBatch: (...a: unknown[]) => prepItemsBatch(...a),
  prepItemDirect: vi.fn(), pullItem: vi.fn().mockResolvedValue(undefined), deprepItemsBatch: vi.fn(),
}));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/use-project-container-writes", () => ({ useProjectContainerWrites: () => ({ unseal: vi.fn().mockResolvedValue({ ok: true, changed: true }) }) }));
vi.mock("@/lib/warehouse-prep-announce", () => ({ announcePrepWrite: vi.fn().mockResolvedValue({ scanUndo: undefined }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import { rememberBorrow } from "@/lib/warehouse-scan-memory";
import { pauseReason } from "@/lib/scan-prompt-queue";
import { useScanPrep } from "../use-scan-prep";
import { useScanPrompts } from "../use-scan-prompts";
import { useCaseScan } from "../use-case-scan";
import { useRepack } from "../use-repack";
import { ScanPromptHost } from "../scan-prompt-host";

const lines = [{ id: "L1", quantity: 3, units: [], modelId: "m1" }, { id: "L2", quantity: 3, units: [], modelId: "m2" }];
const handleSelectContainer = vi.fn();
const cases = {
  selectedContainer: "", activeContainerId: undefined, ensureContainerIfNeeded: async () => {}, handleSelectContainer,
  realContainers: [{ id: "c1", label: "LX-04", sealedAt: 123 }, { id: "c2", label: "LX-05", sealedAt: null }],
};

function Host({ variant }: { variant: "dialog" | "card" }) {
  const prompts = useScanPrompts();
  const repack = useRepack({ stage: "pick", lineItems: lines as never, cases: cases as never, prompts, checkOnly: false, play: vi.fn() });
  const caseScan = useCaseScan(cases as never, prompts, repack.setTarget);
  const scanPrep = useScanPrep({
    projectId: "P1", lineItems: lines as never, cases: cases as never, checkFlow: { setCheckFormData: vi.fn(), setCheckFormOpen: vi.fn(), startCheckQueue: vi.fn() } as never,
    warehouseWrites: {} as never, scanFeedback: { play: vi.fn() } as never, canUndoPrep: true, invalidate: vi.fn(), clearAccessoryVerification: vi.fn(),
    scanInputRef: { current: null }, prompts,
  });
  return (
    <>
      <button onClick={() => void scanPrep.routeBorrow({ lineItemId: "L1", assetId: "a1", assetName: "Lamp", kitTag: "K-1" })}>scan lamp</button>
      <button onClick={() => void scanPrep.routeBorrow({ lineItemId: "L2", assetId: "a2", assetName: "Fan", kitTag: "K-2" })}>scan fan</button>
      <button onClick={() => void caseScan.setCaseByScan("c1")}>scan sealed case</button>
      <button onClick={() => void caseScan.setCaseByScan("c2")}>scan open case</button>
      <p data-testid="paused">{pauseReason(prompts.queue) ?? "reading"}</p>
      <ScanPromptHost variant={variant} prompts={prompts} scanPrep={scanPrep} caseScan={caseScan} repack={repack} />
    </>
  );
}

beforeEach(() => {
  rememberBorrow("P1", "L1", 0);
  rememberBorrow("P1", "L2", 0);
  prepItemsBatch.mockReset().mockResolvedValue({ lines: [], packedAccessoryLineIds: [] });
  handleSelectContainer.mockReset();
});

describe("scanner prompt tray", () => {
  it("two fast scans keep both questions; Later shows the next; answering one leaves the other", async () => {
    render(<Host variant="card" />);
    fireEvent.click(screen.getByText("scan lamp"));
    fireEvent.click(screen.getByText("scan fan"));
    expect(await screen.findByText("Take from kit K-1?")).toBeTruthy();
    expect(screen.getByText("Needs you · 2 waiting")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(await screen.findByText("Take from kit K-2?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Take it" }));
    await waitFor(() => expect(prepItemsBatch).toHaveBeenCalledTimes(1));
    expect(prepItemsBatch.mock.calls[0][1][0]).toMatchObject({ lineItemId: "L2", assetId: "a2", borrowFromKit: true });
    expect(await screen.findByText("Take from kit K-1?")).toBeTruthy();
    expect(screen.queryByText(/waiting/)).toBeNull();
  });

  it("the same head renders as a dialog with the camera closed", async () => {
    render(<Host variant="dialog" />);
    fireEvent.click(screen.getByText("scan lamp"));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.queryByTestId("scan-prompt-tray")).toBeNull();
  });

  it("a sealed case asks Unseal and pack, and reading pauses until it is answered", async () => {
    render(<Host variant="card" />);
    fireEvent.click(screen.getByText("scan sealed case"));
    expect(await screen.findByText("LX-04 is sealed")).toBeTruthy();
    expect(screen.getByTestId("paused").textContent).toBe("answer");
    expect(handleSelectContainer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Unseal and pack" }));
    await waitFor(() => expect(handleSelectContainer).toHaveBeenCalledWith("c1"));
    await waitFor(() => expect(screen.getByTestId("paused").textContent).toBe("reading"));
  });

  it("an open case becomes active at once, with no question", () => {
    render(<Host variant="card" />);
    fireEvent.click(screen.getByText("scan open case"));
    expect(handleSelectContainer).toHaveBeenCalledWith("c2");
    expect(screen.queryByTestId("scan-prompt-tray")).toBeNull();
  });
});
