// @vitest-environment jsdom
//
// The scanner's checks (docs/designs/scanner-run-mode.md Phase 2): the run bar's Checks chip is the page's own check
// timing; Bulk after holds scans as `n to check`; `Run checks ›` starts a check run in the panel where `Skip for now`
// and a scan of the item in your hand reorder it, and `Back to scanning` keeps every check still to do. As I scan puts a
// single check on the form and pauses reading; a second check-needing scan waits instead of replacing it.
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const completeCheckAndPack = vi.fn();
vi.mock("@/server/check-records", () => ({
  prepItemsBatch: vi.fn().mockResolvedValue({}), prepItemDirect: vi.fn().mockResolvedValue({}), pullItem: vi.fn().mockResolvedValue(undefined),
  deprepItemsBatch: vi.fn(), unpackItem: vi.fn().mockResolvedValue(undefined), deprepKit: vi.fn(), prepKitChildren: vi.fn(),
}));
vi.mock("@/hooks/use-check-record-writes", () => ({ useCheckRecordWrites: () => ({ completeCheckAndPack }) }));
vi.mock("@/hooks/use-warehouse-writes", () => ({ useWarehouseWrites: () => ({}) }));
vi.mock("convex/react", () => ({ useConvex: () => ({}) }));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/use-project-container-writes", () => ({ useProjectContainerWrites: () => ({ unseal: vi.fn() }) }));
vi.mock("@/lib/warehouse-prep-announce", () => ({ announcePrepWrite: vi.fn().mockResolvedValue({ scanUndo: undefined }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));
// The form's own body has its own test (item-check-form.inline.smoke); here it is the run's wiring.
vi.mock("@/components/warehouse/item-check-form", () => ({
  ItemCheckForm: (p: { open: boolean; inline?: boolean; assetName: string; onSubmit: (c: unknown[]) => void; onBack?: () => void; onSkip?: () => void }) =>
    p.open && p.inline ? (
      <section data-testid="form">
        <p data-testid="checking">{p.assetName}</p>
        <button onClick={() => p.onSubmit([{ checkItemId: "ci", result: "PASS", photos: [] }])}>Pack item</button>
        {p.onSkip && <button onClick={p.onSkip}>Skip for now</button>}
        {p.onBack && <button onClick={p.onBack}>Back to scanning</button>}
      </section>
    ) : null,
}));

import { pauseReason, pauseWords } from "@/lib/scan-prompt-queue";
import { useScanPrep } from "../use-scan-prep";
import { useScanPrompts } from "../use-scan-prompts";
import { useCheckQueue } from "../use-check-queue";
import { CheckFlowSheet } from "../check-flow-sheet";
import { ScanRunBar } from "../smart-scan/scan-run-bar";

const line = (id: string, name: string) => ({
  id, quantity: 1, units: [], modelId: `m-${id}`, assetId: `a-${id}`, asset: { assetTag: `T-${id}` }, model: { name, _count: { modelCheckItems: 2 } },
});
const lines = [line("L1", "Aura"), line("L2", "Spot"), line("L3", "Fan")];
const cases = { selectedContainer: "", activeContainerId: undefined, ensureContainerIfNeeded: async () => {}, handleSelectContainer: vi.fn(), realContainers: [] };
const newCase = { open: false, pending: false, start: vi.fn(), cancel: vi.fn(), create: vi.fn() };

function Host() {
  const prompts = useScanPrompts();
  const ref = { current: null };
  const checkFlow = useCheckQueue({
    projectId: "P1", lineItems: lines as never, selectedContainer: "", activeContainerId: undefined,
    kitCheckInMutation: { mutateAsync: vi.fn() }, checkInMutation: { mutateAsync: vi.fn() }, clearAccessoryVerification: vi.fn(), invalidate: vi.fn(),
    closeKitConfirm: vi.fn(), hasKitConfirmBacklog: () => false, setReturnNotes: vi.fn(), scanInputRef: ref, deployScanInputRef: ref, returnScanInputRef: ref,
  });
  const scanPrep = useScanPrep({
    projectId: "P1", lineItems: lines as never, cases: cases as never, checkFlow, warehouseWrites: {} as never, scanFeedback: { play: vi.fn() } as never,
    canUndoPrep: true, invalidate: vi.fn(), clearAccessoryVerification: vi.fn(), scanInputRef: ref, prompts,
  });
  const onBack = checkFlow.handBackable() ? () => { const back = checkFlow.handBack(); if (back) scanPrep.holdBack(back); } : undefined;
  return (
    <>
      <ScanRunBar
        cases={[]} choice={undefined} onChoose={vi.fn()} newCase={newCase}
        checks={{
          mode: scanPrep.scanCheckMode, onMode: scanPrep.setScanCheckMode, toCheck: scanPrep.toCheck, held: scanPrep.scanBatch.length,
          running: checkFlow.running, onRun: scanPrep.finishScanBatch, checkOnly: { on: false, toggle: vi.fn() },
        }}
      />
      {lines.map((l) => (
        <button key={l.id} onClick={() => void scanPrep.routeScanPrep({ lineItemId: l.id, assetId: l.assetId, assetName: l.model.name })}>scan {l.model.name}</button>
      ))}
      <p data-testid="pause">{pauseWords(pauseReason(prompts.queue), checkFlow.running ? (checkFlow.inRun ? "run" : "single") : null) ?? "reading"}</p>
      <CheckFlowSheet flow={checkFlow} projectId="P1" orgId="o1" selectedContainer="" activeContainerId={undefined} invalidate={vi.fn()} inline onBack={onBack} />
    </>
  );
}

async function chooseTiming(word: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: /^More settings: / }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByText(word));
}

