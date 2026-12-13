/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { BackOnStockDialog, validBackOnStockCount } from "../back-on-stock-dialog";

describe("validBackOnStockCount", () => {
  it("accepts 1..held whole numbers only", () => {
    expect(validBackOnStockCount("2", 3)).toBe(2);
    expect(validBackOnStockCount("4", 3)).toBeNull();
    expect(validBackOnStockCount("0", 3)).toBeNull();
    expect(validBackOnStockCount("1.5", 3)).toBeNull();
  });
});

describe("BackOnStockDialog", () => {
  it("Mark found: defaults to every missing unit and confirms the typed count", () => {
    const onConfirm = vi.fn();
    render(<BackOnStockDialog bucket="missing" tag="BELT" held={3} pending={false} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "Mark 3 found" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Found"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark 1 found" }));
    expect(onConfirm).toHaveBeenCalledWith(1);
  });

  it("Mark repaired: asks how many are fixed", () => {
    const onConfirm = vi.fn();
    render(<BackOnStockDialog bucket="damaged" tag="BELT" held={2} pending={false} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByText("How many BELT are fixed?")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Repaired"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark 2 repaired" }));
    expect(onConfirm).toHaveBeenCalledWith(2);
  });
});
