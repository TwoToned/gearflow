"use client";

import * as React from "react";

/** Past this share of the sheet's height (capped in px), a release dismisses. */
const DISTANCE_SHARE = 0.25;
const DISTANCE_MAX_PX = 140;
/** A flick faster than this (px/ms, downward) dismisses however short it was. */
const VELOCITY_PX_MS = 0.5;
/** Upward drags give this fraction of the finger's travel (a rubber band, never a lift). */
const UPWARD_RESISTANCE = 0.15;
const SETTLE_MS = 220;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)"; // iOS sheet curve

/** A drag that starts on a control is that control's tap, never a swipe. */
const INTERACTIVE = "button, a, input, textarea, select, [role=button], [role=tab], [role=menuitem], [contenteditable=true]";

export function shouldDismiss(dy: number, velocity: number, height: number): boolean {
  if (dy <= 0) return false;
  return velocity > VELOCITY_PX_MS || dy > Math.min(height * DISTANCE_SHARE, DISTANCE_MAX_PX);
}

/**
 * Native-iOS-style swipe down to dismiss for a bottom sheet. Spread `dragProps` on the grab zone (handle + header);
 * `sheetRef` is the moving panel. The sheet follows the finger; on release it either slides out and calls
 * `onDismiss` (distance or velocity past the threshold) or springs back. On dismiss the panel's own exit animation is
 * switched off so Radix unmounts it from where the finger left it, with no jump.
 */
export function useSwipeToDismiss<T extends HTMLElement>(
  onDismiss: () => void,
  enabled = true,
  /** False (unsaved changes): a swipe past the threshold springs back and asks through `onDismiss` instead. */
  canDismiss: () => boolean = () => true,
) {
  const sheetRef = React.useRef<T | null>(null);
  const drag = React.useRef<{ id: number; y0: number; last: number; t: number; v: number; dy: number } | null>(null);

  const setY = (y: number, animate: boolean) => {
    const el = sheetRef.current;
    if (!el) return;
    el.style.transition = animate ? `transform ${SETTLE_MS}ms ${EASE}` : "none";
    el.style.transform = y === 0 ? "" : `translate3d(0, ${y}px, 0)`;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    drag.current = { id: e.pointerId, y0: e.clientY, last: e.clientY, t: e.timeStamp, v: 0, dy: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (e.clientY - d.last) / dt;
    d.last = e.clientY;
    d.t = e.timeStamp;
    const raw = e.clientY - d.y0;
    d.dy = raw >= 0 ? raw : raw * UPWARD_RESISTANCE;
    setY(d.dy, false);
  };

  const end = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const el = sheetRef.current;
    const height = el?.getBoundingClientRect().height ?? 0;
    if (el && shouldDismiss(d.dy, d.v, height) && !canDismiss()) {
      setY(0, true);
      onDismiss();
    } else if (el && shouldDismiss(d.dy, d.v, height)) {
      el.style.animation = "none";
      setY(height + 24, true);
      window.setTimeout(onDismiss, SETTLE_MS);
    } else {
      setY(0, true);
    }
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
