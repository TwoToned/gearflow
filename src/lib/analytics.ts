/**
 * Analytics event vocabulary + a thin, PII-safe capture wrapper around PostHog.
 *
 * Single source of truth for event names (R-3.1) so dashboards/insights and the
 * emit sites can't drift. The actual PostHog client is initialised in
 * `posthog-provider.tsx` (browser only) — this module just resolves it lazily so
 * importing it from a server module is inert (returns null, never throws).
 *
 * PII policy (R-8.12.4): event *properties* must never carry names, emails,
 * addresses, or free-text notes. Use opaque cuids for entity references. The
 * provider additionally disables autocapture + input capture, so the only data
 * PostHog sees is what we explicitly send through here.
 */

/** Canonical event names. Add here, reference by constant — never inline a string. */
export const AnalyticsEvent = {
  // Performance / latency budget instrumentation (docs/budgets.md registry).
  // WebVital -> T-7 (Core Web Vitals). SlowQuery -> T-9 (interactive query
  // latency, R-8.3.2/#643), emitted by src/lib/prisma-query-timing.ts.
  // ConvexOpLatency -> T-P6 (per-endpoint SLOs, R-8.9.6/#651): emitted
  // server-side by src/lib/convex-op-timing.ts for every Convex query/
  // mutation the app server makes (the backend leg of most interactive
  // server actions). QueueLag -> T-P7 (webhook queue lag, R-9.10/#623),
  // emitted by src/lib/queue-lag-timing.ts.
  WebVital: "web_vital",
  // PageLoad -> T-7 follow-up (FEATUREDOCS/61 "Page load timing"): one event per
  // hard load and per in-app page switch, timing tap -> new page on screen ->
  // no skeletons left. Works on iPhone, which sends no soft-navigation
  // web_vital. Emitted by src/hooks/use-page-load-timing.ts.
  PageLoad: "page_load",
  SlowQuery: "slow_query",
  ConvexOpLatency: "convex_op_latency",
  QueueLag: "queue_lag",
  // AuthCache -> T-9 follow-up (2026-12-14): one event per load of a
  // process-wide auth cache (SSO trusted providers, JWT keyring) plus an
  // interval flush, carrying hit / miss / skip counts, a per-process
  // instance id and the DB region label. Emitted by
  // src/lib/auth-cache-telemetry.ts. No identifiers beyond the random
  // instance id.
  AuthCache: "auth_cache",
  // VendorUsage -> T-P4 (metered vendor cost budget, R-9.12/#764): one event per
  // billable unit against a metered vendor (Resend send, Google Maps
  // autocomplete/place-details request), emitted by
  // src/lib/vendor-cost-tracking.ts + client call sites. No $ conversion is
  // computed in-app (see that module for why) — this is the raw per-unit signal
  // the monthly PostHog insight aggregates.
  VendorUsage: "vendor_usage",
  // Product usage.
  PageView: "$pageview",
  // An error toast the user saw (src/lib/user-error-capture.ts) — for "it said
  // X" bug reports. Carries the rendered message (owner-approved full capture,
  // docs/exceptions.md R-8.12.4).
  UserErrorShown: "user_error_shown",
  // A Convex call that failed on the server for a reason nobody wrote for a user
  // (src/lib/convex-server-error.ts): `reason: "internal"` carries the real cause
  // (`detail`) from convex/lib/internalError.ts; `reason: "masked"` is a failure
  // Convex still masked (only its request id). Sent by the browser client and by
  // the Next server's Convex client.
  ConvexServerError: "convex_server_error",
  // D4 (#1108) — the onboarding/activation funnel (docs/designs/
  // onboarding-and-activation.md §8): signup -> fork -> org created ->
  // setup complete -> four activation milestones. R-8.12.4 applies without
  // exception here: every property below is an enum-ish string or a count,
  // never an org name/email/address/free-text. See SetupStepId/
  // ActivationMilestoneId for the exact enum values each event's `step`/
  // `milestone` property takes.
  OnboardingForkChosen: "onboarding_fork_chosen",
  SetupStepViewed: "setup_step_viewed",
  SetupStepCompleted: "setup_step_completed",
  SetupStepSkipped: "setup_step_skipped",
  SetupCompleted: "setup_completed",
  ActivationMilestone: "activation_milestone",
  ActivationChecklistDismissed: "activation_checklist_dismissed",
} as const;

