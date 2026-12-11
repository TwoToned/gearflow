// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RecordChecksCard } from "@/components/assets/model-record/record-checks";

describe("RecordChecksCard (kit and location Overview)", () => {
  it("lists failing checks with their fix and folds the clear ones", () => {
    const open = vi.fn();
    render(
      <RecordChecksCard
        head="Nearly tidy"
        lead="2 of 4 checks clear"
        blocked={false}
        rows={[
          { key: "a", tone: "warn", title: "1 kit incomplete", detail: "TTP00077", action: { label: "Open", onSelect: open } },
          { key: "b", tone: "unknown", title: "Stocktake not checked" },
          { key: "c", tone: "pass", title: "Condition new" },
          { key: "d", tone: "pass", title: "Every item present" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /1 kit incomplete/ }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { name: /Nearly tidy · 2 to sort/ })).toBeTruthy();
    expect(screen.getByText("2 checks clear")).toBeTruthy();
  });

  it("an all-clear record says so, with nothing to sort", () => {
    render(<RecordChecksCard head="All tidy" lead="1 of 1 checks clear" blocked={false} rows={[{ key: "c", tone: "pass", title: "Condition new" }]} />);
    expect(screen.getByRole("heading", { name: /All tidy · all clear/ })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Things to sort" })).toBeNull();
  });
});
