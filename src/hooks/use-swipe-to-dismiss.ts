"use client";

import * as React from "react";

/** Past this share of the sheet's size along the swipe (capped in px), a release dismisses. */
const DISTANCE_SHARE = 0.25;
const DISTANCE_MAX_PX = 140;
/** A flick faster than this (px/ms, toward dismiss) dismisses however short it was. */
const VELOCITY_PX_MS = 0.5;
/** Drags against the dismiss direction give this fraction of the finger's travel (a rubber band, never a lift). */
const BACKWARD_RESISTANCE = 0.15;
/** A body touch must travel this far before it is read as a swipe (below it, it is still a tap or a scroll). */
const SLOP_PX = 8;
const SETTLE_MS = 220;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)"; // iOS sheet curve

/** Which way the sheet leaves: a bottom sheet goes down, a left drawer left, a right drawer right. */
type SwipeDirection = "down" | "left" | "right";

/** A drag that starts on a control is that control's tap, never a swipe (the header grab zone). */
const INTERACTIVE = "button, a, input, textarea, select, [role=button], [role=tab], [role=menuitem], [contenteditable=true]";

/**
 * In the BODY a swipe may start on a row or button (iOS: dragging a list drags the sheet, a still tap still taps), but
 * never in a field (that is text selection / caret placement), a slider, or anything that opts out.
 */
const BODY_NO_DRAG =
  "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea, select, [contenteditable=true], [data-no-swipe], [role=slider]";

export function shouldDismiss(delta: number, velocity: number, size: number): boolean {
  if (delta <= 0) return false;
  return velocity > VELOCITY_PX_MS || delta > Math.min(size * DISTANCE_SHARE, DISTANCE_MAX_PX);
}

/** Signed travel along the dismiss axis: positive is toward dismiss. */
function along(direction: SwipeDirection, dx: number, dy: number): number {
  if (direction === "down") return dy;
  return direction === "right" ? dx : -dx;
}

/**
 * True when nothing between the touch and the sheet would scroll instead: for a down swipe every vertical scroller is
 * at its top; for a sideways swipe no horizontal scroller is in the way (a chip row, a wide table).
 */
function swipeIsFree(target: Element | null, sheet: Element, direction: SwipeDirection): boolean {
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLElement) {
      const style = window.getComputedStyle(el);
      if (direction === "down") {
        const scrolls = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
        if (scrolls && el.scrollTop > 0) return false;
      } else {
        const scrolls = /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
        if (scrolls) return false;
      }
    }
    if (el === sheet) break;
  }
  return true;
}

type Drag = { id: number; x0: number; y0: number; t: number; v: number; d: number };
type Opts = { onDismiss: () => void; canDismiss: () => boolean; direction: SwipeDirection };

function setOffset(el: HTMLElement, direction: SwipeDirection, d: number, animate: boolean) {
  el.style.transition = animate ? `transform ${SETTLE_MS}ms ${EASE}` : "none";
  if (d === 0) el.style.transform = "";
  else if (direction === "down") el.style.transform = `translate3d(0, ${d}px, 0)`;
  else el.style.transform = `translate3d(${direction === "right" ? d : -d}px, 0, 0)`;
}

/** Slide out and dismiss, spring back, or (unsaved changes) spring back and ask. */
function release(el: HTMLElement | null, opts: Opts, d: number, v: number) {
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const size = opts.direction === "down" ? rect.height : rect.width;
  if (!shouldDismiss(d, v, size)) return setOffset(el, opts.direction, 0, true);
  if (!opts.canDismiss()) {
    setOffset(el, opts.direction, 0, true);
    return opts.onDismiss();
  }
  el.style.animation = "none";
  setOffset(el, opts.direction, size + 24, true);
  window.setTimeout(opts.onDismiss, SETTLE_MS);
}

/** Move the panel with the finger, tracking velocity along the dismiss axis. */
function follow(el: HTMLElement | null, direction: SwipeDirection, d: Drag, x: number, y: number, t: number) {
  const travel = along(direction, x - d.x0, y - d.y0);
  d.v = (travel - d.d) / Math.max(1, t - d.t);
  d.t = t;
  d.d = travel >= 0 ? travel : travel * BACKWARD_RESISTANCE;
  if (el) setOffset(el, direction, d.d, false);
}

/**
 * The lifted finger must not also tap whatever row the drag ended on. Only a REAL (trusted) click is swallowed: the
 * dismiss itself may be a programmatic `.click()` on the sheet's own Close (`SheetContent`), which must go through.
 */
function swallowNextClick() {
  const swallow = (ev: Event) => {
    if (!ev.isTrusted) return;
    ev.stopPropagation();
    ev.preventDefault();
    window.removeEventListener("click", swallow, { capture: true });
  };
  window.addEventListener("click", swallow, { capture: true });
  window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
}

