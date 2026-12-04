/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SkipAccessoryDialog } from "../skip-accessory-dialog";

const target = { lineId: "l1", accessoryId: "ba1", name: "Battery", parentName: "Aura" };

describe("SkipAccessoryDialog (opened)", () => {
  it("needs a reason, takes a quick chip, and confirms with the trimmed text", () => {
    const onConfirm = vi.fn();
    render(<SkipAccessoryDialog target={target} pending={false} onCancel={() => {}} onConfirm={onConfirm} />);
    expect(screen.getByText(/Skip Battery for this job/)).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Skip it" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Client has their own" }));
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith("Client has their own");
  });
  it("renders nothing while there is no target", () => {
    render(<SkipAccessoryDialog target={null} pending={false} onCancel={() => {}} onConfirm={() => {}} />);
    expect(screen.queryByText(/for this job/)).toBeNull();
  });
});
