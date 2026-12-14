/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ReturnCheckDialog } from "../return-check-dialog";
import { BinCountDialog, validBinCount } from "../bin-count-dialog";

describe("ReturnCheckDialog (opened)", () => {
  it("returns Good with no notes, and carries notes for a bad condition", () => {
    const onConfirm = vi.fn();
    render(<ReturnCheckDialog count={3} initial={{ condition: "GOOD", notes: "" }} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByText(/3 selected items/)).toBeTruthy();
    expect(screen.queryByLabelText(/Notes about damage/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ condition: "GOOD", notes: "" });

    fireEvent.click(screen.getByRole("radio", { name: "Damaged" }));
    fireEvent.change(screen.getByLabelText(/Notes about damage/), { target: { value: "dented" } });
    fireEvent.click(screen.getByRole("button", { name: "Return" }));
    expect(onConfirm).toHaveBeenLastCalledWith({ condition: "DAMAGED", notes: "dented" });
  });
  it("scan-default mode only saves the condition (no item count)", () => {
    const onConfirm = vi.fn();
    render(<ReturnCheckDialog count={0} scanDefault initial={{ condition: "MISSING", notes: "n" }} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.getByText("Scans save as")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onConfirm).toHaveBeenCalledWith({ condition: "MISSING", notes: "n" });
  });
});

describe("ReturnCheckDialog split by count (one line, several out)", () => {
  const target = { lineItemId: "bl", name: "Mic belt", out: 10, offStock: true };
  const open = (onConfirmSplit = vi.fn()) => {
    render(<ReturnCheckDialog count={10} initial={{ condition: "GOOD", notes: "" }} split={target} onConfirm={() => {}} onConfirmSplit={onConfirmSplit} onCancel={() => {}} />);
    return onConfirmSplit;
  };
  const receive = () => screen.getByRole("button", { name: /^Receive/ }) as HTMLButtonElement;

  it("Good starts at all of them, so all-back-fine is one tap", () => {
    const onConfirmSplit = open();
    expect(screen.getByText("Still out 0")).toBeTruthy();
    fireEvent.click(receive());
    expect(onConfirmSplit).toHaveBeenCalledWith({ good: 10, damaged: 0, missing: 0 }, "");
  });

  it("9 good + 1 missing with a note; the missing note says it comes off stock", () => {
    const onConfirmSplit = open();
    fireEvent.click(screen.getByRole("button", { name: "One less good" }));
    expect(screen.getByText("Still out 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "One more missing" }));
    expect(screen.getByText(/come off stock/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Notes about damage/), { target: { value: "left at venue" } });
    expect(receive().textContent).toBe("Receive 10");
    fireEvent.click(receive());
    expect(onConfirmSplit).toHaveBeenCalledWith({ good: 9, damaged: 0, missing: 1 }, "left at venue");
  });

  it("leaving some out receives only the count; more than are out or none at all is refused", () => {
    const onConfirmSplit = open();
    fireEvent.change(screen.getByLabelText("Good"), { target: { value: "9" } });
    expect(receive().textContent).toBe("Receive 9");
    fireEvent.change(screen.getByLabelText("Damaged"), { target: { value: "2" } });
    expect(screen.getByText("1 more than are out")).toBeTruthy();
    expect(receive().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Damaged"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Good"), { target: { value: "0" } });
    expect(receive().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Good"), { target: { value: "9" } });
    fireEvent.click(receive());
    expect(onConfirmSplit).toHaveBeenCalledWith({ good: 9, damaged: 0, missing: 0 }, "");
  });

  it("a damaged count of bulk says it comes off stock until repaired; a non-bulk line says nothing", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "One more damaged" }));
    expect(screen.getByText("Damaged ones come off stock until they are marked repaired.")).toBeTruthy();
    cleanup();
    render(<ReturnCheckDialog count={10} initial={{ condition: "GOOD", notes: "" }} split={{ ...target, offStock: false }} onConfirm={() => {}} onConfirmSplit={() => {}} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "One more damaged" }));
    expect(screen.queryByText(/come off stock/)).toBeNull();
  });
});

describe("BinCountDialog (opened)", () => {
  it("defaults to the waiting count, rejects out-of-range counts and confirms a valid one", () => {
    const onConfirm = vi.fn();
    render(<BinCountDialog name="XLR" remaining={12} onConfirm={onConfirm} onCancel={() => {}} />);
    const input = screen.getByLabelText("Count") as HTMLInputElement;
    expect(input.value).toBe("12");
    fireEvent.change(input, { target: { value: "13" } });
    expect((screen.getByRole("button", { name: /De-prep/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /De-prep/ }));
    expect(onConfirm).toHaveBeenCalledWith(4);
  });
  it("as a panel card: the stepper counts within 1..remaining (no keyboard over the camera)", () => {
    const onConfirm = vi.fn();
    render(<BinCountDialog variant="card" name="XLR" remaining={3} onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "One more" }));
    fireEvent.click(screen.getByRole("button", { name: "One fewer" }));
    fireEvent.click(screen.getByRole("button", { name: "One fewer" }));
    fireEvent.click(screen.getByRole("button", { name: "De-prep 1" }));
    expect(onConfirm).toHaveBeenCalledWith(1);
  });
  it("validBinCount takes whole numbers 1..remaining only", () => {
    expect([validBinCount("0", 5), validBinCount("2.5", 5), validBinCount("5", 5), validBinCount("", 5)]).toEqual([null, null, 5, null]);
  });
});
