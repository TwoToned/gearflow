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

function touch(el: Element, type: "touchStart" | "touchMove" | "touchEnd", y: number, x = 50) {
  const t = { identifier: 1, clientX: x, clientY: y, target: el };
  fireEvent[type](el, { touches: type === "touchEnd" ? [] : [t], changedTouches: [t] });
}

function bodySwipe(el: Element, dy: number) {
  touch(el, "touchStart", 100);
  touch(el, "touchMove", 112); // past the slop: the drag starts here
  touch(el, "touchMove", 112 + dy);
  touch(el, "touchEnd", 112 + dy);
}

describe("BottomSheet body swipe", () => {
  it("a swipe down starting on a row in the middle of the sheet closes it, and does not tap the row", () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    const onRow = vi.fn();
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="More">
        <button type="button" onClick={onRow}>
          Assets
        </button>
      </BottomSheet>,
    );
    const row = screen.getByRole("button", { name: "Assets" });
    bodySwipe(row, 300);
    fireEvent.click(row); // the lifted finger's click is swallowed
    act(() => void vi.runAllTimers());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onRow).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("a short touch is still a tap, and a swipe that starts in a text field never drags", () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="More">
        <input aria-label="Name" />
      </BottomSheet>,
    );
    bodySwipe(screen.getByLabelText("Name"), 300);
    act(() => void vi.runAllTimers());
    expect(onOpenChange).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("does not drag while the content under the finger is scrolled down (the swipe scrolls it instead)", () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="More">
        <div data-testid="scroller" style={{ overflowY: "auto" }}>
          <p>row</p>
        </div>
      </BottomSheet>,
    );
    const scroller = screen.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
    Object.defineProperty(scroller, "clientHeight", { value: 200 });
    scroller.scrollTop = 120;
    bodySwipe(screen.getByText("row"), 300);
    act(() => void vi.runAllTimers());
    expect(onOpenChange).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