/** `/welcome`'s three fork destinations (B1, #1092) — {@link AnalyticsEvent.OnboardingForkChosen}. */
export type OnboardingForkChoice = "create" | "join_invite" | "join_domain";

/** The `/setup` wizard's five steps, in order — {@link AnalyticsEvent.SetupStepViewed}/
 *  {@link AnalyticsEvent.SetupStepCompleted}/{@link AnalyticsEvent.SetupStepSkipped}.
 *  Step 1 ("company") is the only one that's never skippable (C1, #1098). */
export type SetupStepId = "company" | "operating" | "branding" | "numbering" | "team_gear";

/** The four D1 (#1105) activation milestones, in the design doc's own
 *  snake_case naming — {@link AnalyticsEvent.ActivationMilestone}. Distinct
 *  from `MilestoneKey` (src/lib/activation-milestones.ts), which uses
 *  camelCase for TS ergonomics; map explicitly at the one emit site rather
 *  than reusing the app-internal casing for an external analytics property. */
export type ActivationMilestoneId = "model" | "asset" | "project" | "line_item";

export type AnalyticsEventName =
  (typeof AnalyticsEvent)[keyof typeof AnalyticsEvent];

type Props = Record<string, string | number | boolean | null | undefined>;

declare global {
  interface Window {
    /** Set by posthog-provider.tsx after init; undefined until then / when unconfigured. */
    posthog?: {
      capture: (event: string, properties?: Props) => void;
      identify?: (distinctId: string, personProps?: Props) => void;
      group?: (groupType: string, groupKey: string, groupProps?: Props) => void;
      reset?: () => void;
    };
  }
}

/**
 * Fire-and-forget capture. No-ops on the server and whenever PostHog isn't
 * initialised (key unset, or before the provider mounts), so call sites never
 * need to guard.
 */
export function capture(event: AnalyticsEventName, properties?: Props): void {
  if (typeof window === "undefined") return;
  const ph = window.posthog;
  if (!ph || typeof ph.capture !== "function") return;
  ph.capture(event, properties);
}

/**
 * Identify the current PostHog person: the Better Auth user id, the same id the
 * server tags its errors with (`instrumentation.ts`), so a user's replay, events
 * and server-side errors land on ONE person. Person properties (name, email,
 * role) are sent too: owner-approved full capture, registered as the R-8.12.4
 * exception in docs/exceptions.md. PostHogIdentify is the only call site.
 */
export function identify(distinctId: string, personProps?: Props): void {
  if (typeof window === "undefined") return;
  const ph = window.posthog;
  if (!ph || typeof ph.identify !== "function") return;
  if (personProps) ph.identify(distinctId, personProps);
  else ph.identify(distinctId);
}

/** PostHog group type for an organization (tenant). One definition (R-3.1): browser and server both use it. */
const ORG_GROUP_TYPE = "organization";

/** Attach the active organization as a PostHog group: every later event carries it. */
export function setAnalyticsOrganization(orgId: string, orgProps?: Props): void {
  if (typeof window === "undefined") return;
  const ph = window.posthog;
  if (!ph || typeof ph.group !== "function") return;
  ph.group(ORG_GROUP_TYPE, orgId, orgProps);
}

/** Clear the identified person (sign-out) so a shared device doesn't carry the identity forward. */
export function resetAnalyticsIdentity(): void {
  if (typeof window === "undefined") return;
  const ph = window.posthog;
  if (!ph || typeof ph.reset !== "function") return;
  ph.reset();
}
