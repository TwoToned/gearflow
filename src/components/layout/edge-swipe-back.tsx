"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";

/** A touch must START this close to the left edge to be a back swipe. */
export const EDGE_PX = 24;
/** Past this travel (or a flick), a release goes back. */
const COMMIT_PX = 80;
const VELOCITY_PX_MS = 0.5;
/** The indicator stops travelling here. */
const MAX_PULL_PX = 64;
const SLOP_PX = 10;

export function shouldGoBack(dx: number, velocity: number): boolean {
  return dx > 0 && (dx > COMMIT_PX || velocity > VELOCITY_PX_MS);
}

/**
 * An installed iOS web app (`navigator.standalone`) has no browser chrome, so there is no swipe-from-the-edge to go
 * back, the one gesture every iPhone user reaches for. Android has the system back gesture, and a browser tab has its
 * own, so this runs ONLY in iOS standalone mode.
 */
function isIosStandalone(): boolean {
  return typeof navigator !== "undefined" && (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** A modal (sheet, dialog, camera) owns the screen: the back swipe must not navigate away under it. */
function overlayOpen(): boolean {
  return document.body.style.pointerEvents === "none" || !!document.querySelector("[role=dialog][data-state=open]");
}

/**
 * Swipe right from the left edge to go back (iOS standalone only). A chevron follows the finger and fills in once a
 * release would commit; a short or vertical drag does nothing. Navigation is `router.back()`, only when there is
 * somewhere to go back to.
 */
export function EdgeSwipeBack() {
  const router = useRouter();
  const indicator = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isIosStandalone()) return;
    let track: { id: number; x0: number; y0: number; t: number; v: number; dx: number; on: boolean } | null = null;

    const paint = (dx: number, y: number) => {
      const el = indicator.current;
      if (!el) return;
      const pull = Math.min(dx, MAX_PULL_PX * 1.6) / 1.6;
      const ready = shouldGoBack(dx, 0);
      el.style.opacity = dx > 0 ? String(Math.min(1, dx / COMMIT_PX)) : "0";
      el.style.transform = `translate3d(${pull - 44}px, ${y - 22}px, 0)`;
      el.dataset.ready = ready ? "true" : "false";
    };
    const hide = () => {
      const el = indicator.current;
      if (!el) return;
      el.style.transition = "opacity 160ms ease, transform 160ms ease";
      el.style.opacity = "0";
      window.setTimeout(() => {
        if (indicator.current) indicator.current.style.transition = "none";
      }, 170);
    };

    const onStart = (e: TouchEvent) => {
      track = null;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX > EDGE_PX || overlayOpen()) return;
      if ((e.target as Element | null)?.closest("[data-no-swipe]")) return;
      track = { id: t.identifier, x0: t.clientX, y0: t.clientY, t: e.timeStamp, v: 0, dx: 0, on: false };
    };
    const onMove = (e: TouchEvent) => {
      if (!track) return;
      const t = Array.from(e.touches).find((x) => x.identifier === track!.id);
      if (!t) return;
      const dx = t.clientX - track.x0;
      const dy = t.clientY - track.y0;
      if (!track.on) {
        if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
        if (dx <= 0 || Math.abs(dy) > dx) {
          track = null; // a scroll, not a back swipe
          return;
        }
        track.on = true;
      }
      if (e.cancelable) e.preventDefault();
      const dt = Math.max(1, e.timeStamp - track.t);
      track.v = (dx - track.dx) / dt;
      track.t = e.timeStamp;
      track.dx = dx;
      paint(dx, t.clientY);
    };
    const onEnd = () => {
      const tr = track;
      track = null;
      if (!tr?.on) return;
      hide();
      if (shouldGoBack(tr.dx, tr.v) && window.history.length > 1) router.back();
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [router]);

  return (
    <div
      ref={indicator}
      aria-hidden="true"
      data-ready="false"
      className="pointer-events-none fixed left-0 top-0 z-[60] grid size-11 place-items-center rounded-full border border-line bg-elev text-ink-2 opacity-0 shadow-[var(--sh-card)] data-[ready=true]:bg-red data-[ready=true]:text-white md:hidden"
    >
      <ChevronLeft className="size-5" />
    </div>
  );
}
