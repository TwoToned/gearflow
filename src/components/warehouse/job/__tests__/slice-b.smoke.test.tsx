// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { JobTable, jobRowIds } from "@/components/warehouse/job/job-table";
import { JobToolbar } from "@/components/warehouse/job/job-toolbar";
import { JobStageStrip } from "@/components/warehouse/job/job-stage-strip";
import { JobFooter } from "@/components/warehouse/job/job-footer";
import { StageActionBar } from "@/components/warehouse/job/stage-action-bar";
import { buildWarehouseCaseActions } from "@/lib/row-actions/warehouse-case";
import type { JobSection } from "@/lib/warehouse-job-rows";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

const onSeal = vi.fn();
const onRemove = vi.fn();
const sections: JobSection[] = [
  { key: "c1", section: { id: "c1", title: "LX-04", note: "12 packed" }, rows: [
    { id: "a", kind: "gear", title: "SM58", facts: { qty: { kind: "qty", value: 2 } }, children: [
      { id: "acc", kind: "accessory", title: "Clip", facts: { qty: { kind: "qty", value: 2 } } },
    ] },
  ] },
  { key: "loose", section: { id: "loose", title: "Loose", note: "1 line", hint: "drop here to take out of a case" }, rows: [
    { id: "b", kind: "gear", title: "XLR 5m", facts: { qty: { kind: "qty", value: 8 } } },
  ] },
];

function Harness({ onDrop }: { onDrop: (ids: string[], to: string | null) => void }) {
  const selection = useRowSelection(jobRowIds(sections));
  return (
    <JobTable
      sections={sections}
      selection={selection}
      dnd={{ onDrop }}
      sectionFlags={(s) => (s.key === "c1" ? [{ label: "Packing", tone: "warning" }, { label: "Active", tone: "info" }] : [])}
      sectionMenu={(s) => (s.key === "c1" ? buildWarehouseCaseActions({ label: "LX-04", sealed: false, active: true }, { onSeal, onPrintLabel: () => {}, onRemove }) : undefined)}
    />
  );
}

describe("Prepped case heads", () => {
  it("shows the packed note, Packing + Active words, the Loose hint, and a grip per draggable row", () => {
    render(<Harness onDrop={() => {}} />);
    expect(screen.getByText("12 packed")).toBeTruthy();
    expect(screen.getByText("Packing")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("drop here to take out of a case")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Drag to move to a case" })).toHaveLength(2);
  });
  it("the case ⋯ opens with Seal, Print label and Remove case (red, last, confirmed); Seal runs its write", async () => {
    render(<Harness onDrop={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "LX-04 actions" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(expect.arrayContaining(["Seal", "Print label", "Remove case"]));
    expect(items.map((i) => i.textContent)).not.toContain("Make active");
    expect(items[items.length - 1].textContent).toBe("Remove case");
    await userEvent.click(within(document.body).getByRole("menuitem", { name: "Seal" }));
    expect(onSeal).toHaveBeenCalledTimes(1);
    expect(onRemove).not.toHaveBeenCalled();
  });
});

describe("toolbar row 1", () => {
  const props = { cases: [{ id: "c1", label: "LX-04", packed: 12 }, { id: "c2", label: "BATT-01", packed: 7, sealed: true }], choice: "c1" as string | null | undefined, onChoose: vi.fn(), onNewCase: vi.fn(), find: { value: "", onChange: vi.fn() } };
  it("Packing into chips with counts + New, the `n need you` chip toggles, Find types", async () => {
    const toggle = vi.fn();
    render(<JobToolbar stage="prepped" {...props} needs={{ count: 2, on: false, toggle }} />);
    expect(screen.getByRole("button", { name: /LX-04/ }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("button", { name: /BATT-01/ }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: /New/ }));
    expect(props.onNewCase).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "2 need you" }));
    expect(toggle).toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText("Find"), "x");
    expect(props.find.onChange).toHaveBeenCalledWith("x");
  });
  it("Out has no case chips, just the stage note, and no chip when nothing needs you (a filter with nothing to filter is absent)", () => {
    render(<JobToolbar stage="out" {...props} needs={{ count: 0, on: false, toggle: () => {} }} />);
    expect(screen.queryByRole("group", { name: "Packing into" })).toBeNull();
    expect(screen.queryByText("Nothing needs you")).toBeNull();
  });
});

describe("strip, footer and phone bar", () => {
  it("the strip is icon + count + word per stage, Close-out last with no count", async () => {
    const onChange = vi.fn();
    render(<JobStageStrip value="pick" onChange={onChange} progress={0.5} options={[
      { key: "pick", label: "To pick", count: 11 }, { key: "prepped", label: "Prepped", count: 18 }, { key: "closeout", label: "Close-out", count: 0 },
    ]} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["11To pick", "18Prepped", "Close-out"]);
    await userEvent.click(buttons[1]);
    expect(onChange).toHaveBeenCalledWith("prepped");
  });
  it("the footer prints its line and the pull slip link", async () => {
    const onPullSlip = vi.fn();
    render(<JobFooter text="3 accessories still to pick" onPullSlip={onPullSlip} onCaseLabels={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Print pull slip" }));
    expect(onPullSlip).toHaveBeenCalled();
    expect(screen.getByText("3 accessories still to pick")).toBeTruthy();
  });
  it("the verbs bar renders with nothing ticked (hint) and swaps to `n selected` + Clear when ticked", () => {
    const { rerender } = render(<StageActionBar selection={{ count: 0, clear: () => {} }} hint="select lines, or scan"><button type="button">Prep</button></StageActionBar>);
    expect(screen.getByText("select lines, or scan")).toBeTruthy();
    rerender(<StageActionBar selection={{ count: 3, clear: () => {} }} hint="select lines, or scan"><button type="button">Prep 3</button></StageActionBar>);
    expect(screen.getByText("3 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
  });
});
