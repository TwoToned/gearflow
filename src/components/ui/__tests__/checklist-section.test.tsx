// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { ChecklistSection, type ChecklistRow } from "../checklist-section";

const row = (id: string, severity: ChecklistRow["severity"]): ChecklistRow => ({ id, severity, title: `Row ${id}` });

describe("ChecklistSection maxOpen (A17)", () => {
  const rows = [row("1", "blocking"), row("2", "warning"), row("3", "warning"), row("4", "unknown"), row("5", "pass")];

  it("shows the first 3 not-clear rows, then `and n more`, and the passing rows as one line", () => {
    render(<ChecklistSection headline="Can't go out" tone="blocking" summary="1 of 5 checks clear" rows={rows} maxOpen={3} />);
    expect(screen.queryByText("Row 4")).toBeNull();
    expect(screen.getByText("Row 3")).toBeTruthy();
    expect(screen.getByRole("button", { name: /and 1 more/ })).toBeTruthy();
    expect(screen.getByText("Row 5")).toBeTruthy();
  });

  it("expands to every row on click", () => {
    render(<ChecklistSection headline="Can't go out" tone="blocking" summary="x" rows={rows} maxOpen={3} />);
    fireEvent.click(screen.getByRole("button", { name: /and 1 more/ }));
    expect(screen.getByText("Row 4")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /and 1 more/ })).toBeNull();
  });

  it("without maxOpen shows every row", () => {
    render(<ChecklistSection headline="h" tone="blocking" summary="x" rows={rows} />);
    expect(screen.getByText("Row 4")).toBeTruthy();
  });
});
