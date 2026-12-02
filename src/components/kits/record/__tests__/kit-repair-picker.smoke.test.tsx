// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { KitRepairPicker } from "../kit-repair-picker";

const units = [
  { assetId: "a1", tag: "AURA-01", name: "MAC Aura XB" },
  { assetId: "a2", tag: "AURA-02", name: "MAC Aura XB" },
];

describe("KitRepairPicker", () => {
  it("opens, needs a choice, and hands the chosen unit to the repair dialog", () => {
    const onPick = vi.fn();
    render(<KitRepairPicker open onOpenChange={vi.fn()} units={units} onPick={onPick} />);
    expect(screen.getByRole("dialog", { name: "Book a repair" })).toBeTruthy();
    const next = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /AURA-02/ }));
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(onPick).toHaveBeenCalledWith(units[1]);
  });

  it("a single unit is preselected; none says so and cannot continue", () => {
    const { unmount } = render(<KitRepairPicker open onOpenChange={vi.fn()} units={[units[0]]} onPick={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(false);
    unmount();
    render(<KitRepairPicker open onOpenChange={vi.fn()} units={[]} onPick={vi.fn()} />);
    expect(screen.getByText(/no tagged units/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
