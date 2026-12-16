"use client";
// use-client: initialises the PostHog browser SDK (window-only) and captures
// SPA pageviews + Core Web Vitals — all client-side concerns.

import { Suspense, useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { usePageLoadTiming } from "@/hooks/use-page-load-timing";
import { logger } from "@/lib/logger";
import { capture, AnalyticsEvent } from "@/lib/analytics";
import { redactSensitiveUrl, URL_PROPERTIES } from "@/lib/analytics-url";
import { installUserErrorCapture } from "@/lib/user-error-capture";
import type { PostHogConfig } from "posthog-js";

/**
 * PostHog analytics provider.
 *
 * Inert unless NEXT_PUBLIC_POSTHOG_KEY is set (dev/local without the key sends
 * nothing). Full capture for bug reports and feature requests (owner decision
 * 2026-12-14, registered as the R-8.12.4 exception in docs/exceptions.md: Flow
 * is an internal tool and PostHog is a trusted processor):
 *
 * - **Session replay ON**, text and inputs visible, except password inputs
 *   (always masked by the recorder) and anything marked `data-ph-mask` /
 *   `.ph-no-capture`. Console logs ride the replay (project setting). Network
 *   requests are recorded as TIMINGS only, never headers or bodies: those carry
 *   Better Auth cookies, Convex JWTs and API keys, which are credentials, not
 *   analytics data.
 * - **Autocapture ON** (clicks, form submits, rage and dead clicks, heatmaps),
 *   plus manual `$pageview`s on every SPA navigation and Core Web Vitals.
 * - Every event carries `app_release` (the deployed commit) and `app_env`, so a
 *   report pins to a deploy and matches the uploaded sourcemaps.
 * - URLs keep their query string (it is the app's state) with credential
 *   parameters blanked (`redactSensitiveUrl`).
 * - `toast.error` is captured as `user_error_shown`, so "it said X" reports
 *   can be found ({@link installUserErrorCapture}).
 * - Identity: person = the user's id, org = a PostHog group (PostHogIdentify).
 */
const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
// `||`, not `??`: an unset GitHub Actions repo variable is inlined at build
// time as an empty string, not undefined — `?? default` never catches that,
// so posthog-js gets api_host: "" and silently sends everything same-origin
// instead of to PostHog (production symptom: requests to /e, /array/*, /flags
// on this app's own domain, 307-redirected into the login page).
const posthogHost =
  process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

// The SDK (~50 KB gzip) is dynamically imported so it lands in its own async
// chunk, NOT the entry-route First Load JS (keeps the bundle-ratchet gate green).
let initState: "idle" | "loading" | "ready" | "inert" = "idle";
let initPromise: Promise<boolean> | null = null;

/** posthog-js init options: full capture under the docs/exceptions.md R-8.12.4 row. */
function initOptions(): Partial<PostHogConfig> {
  return {
    api_host: posthogHost,
    autocapture: true,
    capture_pageview: false,
    capture_pageleave: true,
    capture_dead_clicks: true,
    enable_heatmaps: true,
    // PostHog Error Tracking: uncaught errors + unhandled rejections (#650).
    capture_exceptions: true,
    // Network timings for replay and web vitals; never headers or bodies.
    capture_performance: { network_timing: true, web_vitals: true },
    disable_session_recording: false,
    enable_recording_console_log: true,
    session_recording: {
      maskAllInputs: false,
      maskInputOptions: { password: true },
      maskTextSelector: "[data-ph-mask]",
      recordHeaders: false,
      recordBody: false,
      maskCapturedNetworkRequestFn: (request) => ({ ...request, name: redactSensitiveUrl(request.name) }),
    },
    person_profiles: "identified_only",
    sanitize_properties: (props) => {
      for (const k of URL_PROPERTIES) {
        const v = props[k];
        if (typeof v === "string") props[k] = redactSensitiveUrl(v);
      }
      return props;
    },
  };
}

/**
 * Exported so other client components (PostHogIdentify) can await SDK readiness
 * before calling identify()/capture() directly, without re-implementing the
 * init/inert/dedup state machine below.
 */
export function ensureInit(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (initState === "ready") return Promise.resolve(true);
  if (initState === "inert") return Promise.resolve(false);
  if (initPromise) return initPromise;

  if (!posthogKey) {
    initState = "inert";
    if (process.env.NODE_ENV !== "production") {
      logger.warn(
        "[posthog] NEXT_PUBLIC_POSTHOG_KEY is not set — analytics provider is inert.",
      );
    }
    return Promise.resolve(false);
  }

  initState = "loading";
  initPromise = import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(posthogKey, initOptions());
      posthog.register({
        app_release: process.env.NEXT_PUBLIC_APP_RELEASE || "dev",
        app_env: process.env.NODE_ENV,
      });
      installUserErrorCapture();
      // Expose for the isomorphic capture() helper (src/lib/analytics.ts).
      window.posthog = posthog;
      initState = "ready";
      return true;
    })
    .catch((err) => {
      initState = "inert";
      logger.warn("[posthog] SDK failed to load — analytics disabled", { err });
      return false;
    });
  return initPromise;
}

function useCaptureWebVitals() {
  useReportWebVitals((metric) => {
    // Maps to the Core Web Vitals budget registered in README.md (T-7);
    // alerting lives in PostHog (see the "CWV p75 —" insights/alerts, R-8.1.5).
    // Await init so a vital that fires before the SDK chunk loads isn't lost.
    void ensureInit().then((ready) => {
      if (!ready) return;
      capture(AnalyticsEvent.WebVital, {
        metric: metric.name,
        value: Math.round(metric.value),
        rating: metric.rating,
        navigation_type: metric.navigationType,
      });
    });
  });
}

/**
 * `page_load`: tap -> new page on screen -> data shown, per hard load and page
 * switch (FEATUREDOCS/61, "Page load timing"). usePathname needs no Suspense.
 */
function PageLoadTimer() {
  usePageLoadTiming((props) => {
    void ensureInit().then((ready) => {
      if (ready) capture(AnalyticsEvent.PageLoad, props);
    });
  });
  return null;
}

/**
 * Pageview tracker — isolated because useSearchParams() opts the subtree into
 * dynamic rendering and must sit under a Suspense boundary (Next build rule).
 * Keeping it a leaf means the app tree above is never suspended by it.
 */
function PageViewTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    // searchParams is a dep so a param-only navigation still registers a view;
    // the value itself is never sent (sanitize_properties strips the query).
    void ensureInit().then((ready) => {
      if (ready) capture(AnalyticsEvent.PageView);
    });
  }, [pathname, searchParams]);

  return null;
}

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  useCaptureWebVitals();
  return (
    <>
      <Suspense fallback={null}>
        <PageViewTracker />
      </Suspense>
      <PageLoadTimer />
      {children}
    </>
  );
}
