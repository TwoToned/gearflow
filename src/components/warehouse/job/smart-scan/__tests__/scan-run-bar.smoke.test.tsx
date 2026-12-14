// @vitest-environment jsdom
//
// The scanner run bar's Case chip (docs/designs/scanner-run-mode.md §3): its menu actually opens, lists Planned / Loose
// / the job's cases (sealed ones marked), and `New case` opens the inline form.
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReturnRunBar, ScanRunBar, caseChoiceWords } from "../scan-run-bar";

const cases = [{ id: "c1", label: "LX-04", packed: 3, sealed: true }, { id: "c2", label: "LX-05", packed: 0 }];

describe("ScanRunBar", () => {
  it("names the choice: Planned, Loose or the case", () => {
    expect(caseChoiceWords(undefined, cases)).toBe("Planned");
    expect(caseChoiceWords(null, cases)).toBe("Loose");
    expect(caseChoiceWords("c2", cases)).toBe("LX-05");
  });

  it("the menu opens and a pick goes to onChoose; New case opens the form", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    const newCase = { open: false, pending: false, start: vi.fn(), cancel: vi.fn(), create: vi.fn() };
    const { rerender } = render(<ScanRunBar cases={cases} choice={undefined} onChoose={onChoose} newCase={newCase} />);
    await user.click(screen.getByRole("button", { name: "Case: Planned. Change" }));
    expect(screen.getByText("3 packed · sealed")).toBeTruthy();
    await user.click(screen.getByText("LX-05"));
    expect(onChoose).toHaveBeenCalledWith("c2");
    await user.click(screen.getByRole("button", { name: "Case: Planned. Change" }));
    await user.click(screen.getByText("New case"));
    expect(newCase.start).toHaveBeenCalled();
    rerender(<ScanRunBar cases={cases} choice="c2" onChoose={onChoose} newCase={{ ...newCase, open: true }} />);
    await user.type(screen.getByLabelText("Case name"), "Cable trunk");
    await user.click(screen.getByRole("button", { name: "Create and pack into it" }));
    expect(newCase.create).toHaveBeenCalledWith("Cable trunk");
  });
});

describe("ReturnRunBar (Phase 4)", () => {
  it("the Condition chip sets what received scans save as; a bad condition offers a note", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<ReturnRunBar control={{ value: { condition: "GOOD", notes: "" }, onChange }} />);
    expect(screen.queryByLabelText("Return note")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Condition: Good. Change" }));
    await user.click(screen.getByText("Damaged"));
    expect(onChange).toHaveBeenCalledWith({ condition: "DAMAGED", notes: "" });
    rerender(<ReturnRunBar control={{ value: { condition: "DAMAGED", notes: "" }, onChange }} />);
    await user.type(screen.getByLabelText("Return note"), "x");
    expect(onChange).toHaveBeenLastCalledWith({ condition: "DAMAGED", notes: "x" });
  });
});

describe("Accessories in the ⋯: the office default (Phase 5)", () => {
  const newCase = { open: false, pending: false, start: vi.fn(), cancel: vi.fn(), create: vi.fn() };

  it("offers Use the office default only when the user has their own choice", async () => {
    const user = userEvent.setup();
    const onUse = vi.fn();
    const { rerender } = render(
      <ScanRunBar cases={cases} choice={undefined} onChoose={vi.fn()} newCase={newCase}
        accessories={{ choice: "item", onChoose: vi.fn(), office: { choice: "defaults", onUse } }} />,
    );
    await user.click(screen.getByRole("button", { name: "More settings: Accessories Item only" }));
    expect(screen.getByText("Defaults, set in Settings")).toBeTruthy();
    await user.click(screen.getByText("Use the office default"));
    expect(onUse).toHaveBeenCalled();

    rerender(
      <ScanRunBar cases={cases} choice={undefined} onChoose={vi.fn()} newCase={newCase}
        accessories={{ choice: "defaults", onChoose: vi.fn(), office: { choice: "defaults" } }} />,
    );
    await user.click(screen.getByRole("button", { name: "More settings: Accessories Defaults" }));
    expect(screen.queryByText("Use the office default")).toBeNull();
  });
});
