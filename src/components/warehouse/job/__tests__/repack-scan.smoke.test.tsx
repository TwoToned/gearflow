// @vitest-environment jsdom
//
// Prepped re-pack (docs/designs/scanner-run-mode.md Phase 1b): re-pack is its own switch; a scan of loose gear moves it
// into the target through `moveUnits` with the toast's own Undo; gear in another case asks first (reading pauses); a
// sealed case asks to unseal and then becomes the RE-PACK target, never the To pick case; leaving Prepped turns it off.
import React, { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const moveUnits = vi.fn();
const undoMoveUnits = vi.fn();
const unseal = vi.fn();
vi.mock("@/hooks/use-project-container-writes", () => ({ useProjectContainerWrites: () => ({ moveUnits, undoMoveUnits, unseal }) }));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import { pauseReason } from "@/lib/scan-prompt-queue";
import { useScanPrompts } from "../use-scan-prompts";
import { useCaseScan } from "../use-case-scan";
import { useRepack } from "../use-repack";
import { RepackMovePrompt, UnsealCasePrompt } from "../add-to-job-dialog";
import { RepackRunBar } from "../smart-scan/scan-run-bar";

const tagged = (id: string, tag: string, containerId: string | null) => ({
  id, ordinal: 1, assetId: `a-${tag}`, bulkAssetId: null, quantity: 1, status: "CONFIRMED", prepStatus: "PACKED", containerId,
  asset: { id: `a-${tag}`, assetTag: tag }, bulkAsset: null,
});
const lines = [
  { id: "L1", kitId: null, isKitChild: false, model: { name: "Aura" }, units: [tagged("u1", "AURA-06", null)] },
  { id: "L2", kitId: null, isKitChild: false, model: { name: "Spot" }, units: [tagged("u2", "SPOT-1", "c3")] },
];
const handleSelectContainer = vi.fn();
const realContainers = [
  { id: "c1", label: "LX-04", tag: "CASE-4", sealedAt: 123 },
  { id: "c2", label: "LX-05", tag: "CASE-5", sealedAt: null },
  { id: "c3", label: "LX-02", tag: "CASE-2", sealedAt: null },
];
const cases = { realContainers, containerLabelById: new Map(realContainers.map((c) => [c.id, c.label])), handleSelectContainer };
const chips = realContainers.map((c) => ({ id: c.id, label: c.label, packed: 0, sealed: c.sealedAt != null }));

function Host() {
  const [stage, setStage] = useState<"prepped" | "out">("prepped");
  const prompts = useScanPrompts();
  const repack = useRepack({ stage, lineItems: lines as never, cases: cases as never, prompts, checkOnly: false, play: vi.fn() });
  const caseScan = useCaseScan(cases as never, prompts, repack.setTarget);
  const head = prompts.head;
  return (
    <>
      <RepackRunBar cases={chips} on={repack.on} target={repack.target} onChoose={repack.choose} />
      {["CASE-5", "CASE-4", "AURA-06", "SPOT-1"].map((t) => <button key={t} onClick={() => void repack.scan(t)}>scan {t}</button>)}
      <button onClick={() => setStage("out")}>go to Out</button>
      <button onClick={() => setStage("prepped")}>back to Prepped</button>
      <p data-testid="paused">{pauseReason(prompts.queue) ?? "reading"}</p>
      <p data-testid="latest">{repack.entries[0]?.text ?? ""}</p>
      {repack.entries[0]?.undo && <button onClick={() => void repack.entries[0].undo?.()}>strip undo</button>}
      {head?.kind === "repack" && (
        <RepackMovePrompt variant="card" name={head.name} from={head.from} to={head.to} pending={repack.pending}
          onMove={() => void repack.confirm(head)} onLeave={() => repack.leave(head)} />
      )}
      {head?.kind === "unseal" && (
        <UnsealCasePrompt variant="card" label={head.label} pending={false} onUnseal={() => void caseScan.unsealAndPack(head)} onCancel={() => prompts.resolve(head.id)} />
      )}
    </>
  );
}

async function turnOnInto(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: /^Scans: / }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByText(name));
}

beforeEach(() => {
  moveUnits.mockReset().mockResolvedValue({ moved: 1, auditId: "aud-1" });
  undoMoveUnits.mockReset().mockResolvedValue({ restored: 1, skipped: 0 });
  unseal.mockReset().mockResolvedValue({ ok: true });
  handleSelectContainer.mockReset();
});

describe("Prepped re-pack", () => {
  it("is off by default; on, a case tag sets the target and loose gear moves in with the toast's own Undo", async () => {
    render(<Host />);
    expect(screen.getByRole("button", { name: "Scans: Load out. Change" })).toBeTruthy();
    await turnOnInto("Scan a case");
    fireEvent.click(screen.getByText("scan AURA-06"));
    expect(screen.getByTestId("latest").textContent).toBe("AURA-06: scan a case first, or choose one above");
    fireEvent.click(screen.getByText("scan CASE-5"));
    expect(screen.getByRole("button", { name: "Scans: Re-pack into LX-05. Change" })).toBeTruthy();
    fireEvent.click(screen.getByText("scan AURA-06"));
    await waitFor(() => expect(moveUnits).toHaveBeenCalledWith(["u1"], "c2"));
    expect(await screen.findByText("Moved AURA-06 · Aura into LX-05")).toBeTruthy();
    expect(handleSelectContainer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("strip undo"));
    await waitFor(() => expect(undoMoveUnits).toHaveBeenCalledWith("aud-1"));
  });

  it("gear in another case asks first and reading pauses until answered", async () => {
    render(<Host />);
    await turnOnInto("LX-05");
    fireEvent.click(screen.getByText("scan SPOT-1"));
    expect(await screen.findByText("Move SPOT-1 · Spot to LX-05?")).toBeTruthy();
    expect(screen.getByTestId("paused").textContent).toBe("answer");
    expect(moveUnits).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move to LX-05" }));
    await waitFor(() => expect(moveUnits).toHaveBeenCalledWith(["u2"], "c2"));
    expect(screen.getByTestId("paused").textContent).toBe("reading");
  });

  it("a sealed case asks to unseal, then becomes the re-pack target (not the To pick case)", async () => {
    render(<Host />);
    await turnOnInto("Scan a case");
    fireEvent.click(screen.getByText("scan CASE-4"));
    expect(await screen.findByText("LX-04 is sealed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unseal and pack" }));
    await waitFor(() => expect(unseal).toHaveBeenCalledWith("c1"));
    expect(await screen.findByRole("button", { name: "Scans: Re-pack into LX-04. Change" })).toBeTruthy();
    expect(handleSelectContainer).not.toHaveBeenCalled();
  });

  it("leaving Prepped switches re-pack off, so coming back loads out again", async () => {
    render(<Host />);
    await turnOnInto("LX-05");
    fireEvent.click(screen.getByText("go to Out"));
    fireEvent.click(screen.getByText("back to Prepped"));
    expect(screen.getByRole("button", { name: "Scans: Load out. Change" })).toBeTruthy();
  });
});