beforeEach(() => completeCheckAndPack.mockReset().mockResolvedValue({}));

describe("checks in the scanner", () => {
  it("Bulk after: holds scans, runs them in the panel, Skip / scan-to-jump reorder, Back keeps the rest", async () => {
    render(<Host />);
    expect(screen.getByRole("button", { name: /^More settings: Checks Ask/ })).toBeTruthy();
    await chooseTiming("Bulk after");
    expect(screen.getByRole("button", { name: /^More settings: Checks Bulk after/ })).toBeTruthy();
    for (const n of ["Aura", "Spot", "Fan"]) fireEvent.click(screen.getByText(`scan ${n}`));
    await screen.findByText("3 to check");
    fireEvent.click(screen.getByRole("button", { name: "Run checks ›" }));
    expect((await screen.findByTestId("checking")).textContent).toBe("Aura");
    // A run keeps reading (scan the item in your hand); `Run checks` waits while it runs.
    expect(screen.getByTestId("pause").textContent).toBe("reading");
    expect(screen.queryByRole("button", { name: "Run checks ›" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await waitFor(() => expect(screen.getByTestId("checking").textContent).toBe("Spot"));
    fireEvent.click(screen.getByText("scan Fan")); // the one in your hand
    await waitFor(() => expect(screen.getByTestId("checking").textContent).toBe("Fan"));

    fireEvent.click(screen.getByRole("button", { name: "Pack item" }));
    await waitFor(() => expect(completeCheckAndPack).toHaveBeenCalledWith(expect.objectContaining({ lineItemId: "L3", assetId: "a-L3" })));
    await waitFor(() => expect(screen.getByTestId("checking").textContent).toBe("Spot"));

    // Back to scanning keeps the two still to check (closing the old sheet dropped them).
    fireEvent.click(screen.getByRole("button", { name: "Back to scanning" }));
    await screen.findByText("2 to check");
    expect(screen.queryByTestId("form")).toBeNull();
  });

  it("As I scan: one check on the form pauses reading; another check-needing scan waits instead of replacing it", async () => {
    render(<Host />);
    await chooseTiming("As I scan");
    fireEvent.click(screen.getByText("scan Aura"));
    expect((await screen.findByTestId("checking")).textContent).toBe("Aura");
    expect(screen.getByTestId("pause").textContent).toMatch(/^Paused · finish the check/);
    fireEvent.click(screen.getByText("scan Spot")); // e.g. a dock scanner still typing
    await screen.findByText("1 to check");
    expect(screen.getByTestId("checking").textContent).toBe("Aura");
    fireEvent.click(screen.getByRole("button", { name: "Back to scanning" }));
    await screen.findByText("2 to check");
    expect(screen.getByTestId("pause").textContent).toBe("reading");
  });
});
