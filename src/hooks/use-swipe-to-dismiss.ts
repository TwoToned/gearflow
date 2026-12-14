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
export type SwipeDirection = "down" | "left" | "right";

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
export function swipeIsFree(target: Element | null, sheet: Element, direction: SwipeDirection): boolean {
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

type Drag = { id: number; x0: number; y0: number; last: number; t: number; v: number; d: number };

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
  // An object ref whose setter tells the body listeners the panel (re)mounted: Radix mounts it lazily, on open.
  const onPanel = React.useRef<(el: T | null) => void>(() => {});
  const sheetRef = React.useMemo(() => {
    let current: T | null = null;
    return {
      get current() {
        return current;
      },
      set current(el: T | null) {
        current = el;
        onPanel.current(el);
      },
    } as React.MutableRefObject<T | null>;
  }, []);
  const drag = React.useRef<Drag | null>(null);
  // The latest callbacks, so the native listeners below never go stale.
  const latest = React.useRef({ onDismiss, canDismiss, enabled, direction });
  latest.current = { onDismiss, canDismiss, enabled, direction };

  const setOffset = React.useCallback((d: number, animate: boolean) => {
    const el = sheetRef.current;
    if (!el) return;
    const dir = latest.current.direction;
    el.style.transition = animate ? `transform ${SETTLE_MS}ms ${EASE}` : "none";
    if (d === 0) el.style.transform = "";
    else if (dir === "down") el.style.transform = `translate3d(0, ${d}px, 0)`;
    else el.style.transform = `translate3d(${dir === "right" ? d : -d}px, 0, 0)`;
  }, []);

  const release = React.useCallback(
    (d: number, v: number) => {
      const el = sheetRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const size = latest.current.direction === "down" ? rect.height : rect.width;
      if (!shouldDismiss(d, v, size)) return setOffset(0, true);
      if (!latest.current.canDismiss()) {
        setOffset(0, true);
        return latest.current.onDismiss();
      }
      el.style.animation = "none";
      setOffset(size + 24, true);
      window.setTimeout(() => latest.current.onDismiss(), SETTLE_MS);
    },
    [setOffset],
  );

  const follow = (d: Drag, x: number, y: number, t: number) => {
    const travel = along(latest.current.direction, x - d.x0, y - d.y0);
    const dt = Math.max(1, t - d.t);
    d.v = (travel - d.d) / dt;
    d.t = t;
    d.d = travel >= 0 ? travel : travel * BACKWARD_RESISTANCE;
    setOffset(d.d, false);
  };

  // ── Grab zone (pointer: mouse and touch) ──────────────────────────────────
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, last: e.clientY, t: e.timeStamp, v: 0, d: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    follow(d, e.clientX, e.clientY, e.timeStamp);
  };

  const end = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    release(d.d, d.v);
  };

  // ── Body (touch): attached natively, because a non-passive touchmove is the only way to stop the scroll ────────
  React.useEffect(() => {
    if (!enabled) return;
    let attached: T | null = null;
    let state: "idle" | "pending" | "dragging" | "ignore" = "idle";
    let body: Drag | null = null;

    const onStart = (e: TouchEvent) => {
      const el = attached;
      const target = e.target as Element | null;
      state = "idle";
      if (!el || e.touches.length !== 1 || !target) return;
      // The grab zone drives itself through pointer events.
      if (target.closest("[data-slot=sheet-drag-zone]") || target.closest(BODY_NO_DRAG)) return;
      const t = e.touches[0];
      body = { id: t.identifier, x0: t.clientX, y0: t.clientY, last: t.clientY, t: e.timeStamp, v: 0, d: 0 };
      state = "pending";
    };

    const onMove = (e: TouchEvent) => {
      const el = attached;
      if (!el || !body || state === "idle" || state === "ignore") return;
      const t = Array.from(e.touches).find((x) => x.identifier === body!.id);
      if (!t) return;
      if (state === "pending") {
        const dx = t.clientX - body.x0;
        const dy = t.clientY - body.y0;
        if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
        const dir = latest.current.direction;
        const travel = along(dir, dx, dy);
        const cross = dir === "down" ? Math.abs(dx) : Math.abs(dy);
        if (travel <= 0 || travel < cross || !swipeIsFree(e.target as Element, el, dir)) {
          state = "ignore";
          return;
        }
        state = "dragging";
        // Start from here, so the sheet does not jump by the slop.
        body.x0 = t.clientX;
        body.y0 = t.clientY;
        body.t = e.timeStamp;
      }
      if (e.cancelable) e.preventDefault();
      follow(body, t.clientX, t.clientY, e.timeStamp);
    };

    const onEnd = () => {
      const wasDragging = state === "dragging";
      const d = body;
      state = "idle";
      body = null;
      if (!wasDragging || !d) return;
      // The lifted finger must not also tap whatever row it ended on.
      const swallow = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
      release(d.d, d.v);
    };

    const detach = () => {
      if (!attached) return;
      attached.removeEventListener("touchstart", onStart);
      attached.removeEventListener("touchmove", onMove);
      attached.removeEventListener("touchend", onEnd);
      attached.removeEventListener("touchcancel", onEnd);
      attached = null;
    };
    const attach = (el: T | null) => {
      if (el === attached) return;
      detach();
      if (!el) return;
      el.addEventListener("touchstart", onStart, { passive: true });
      el.addEventListener("touchmove", onMove, { passive: false });
      el.addEventListener("touchend", onEnd);
      el.addEventListener("touchcancel", onEnd);
      attached = el;
    };

    onPanel.current = attach;
    attach(sheetRef.current);
    return () => {
      onPanel.current = () => {};
      detach();
    };
  }, [enabled, release, sheetRef]);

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