/** Past the slop, is this touch a swipe toward dismiss (true), or a scroll / sideways move (false)? */
function claimsSwipe(el: HTMLElement, direction: SwipeDirection, dx: number, dy: number, target: Element): boolean {
  const travel = along(direction, dx, dy);
  const cross = direction === "down" ? Math.abs(dx) : Math.abs(dy);
  return travel > 0 && travel >= cross && swipeIsFree(target, el, direction);
}

/**
 * Body swipe on touch, attached natively: a non-passive touchmove is the only way to stop the scroll once the sheet
 * has claimed the gesture. Returns the detach.
 */
function attachBodySwipe(el: HTMLElement, opts: () => Opts): () => void {
  let state: "idle" | "pending" | "dragging" = "idle";
  let body: Drag | null = null;

  const onStart = (e: TouchEvent) => {
    state = "idle";
    const target = e.target as Element | null;
    if (e.touches.length !== 1 || !target) return;
    // The grab zone drives itself through pointer events.
    if (target.closest("[data-slot=sheet-drag-zone]") || target.closest(BODY_NO_DRAG)) return;
    const t = e.touches[0];
    body = { id: t.identifier, x0: t.clientX, y0: t.clientY, t: e.timeStamp, v: 0, d: 0 };
    state = "pending";
  };

  const onMove = (e: TouchEvent) => {
    const d = body;
    const t = d && state !== "idle" ? Array.from(e.touches).find((x) => x.identifier === d.id) : undefined;
    if (!d || !t) return;
    const { direction } = opts();
    if (state === "pending") {
      const dx = t.clientX - d.x0;
      const dy = t.clientY - d.y0;
      if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
      if (!claimsSwipe(el, direction, dx, dy, e.target as Element)) {
        state = "idle";
        return;
      }
      state = "dragging";
      // Start from here, so the sheet does not jump by the slop.
      Object.assign(d, { x0: t.clientX, y0: t.clientY, t: e.timeStamp });
    }
    if (e.cancelable) e.preventDefault();
    follow(el, direction, d, t.clientX, t.clientY, e.timeStamp);
  };

  const onEnd = () => {
    const d = state === "dragging" ? body : null;
    state = "idle";
    body = null;
    if (!d) return;
    swallowNextClick();
    release(el, opts(), d.d, d.v);
  };

  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: false });
  el.addEventListener("touchend", onEnd);
  el.addEventListener("touchcancel", onEnd);
  return () => {
    el.removeEventListener("touchstart", onStart);
    el.removeEventListener("touchmove", onMove);
    el.removeEventListener("touchend", onEnd);
    el.removeEventListener("touchcancel", onEnd);
  };
}

/**
 * Native-iOS-style swipe to dismiss for a sheet. `sheetRef` is the moving panel.
 *
 * - The grab zone (`dragProps`: handle + header) drags at once, mouse or touch.
 * - The BODY drags too, on touch: once the finger has moved past a small slop toward dismiss, and only when nothing
 *   under it would scroll instead (a down swipe needs the content scrolled to its top). Below the slop a tap is a tap.
 *
 * The sheet follows the finger; on release it either slides out and calls `onDismiss` (distance or velocity past the
 * threshold) or springs back. On dismiss the panel's own exit animation is switched off so Radix unmounts it from where
 * the finger left it, with no jump.
 */
export function useSwipeToDismiss<T extends HTMLElement>(
  onDismiss: () => void,
  enabled = true,
  /** False (unsaved changes): a swipe past the threshold springs back and asks through `onDismiss` instead. */
  canDismiss: () => boolean = () => true,
  direction: SwipeDirection = "down",
) {
  // The latest callbacks, so the native listeners never go stale.
  const latest = React.useRef<Opts>({ onDismiss, canDismiss, direction });
  React.useLayoutEffect(() => {
    latest.current = { onDismiss, canDismiss, direction };
  });
  const [panel, setPanel] = React.useState<T | null>(null);
  // An object ref whose setter records the panel: Radix mounts it lazily (on open), and the body listeners follow it.
  const sheetRef = React.useMemo(() => {
    let current: T | null = null;
    return {
      get current() {
        return current;
      },
      set current(el: T | null) {
        current = el;
        setPanel(el);
      },
    } as React.MutableRefObject<T | null>;
  }, []);
  const drag = React.useRef<Drag | null>(null);

  React.useEffect(() => {
    if (!enabled || !panel) return;
    return attachBodySwipe(panel, () => latest.current);
  }, [enabled, panel]);

  // ── Grab zone (pointer: mouse and touch) ──────────────────────────────────
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t: e.timeStamp, v: 0, d: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    follow(panel, direction, d, e.clientX, e.clientY, e.timeStamp);
  };

  const end = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    release(panel, latest.current, d.d, d.v);
  };

  return {
    sheetRef,
    dragProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
      // The browser must not scroll or zoom the page while the finger drags the sheet.
      style: { touchAction: "none" } as React.CSSProperties,
      "data-slot": "sheet-drag-zone",
    },
  };
}
