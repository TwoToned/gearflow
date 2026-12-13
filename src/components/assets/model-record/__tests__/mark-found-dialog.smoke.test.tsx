/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { MarkFoundDialog, validFoundCount } from "../mark-found-dialog";

describe("validFoundCount", () => {
  it("accepts 1..missing whole numbers only", () => {
    expect(validFoundCount("2", 3)).toBe(2);
    expect(validFoundCount("4", 3)).toBeNull();
    expect(validFoundCount("0", 3)).toBeNull();
    expect(validFoundCount("1.5", 3)).toBeNull();
  });
});

describe("MarkFoundDialog", () => {
  it("defaults to every missing unit and confirms the typed count", () => {
    const onConfirm = vi.fn();
    render(<MarkFoundDialog tag="BELT" missing={3} pending={false} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "Mark 3 found" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Found"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark 1 found" }));
    expect(onConfirm).toHaveBeenCalledWith(1);
  });
});
