// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RecordChecks } from "@/components/assets/model-record/record-checks";

describe("RecordChecks (kit and location Overview)", () => {
  it("lists failing checks with their fix, and the clear ones by name only (the lead already counts them)", () => {
    const open = vi.fn();
    const { container } = render(
      <RecordChecks
        rows={[
          { key: "a", tone: "warn", title: "1 kit incomplete", detail: "TTP00077", action: { label: "Open", onSelect: open } },
          { key: "b", tone: "unknown", title: "Stocktake not checked" },
          { key: "c", tone: "pass", title: "Condition new" },
          { key: "d", tone: "pass", title: "Every item present" },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Open/ }));
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByText("Condition new · Every item present")).toBeTruthy();
    expect(container.textContent).not.toMatch(/\d+ checks/);
  });

  it("an all-clear record prints only the names", () => {
    const { container } = render(<RecordChecks rows={[{ key: "c", tone: "pass", title: "Condition new" }]} />);
    expect(container.querySelector("ul")).toBeNull();
    expect(container.textContent).toBe("Condition new");
  });
});
