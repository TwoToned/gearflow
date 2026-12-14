// @vitest-environment jsdom
//
// The scanner run's Accessories chip (docs/designs/scanner-run-mode.md §5, Phase 3): a pick scan of a parent with
// accessories is answered by the chip with no card, and `Ask` keeps the card. The deploy gate's card starts from the
// chip's decisions and offers the Q8 reason scope.
import React, { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const prepItemDirect = vi.fn();
vi.mock("@/server/check-records", () => ({
  prepItemsBatch: vi.fn(), prepItemDirect: (...a: unknown[]) => prepItemDirect(...a),
  pullItem: vi.fn().mockResolvedValue(undefined), deprepItemsBatch: vi.fn(),
}));
vi.mock("@/hooks/use-server-mutation", () => ({ useServerMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/hooks/use-project-container-writes", () => ({ useProjectContainerWrites: () => ({ unseal: vi.fn() }) }));
vi.mock("@/lib/warehouse-prep-announce", () => ({ announcePrepWrite: vi.fn().mockResolvedValue({ scanUndo: undefined }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import type { ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import { gatePrefill } from "@/lib/scan-accessory-choice";
import { useScanPrep } from "../use-scan-prep";
import { useScanPrompts } from "../use-scan-prompts";
import { useCaseScan } from "../use-case-scan";
import { useRepack } from "../use-repack";
import { ScanPromptHost } from "../scan-prompt-host";
import { DeployGateDialog, type GateAccessory } from "../deploy-gate-dialog";

const child = (id: string, bulkAssetId: string, inclusion: "DEFAULT" | "OPTIONAL") => ({
  id, childKind: "ACCESSORY", isKitChild: true, accessoryInclusion: inclusion, bulkAssetId, status: "CONFIRMED", prepStatus: null,
  model: { name: id }, units: [], quantity: 1,
});
const lines = [{
  id: "SPK", quantity: 1, units: [], modelId: "m1", assetId: "a1", status: "CONFIRMED", prepStatus: null, model: { name: "Speaker" },
  childLineItems: [child("PSU", "b-psu", "DEFAULT"), child("Clamp", "b-clamp", "OPTIONAL")],
}];
const cases = { selectedContainer: "", activeContainerId: undefined, ensureContainerIfNeeded: async () => {}, handleSelectContainer: vi.fn(), realContainers: [] };

function Host({ choice }: { choice: ScanAccessoryChoice }) {
  const prompts = useScanPrompts();
  const repack = useRepack({ stage: "pick", lineItems: lines as never, cases: cases as never, prompts, checkOnly: false, play: vi.fn() });
  const caseScan = useCaseScan(cases as never, prompts, repack.setTarget);
  const scanPrep = useScanPrep({
    projectId: "P1", lineItems: lines as never, cases: cases as never,
    checkFlow: { setCheckFormData: vi.fn(), setCheckFormOpen: vi.fn(), startCheckQueue: vi.fn() } as never,
    warehouseWrites: {} as never, scanFeedback: { play: vi.fn() } as never, canUndoPrep: true, invalidate: vi.fn(), clearAccessoryVerification: vi.fn(),
    scanInputRef: { current: null }, prompts, accessoryChoice: choice,
  });
  return (
    <>
      <button onClick={() => void scanPrep.routeScanPrep({ lineItemId: "SPK", assetId: "a1", assetName: "Speaker" })}>scan speaker</button>
      <ScanPromptHost variant="card" prompts={prompts} scanPrep={scanPrep} caseScan={caseScan} repack={repack} />
    </>
  );
}

beforeEach(() => prepItemDirect.mockReset().mockResolvedValue(undefined));

describe("Accessories chip on a pick scan", () => {
  it.each([
    ["item", []],
    ["defaults", ["b-psu"]],
    ["all", undefined],
  ] as const)("%s answers the scan with no card", async (choice, ids) => {
    render(<Host choice={choice} />);
    fireEvent.click(screen.getByText("scan speaker"));
    await waitFor(() => expect(prepItemDirect).toHaveBeenCalledTimes(1));
    expect(prepItemDirect.mock.calls[0][5]).toEqual(ids);
    expect(screen.queryByText("Confirm accessories")).toBeNull();
  });

  it("Ask keeps the card", async () => {
    render(<Host choice="ask" />);
    fireEvent.click(screen.getByText("scan speaker"));
    expect(await screen.findByText("Confirm accessories")).toBeTruthy();
    expect(prepItemDirect).not.toHaveBeenCalled();
  });
});

const rows: GateAccessory[] = [
  { id: "psu1", name: "PSU", tier: "DEFAULT", parentName: "Speaker", officeNote: "", sameModel: { name: "Speaker", count: 3 } },
  { id: "psu2", name: "Rain hood", tier: "DEFAULT", parentName: "Speaker", officeNote: "" },
  { id: "clamp", name: "Clamp", tier: "OPTIONAL", parentName: "Speaker", officeNote: "" },
];

function Gate({ choice, onConfirm }: { choice: ScanAccessoryChoice; onConfirm: (d: unknown) => void }) {
  const [open] = useState(true);
  return open ? <DeployGateDialog variant="card" rows={rows} prefill={gatePrefill(choice, rows)} onConfirm={onConfirm} onCancel={() => {}} /> : null;
}

describe("deploy gate card", () => {
  it("starts from the chip: Item only leaves every row; a DEFAULT still needs its reason", () => {
    render(<Gate choice="item" onConfirm={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Deploy" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByLabelText(/Reason for leaving/)).toHaveLength(2);
  });

  it("Q8: a reason reaches every left-behind DEFAULT, or every Speaker on the job", () => {
    const onConfirm = vi.fn();
    render(<Gate choice="item" onConfirm={onConfirm} />);
    const card = screen.getByRole("region", { name: "Accessories not packed" });
    fireEvent.change(within(card).getByLabelText("Reason for leaving PSU"), { target: { value: "Still charging" } });
    fireEvent.click(within(card).getByRole("button", { name: "All left behind" }));
    expect((within(card).getByLabelText("Reason for leaving Rain hood") as HTMLInputElement).value).toBe("Still charging");
    fireEvent.click(within(card).getAllByRole("button", { name: /Every Speaker on this job \(3 more\)/ })[0]);
    fireEvent.click(within(card).getByRole("button", { name: "Deploy" }));
    expect(onConfirm).toHaveBeenCalledWith(expect.arrayContaining([
      { id: "psu1", action: "leave", reason: "Still charging", scope: "model" },
      { id: "psu2", action: "leave", reason: "Still charging" },
      { id: "clamp", action: "leave", reason: "" },
    ]));
  });
});
