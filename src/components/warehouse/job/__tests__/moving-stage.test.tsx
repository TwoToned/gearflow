// @vitest-environment jsdom
import React from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MovingStage, type StageAction } from "../moving-stage";
import { jobRowIds } from "@/components/warehouse/job/job-table";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { JobSection } from "@/lib/warehouse-job-rows";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

afterEach(cleanup);

const sections: JobSection[] = [{
  key: "loose", section: { id: "loose", title: "Loose", count: 1 },
  rows: [{ id: "l1", kind: "gear", title: "Lamp", tags: [], facts: { qty: { kind: "qty", value: 1 } }, status: { label: "Prepped", intent: "info" } }],
}];

function Harness({ actions, hint }: { actions: (n: number) => StageAction[]; hint?: string }) {
  const selection = useRowSelection(jobRowIds(sections));
  return <MovingStage sections={sections} selection={selection} actions={actions(selection.count)} hint={hint} empty={{ title: "Nothing", description: "x" }} />;
}

describe("MovingStage verbs row (J10)", () => {
  it("the forward verb is present with nothing ticked (`Deploy all`), above the table, with the idle hint", () => {
    const run = vi.fn();
    render(<Harness hint="drag a line onto a case to move it" actions={(n) => [{ key: "go", label: n ? `Deploy ${n}` : "Deploy all", primary: true, run }]} />);
    const verb = screen.getByRole("button", { name: "Deploy all" });
    expect(screen.getByText("drag a line onto a case to move it")).toBeTruthy();
    // above the table in the DOM
    expect(verb.compareDocumentPosition(screen.getByRole("table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(verb);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("ticking a row renames it (`Deploy 1`), shows `1 selected`, and reveals the sideways verbs", () => {
    const actions = (n: number): StageAction[] => [
      { key: "go", label: n ? `Deploy ${n}` : "Deploy all", primary: true, run: () => {} },
      { key: "back", label: "Move to Pick", when: "ticked", run: () => {} },
      { key: "move", label: "Move to…", disabled: n === 0, run: () => {} },
    ];
    render(<Harness actions={actions} />);
    expect(screen.queryByRole("button", { name: "Move to Pick" })).toBeNull();
    expect((screen.getByRole("button", { name: "Move to…" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("checkbox")[screen.getAllByRole("checkbox").length - 1]);
    expect(screen.getByRole("button", { name: "Deploy 1" })).toBeTruthy();
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move to Pick" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Move to…" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("renders the empty state with no sections", () => {
    const selection = { count: 0, clear: () => {} } as never;
    render(<MovingStage sections={[]} selection={selection} actions={[{ key: "go", label: "Deploy all", primary: true, disabled: true, run: () => {} }]} empty={{ title: "Nothing prepped", description: "d" }} />);
    expect(screen.getByText("Nothing prepped")).toBeTruthy();
    // Nothing to act on: the verbs row is absent, never a disabled `Deploy all`.
    expect(screen.queryByRole("toolbar", { name: "Stage actions" })).toBeNull();
  });
});
