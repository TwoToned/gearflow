// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { shouldDismiss } from "@/hooks/use-swipe-to-dismiss";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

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
  it("a swipe down starting on a row in the middle of the sheet closes it", () => {
    // (That the lifted finger's REAL click is swallowed is proven with real touches in e2e/harness-mobile-gestures.)
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    render(
      <BottomSheet open onOpenChange={onOpenChange} title="More">
        <button type="button">Assets</button>
      </BottomSheet>,
    );
    bodySwipe(screen.getByRole("button", { name: "Assets" }), 300);
    act(() => void vi.runAllTimers());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    vi.useRealTimers();
  });

  it("SheetContent (bottom and side) closes on a body swipe: its programmatic Close click is never swallowed", () => {
    for (const [side, dx, dy] of [["bottom", 0, 300], ["right", 300, 0]] as const) {
      vi.useFakeTimers();
      const onOpenChange = vi.fn();
      const { unmount } = render(
        <Sheet open onOpenChange={onOpenChange}>
          <SheetContent side={side}>
            <SheetTitle>New container</SheetTitle>
            <p>body</p>
          </SheetContent>
        </Sheet>,
      );
      const el = screen.getByText("body");
      const t = (x: number, y: number) => ({ identifier: 1, clientX: x, clientY: y, target: el });
      // changedTouches too: Radix's scroll lock (react-remove-scroll) reads it.
      const a = t(50, 100);
      const b = t(50 + Math.sign(dx) * 12, 100 + Math.sign(dy) * 12);
      const c = t(62 + dx, 112 + dy);
      fireEvent.touchStart(el, { touches: [a], changedTouches: [a] });
      fireEvent.touchMove(el, { touches: [b], changedTouches: [b] });
      fireEvent.touchMove(el, { touches: [c], changedTouches: [c] });
      fireEvent.touchEnd(el, { touches: [], changedTouches: [c] });
      act(() => void vi.runAllTimers());
      expect(onOpenChange, side).toHaveBeenCalledWith(false);
      unmount();
      vi.useRealTimers();
    }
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
