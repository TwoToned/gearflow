"use client";
// use-client: reads performance timing, DOM mutations and window events.

import { useEffect, useEffectEvent, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  hardLoadKind,
  routeTemplate,
  softNavStart,
  READY_TIMEOUT_MS,
  type PageLoadKind,
} from "@/lib/page-load-timing";
import { detectPlatform, type Platform } from "@/lib/native/platform";

let lastTapAt: number | null = null;
let lastPopstateAt: number | null = null;
let listenersInstalled = false;

function installListeners() {
  if (listenersInstalled) return;
  listenersInstalled = true;
  // Capture phase so a handler that stops propagation can't hide the tap.
  const onTap = () => {
    lastTapAt = performance.now();
  };
  document.addEventListener("pointerdown", onTap, { capture: true, passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter") onTap();
  }, { capture: true, passive: true });
  window.addEventListener("popstate", () => {
    lastPopstateAt = performance.now();
  });
}

const SKELETON = '[data-slot="skeleton"]';

/**
 * Resolves with the time the page under `root` had no skeletons left for two
 * frames in a row, or null on timeout. `cancelled()` stops it early.
 */
function waitForReady(root: Element, cancelled: () => boolean): Promise<{ readyAt: number | null; sawSkeleton: boolean }> {
  return new Promise((resolve) => {
    let sawSkeleton = false;
    let clearFrames = 0;
    const deadline = performance.now() + READY_TIMEOUT_MS;
    const tick = () => {
      if (cancelled()) return resolve({ readyAt: null, sawSkeleton });
      const now = performance.now();
      if (root.querySelector(SKELETON)) {
        sawSkeleton = true;
        clearFrames = 0;
      } else if (++clearFrames >= 2) {
        return resolve({ readyAt: now, sawSkeleton });
      }
      if (now > deadline) return resolve({ readyAt: null, sawSkeleton });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Sends one `page_load` event per hard load and per in-app page switch
 * (FEATUREDOCS/61, "Page load timing"):
 *
 * - `shell_ms`: start -> the new route is on screen (its loading skeleton or
 *   the page itself). Start is the tap or Back/Forward for a page switch, and
 *   the browser's navigation start for a hard load.
 * - `ready_ms`: start -> no skeletons left in the page (data shown).
 *   Null with `timed_out` if that takes over 20 s.
 *
 * Skipped when the tab is hidden during the measurement (a backgrounded phone
 * pauses frames, which would inflate the numbers) or when another navigation
 * starts first. Route changes that no tap caused (redirects) are skipped too.
 */
export type PageLoadProps = {
  kind: PageLoadKind;
  route: string;
  shell_ms: number;
  ready_ms: number | null;
  timed_out: boolean;
  skeleton_shown: boolean;
  ttfb_ms: number | null;
  standalone: boolean;
  /** web, pwa, or the desktop app (macos-shell / windows-shell). */
  platform: Platform;
  sw_controlled: boolean;
};

function platformProps(): Pick<PageLoadProps, "standalone" | "platform"> {
  const { platform } = detectPlatform();
  // `standalone` keeps its old meaning (an installed PWA) so existing charts don't shift.
  return { standalone: platform === "pwa", platform };
}

/** `report` sends the event; the PostHog provider passes one that waits for the SDK to load. */
export function usePageLoadTiming(report: (props: PageLoadProps) => void): void {
  const pathname = usePathname();
  const first = useRef(true);
  const send = useEffectEvent(report);

  useEffect(() => {
    if (typeof window === "undefined" || typeof performance === "undefined") return;
    installListeners();
    const committedAt = performance.now();
    let kind: PageLoadKind;
    let startedAt: number;
    let ttfb: number | null = null;

    if (first.current) {
      first.current = false;
      const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
      kind = hardLoadKind(nav?.type);
      startedAt = 0;
      ttfb = nav ? Math.round(nav.responseStart) : null;
    } else {
      const start = softNavStart(committedAt, lastTapAt, lastPopstateAt);
      if (!start) return;
      ({ kind, startedAt } = start);
    }
    // Consume the trigger so a later redirect isn't credited to this tap.
    lastTapAt = null;
    lastPopstateAt = null;

    let stale = false;
    let wentHidden = document.visibilityState === "hidden";
    const onVis = () => {
      if (document.visibilityState === "hidden") wentHidden = true;
    };
    document.addEventListener("visibilitychange", onVis);

    const root = document.querySelector('[data-slot="app-main"]') ?? document.body;
    void waitForReady(root, () => stale || wentHidden).then(({ readyAt, sawSkeleton }) => {
      document.removeEventListener("visibilitychange", onVis);
      if (stale || wentHidden) return;
      send({
        kind,
        route: routeTemplate(pathname),
        shell_ms: Math.round(committedAt - startedAt),
        ready_ms: readyAt === null ? null : Math.round(readyAt - startedAt),
        timed_out: readyAt === null,
        skeleton_shown: sawSkeleton,
        ttfb_ms: ttfb,
        ...platformProps(),
        sw_controlled: Boolean(navigator.serviceWorker?.controller),
      });
    });

    return () => {
      stale = true;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pathname]);
}
