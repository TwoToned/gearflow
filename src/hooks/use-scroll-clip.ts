"use client";

import * as React from "react";

/**
 * True while a scroll container has content past its END on `axis` (it overflows and is not scrolled to the end).
 * Drives the one "there is more" affordance: a fade on the trailing edge, so a clipped last item reads as scrollable
 * instead of as cut off under the control beside it. Re-measures on scroll and on resize; false where it cannot measure.
 * Takes the element itself (keep it in state via a callback ref), so a container that mounts late is still watched.
 */
export function useScrollClip(el: HTMLElement | null, axis: "x" | "y"): boolean {
  const [clipped, setClipped] = React.useState(false);
  React.useEffect(() => {
    if (!el) return;
    const measure = () =>
      setClipped(
        axis === "x" ? el.scrollWidth - el.scrollLeft - el.clientWidth > 1 : el.scrollHeight - el.scrollTop - el.clientHeight > 1,
      );
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    // Content growing (a module's sub-rows opening) changes the scroll size without resizing the box.
    for (const child of Array.from(el.children)) ro?.observe(child);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [el, axis]);
  return el ? clipped : false;
}

/** The trailing-edge fades (Tailwind arbitrary `mask-image`), one per axis. */
export const SCROLL_CLIP_FADE = {
  x: "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
  y: "[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]",
} as const;
