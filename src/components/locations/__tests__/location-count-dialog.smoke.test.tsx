// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

vi.mock("@/components/ui/scan-dock", () => ({
  ScanDock: ({ onScan }: { onScan: (v: string) => void }) => <button type="button" onClick={() => onScan("ZZ")}>scan ZZ</button>,
}));

import { LocationCountDialog, type LocationCountView } from "@/components/locations/record/location-count-dialog";
import { countOps, emptyCount, tally, type CountState } from "@/lib/location-count";

const u = (id: string, binId: string | null = null, binName: string | null = null) => ({ id, tag: id.toUpperCase(), name: "Aura", binId, binName });
const bins = [{ id: "b2", name: "B2" }];

/** A fully wired fake of the hook's view: the dialog renders what the pure tally says. */
function Harness({ moveHere, reportMissing }: { moveHere?: LocationCountView["moveHere"]; reportMissing?: LocationCountView["reportMissing"] }) {
  const [state, setState] = React.useState<CountState>(() => emptyCount([u("a1"), u("a2"), u("a3", "b2", "B2")]));
  const [binId, setBinId] = React.useState<string | null>(null);
  const v: LocationCountView = {
    open: true, close: vi.fn(), loading: false, tooBig: false, cap: 500, state, result: tally(state),
    toggleTick: (id) => setState((s) => countOps.toggleTick(s, id)),
    tickAll: (ids) => setState((s) => countOps.tickAll(s, ids)),
    scan: () => setState((s) => countOps.scan(s, { ...u("zz"), recordedIn: "Warehouse B / C3" })),
    binId, setBinId, moveHere, reportMissing,
  };
  return <LocationCountDialog v={v} placeName="Warehouse A" bins={bins} />;
}

describe("LocationCountDialog", () => {
  it("counts: ticking and scanning move the progress, units group by bin", () => {
    render(<Harness />);
    expect(screen.getByRole("dialog", { name: "Count Warehouse A" })).toBeTruthy();
    expect(screen.getByText(/0 of 3 units seen/)).toBeTruthy();
    expect(screen.getByText("Bin B2")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "A1 is on the shelf" }));
    expect(screen.getByText(/1 of 3 units seen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "scan ZZ" }));
    expect(screen.getByText(/1 not recorded here/)).toBeTruthy();
  });

  it("Finish count lists Missing and Unexpected, each resolved by its own verb", () => {
    const moveHere = vi.fn(async () => {});
    const reportMissing = vi.fn(async () => {});
    render(<Harness moveHere={moveHere} reportMissing={reportMissing} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "A1 is on the shelf" }));
    fireEvent.click(screen.getByRole("button", { name: "scan ZZ" }));
    fireEvent.click(screen.getByRole("button", { name: "Finish count" }));

    expect(screen.getByText("2 units missing · 1 unexpected")).toBeTruthy();
    const missing = within(screen.getByRole("region", { name: "Missing" }));
    fireEvent.click(missing.getAllByRole("button", { name: "Report missing" })[0]);
    expect(reportMissing).toHaveBeenCalledWith([expect.objectContaining({ id: "a2" })]);

    const unexpected = within(screen.getByRole("region", { name: "Unexpected" }));
    expect(unexpected.getByText(/recorded in Warehouse B \/ C3/)).toBeTruthy();
    fireEvent.click(unexpected.getByRole("button", { name: "Move here" }));
    expect(moveHere).toHaveBeenCalledWith(expect.objectContaining({ id: "zz" }));
    expect(unexpected.getByLabelText("File into")).toBeTruthy(); // the place's bins are respected
  });

  it("Report all missing asks first, then reports every missing unit once", () => {
    const reportMissing = vi.fn(async () => {});
    render(<Harness reportMissing={reportMissing} />);
    fireEvent.click(screen.getByRole("button", { name: "Finish count" }));
    fireEvent.click(screen.getByRole("button", { name: "Report all 3 missing…" }));
    expect(reportMissing).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Report 3 missing" }));
    expect(reportMissing).toHaveBeenCalledTimes(1);
    expect((reportMissing.mock.calls[0] as unknown as [unknown[]])[0]).toHaveLength(3);
  });

  it("a caller without the write sees the lists but no resolve verbs (absent, not disabled)", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Finish count" }));
    expect(screen.queryByRole("button", { name: "Report missing" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Report all/ })).toBeNull();
  });

  it("everything ticked reads as accounted for; Back to counting returns", () => {
    render(<Harness />);
    for (const t of ["A1", "A2", "A3"]) fireEvent.click(screen.getByRole("checkbox", { name: `${t} is on the shelf` }));
    fireEvent.click(screen.getByRole("button", { name: "Finish count" }));
    expect(screen.getByText("Everything is accounted for")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to counting" }));
    expect(screen.getByRole("button", { name: "Finish count" })).toBeTruthy();
  });

  it("a place too big to list refuses to count instead of claiming things are missing", () => {
    const v = { open: true, close: vi.fn(), loading: false, tooBig: true, cap: 500, state: emptyCount([]), result: tally(emptyCount([])), toggleTick: vi.fn(), tickAll: vi.fn(), scan: vi.fn(), binId: null, setBinId: vi.fn() } as LocationCountView;
    render(<LocationCountDialog v={v} placeName="Big" bins={[]} />);
    expect(screen.getByRole("alert").textContent).toMatch(/more than 500/);
  });
});
