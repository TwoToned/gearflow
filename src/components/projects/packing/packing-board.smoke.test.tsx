// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PackingBoard } from "./packing-board";

const base = {
  unplanned: [],
  cases: [],
  selected: new Set<string>(),
  onGroupSelect: () => {},
  renderRow: () => null,
  caseMenu: () => undefined,
  expandAll: false,
  expandedIds: new Set<string>(),
  onExpandedChange: () => {},
  unplannedEmptyText: "Everything is planned",
};

describe("PackingBoard", () => {
  it("says there are no cases yet instead of leaving the case side blank", () => {
    render(<PackingBoard {...base} containers={[]} />);
    expect(screen.getByText(/No cases yet/)).toBeTruthy();
  });

  it("drops the note once a case exists", () => {
    render(<PackingBoard {...base} containers={[{ id: "c1", label: "LX-04" } as never]} />);
    expect(screen.queryByText(/No cases yet/)).toBeNull();
  });
});
