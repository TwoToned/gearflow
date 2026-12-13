// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { shouldDismiss } from "@/hooks/use-swipe-to-dismiss";
import { BottomSheet } from "@/components/ui/bottom-sheet";

describe("shouldDismiss", () => {
  it("dismisses past 25% of the height (capped at 140px) or on a fast flick, never upward", () => {
    expect(shouldDismiss(30, 0.1, 600)).toBe(false); // short, slow: spring back
    expect(shouldDismiss(160, 0.1, 600)).toBe(true); // past the 140px cap
    expect(shouldDismiss(90, 0.1, 300)).toBe(true); // past 25% of a short sheet
    expect(shouldDismiss(20, 0.8, 600)).toBe(true); // a flick
    expect(shouldDismiss(-50, 2, 600)).toBe(false); // upward never dismisses
  });
});

function drag(el: Element, dy: number, t = 400) {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientY: 100, timeStamp: 0 });
  fireEvent.pointerMove(el, { pointerId: 1, clientY: 100 + dy, timeStamp: t });
  fireEvent.pointerUp(el, { pointerId: 1, clientY: 100 + dy, timeStamp: t });
}

describe("BottomSheet swipe to dismiss", () => {
  it("a drag down from the header closes it; a drag that starts on a control does not", () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="More" titleAction={<button type="button">Menu</button>}>
        <div>body</div>
      </BottomSheet>,
    );
    drag(screen.getByRole("button", { name: "Menu" }), 300);
    act(() => void vi.runAllTimers());
    expect(onOpenChange).not.toHaveBeenCalled();

    drag(screen.getByText("More"), 300);
    act(() => void vi.runAllTimers());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    vi.useRealTimers();
  });
});
