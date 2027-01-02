# Observability: Analytics + Error Tracking (PostHog)

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-23 (review quarterly — POLICY.md R-5.5)_

Single provider for product analytics, Core Web Vitals, and error tracking. PostHog replaced
Sentry entirely (#650) — Sentry captured errors only; PostHog covers both without a second
vendor SDK to keep PII-hardened.

## Client

`src/components/providers/posthog-provider.tsx` dynamically imports `posthog-js` (own async
chunk, not entry First Load JS) and initializes it only if `NEXT_PUBLIC_POSTHOG_KEY` is set —
inert (no-op) in dev/local without it. **Full capture, under a registered exception**
(`docs/exceptions.md`, R-8.12.4/R-8.9.4, owner decision 2026-12-14, expires 2027-06-14): Flow is
internal-only and the goal is a data foundation for PostHog-backed bug reports and feature
requests, so a replay must show what the user saw.

- **Session replay ON**: `disable_session_recording: false`, inputs and text unmasked except
  `password` inputs and `[data-ph-mask]`; console logs recorded; network timing recorded with
  NO headers or bodies, request names through `redactSensitiveUrl`.
- `autocapture: true`, `capture_dead_clicks`, `enable_heatmaps`, `capture_pageleave`, web vitals
  + network timing (`capture_performance`).
- `capture_pageview: false`: page views are still sent manually on App Router navigation.
- `capture_exceptions: true`: uncaught errors and unhandled rejections.
- `person_profiles: "identified_only"`.
- `sanitize_properties` runs `redactSensitiveUrl` (`src/lib/analytics-url.ts`) over
  `$current_url` / `$referrer` / `$initial_*`: a param or fragment whose name looks like a secret
  (token, key, code, state, signature, session, …) becomes `[redacted]`; the rest is kept.
- Super properties `app_release` (`NEXT_PUBLIC_APP_RELEASE`, the Dockerfile sets it from the
  sourcemap release) and `app_env`, so a replay or error is tied to a build.
- `installUserErrorCapture()` (`src/lib/user-error-capture.ts`) wraps sonner's `toast.error`
  once: every error a user is SHOWN becomes a `user_error_shown` event (message, description,
  path), so "it said X" is searchable next to the replay.
- `convex_server_error` (`src/lib/convex-server-error.ts`): a Convex call that failed on the
  server for a reason nobody wrote for a user. Public functions turn an unexpected throw into
  `ConvexError({ code: "INTERNAL_ERROR", ref, detail })` (`convex/lib/functions.ts`), so the
  real cause survives production masking; the browser and the Next server's Convex clients send
  it (function, kind, `ref`, request id, `detail` capped at 300 characters, path). `reason:
  "masked"` is a failure Convex still masked (only the request id). Search by the `ref` a user
  quotes; the Convex log has the full stack under `[internal error ref <ref>]`.

Emit events only through `src/lib/analytics.ts` (`capture()` + `AnalyticsEvent` enum) — the
single source of truth for event names, isomorphic and no-op-safe.

**Identity** (`src/components/providers/posthog-identify.tsx`, mounted once in
`(app)/layout.tsx`): the PostHog person is the **Better Auth user id** (`identify(user.id, {
email, name, role, member_id })`), so one person spans every org they belong to; the active org
is the `organization` group (`setAnalyticsOrganization(org.id, { name, slug })`,
`ORG_GROUP_TYPE`). It re-identifies when the role or membership changes, re-groups on an org
switch, and resets on sign-out so a shared device (the warehouse floor PWA) doesn't carry the
previous user into the next session. The server uses the same keys (below), so client events,
server errors and the audit export join on one person and one group.

## Page load timing (`page_load`)

One `page_load` event per hard load and per in-app page switch, so PostHog shows how
long pages take on each device (`$device_type`, `$os` come with every event) and the
event sits on the session replay timeline. Added because the soft-navigation
`web_vital` LCP comes only from Chromium: an iPhone sends none.

- Hook: `src/hooks/use-page-load-timing.ts`, mounted once by `PostHogProvider`
  (`PageLoadTimer`). Pure helpers and their tests: `src/lib/page-load-timing.ts`.
- Start: the tap (capture-phase `pointerdown`, or Enter) or Back/Forward (`popstate`)
  that preceded the route change; the browser's navigation start for a hard load. A
  route change with no tap in the last 10 s (a redirect) is not reported.
- Properties: `kind` (`hard` | `reload` | `soft` | `back_forward`), `route` (path with
  id segments as `:id`, e.g. `/projects/:id`), `shell_ms` (start -> the new route is on
  screen, skeleton or page), `ready_ms` (start -> no `[data-slot="skeleton"]` left inside
  `main` for two frames, i.e. data shown; null with `timed_out` past 20 s),
  `skeleton_shown`, `ttfb_ms` (hard loads), `standalone` (installed PWA), `platform` (web, pwa, macos-shell or windows-shell; FEATUREDOCS/86), `sw_controlled`
  (a service worker served the page).
- Dropped when the tab goes hidden mid-measure (a backgrounded phone stops painting)
  or another navigation starts first.
- `Skeleton` (`src/components/ui/skeleton.tsx`) carries `data-slot="skeleton"` for this.
  A page that shows a hand-rolled `animate-pulse` placeholder instead reads as ready early.
- No PII: route templates only, no ids or query strings.

## Server

`src/lib/posthog-server.ts` — a `posthog-node` singleton authenticated with the same public
`phc_` key (no runtime secret). `captureServerException(error, context, actor?)` never throws;
with an `actor` it captures against the user id with `$groups.organization` = the org id, else a
fixed `"server"` distinctId. `instrumentation.ts`'s `onRequestError` resolves the actor from the
request's session (best effort) and adds `route_type` + the redacted path;
`src/lib/process-safety.ts`'s uncaught-exception/unhandled-rejection net reports as `"server"`.
Dynamically imported so it never loads in the edge runtime (posthog-node is Node-only).

**A peer hanging up is not a fault.** The `uncaughtException` net exits(1) so the container
restarts clean rather than serving from a corrupt process — but it makes an exception for
socket-level codes that only mean the OTHER end went away mid-request (`ECONNRESET`,
`ECONNABORTED`, `EPIPE`, `ERR_STREAM_PREMATURE_CLOSE`): a user navigating off, hitting
Escape, losing signal, or a proxy timing out. Those are logged and execution continues.

Exiting on them is worse than the error: nothing in the process is corrupt, yet the exit
kills every OTHER in-flight request and hands the next visitors a 502 while the container
comes back — which is the exact intermittent-502 failure mode this module exists to
prevent, so treating a disconnect as fatal turns the safety net into the outage. They are
deliberately NOT reported to PostHog either: a client hanging up is routine and its volume
scales with traffic, while error tracking is for defects.

The check is on `err.code` against a narrow list, never the message, so a genuine fault that
merely mentions a disconnect code still exits (pinned by a test). Node's caveat about
resuming after an uncaught exception governs everything outside that list.

Seen in the wild as a dead Next dev server under Playwright: a request aborted while a route
was still compiling threw a bare `Error: aborted` carrying `ECONNRESET`, this net exited, and
every later test got `ERR_CONNECTION_REFUSED`. That is the #725 crash class
`playwright.config.ts` separately works around by serving the harness suite from a prebuilt
`next start`.

## Product events (audit-log export)

Product events are NOT hand-emitted at each write: the audit log already records every
meaningful write once, server-side, with the actor. `convex/posthogExport.ts` (`run`, a
one-minute cron in `convex/crons.ts`) reads `activityLogs` newer than its cursor
(`posthogExportCursors`, by `_creationTime`, ≤ 10 pages of 200 per run) and POSTs them to
PostHog's `/batch/` endpoint. The first run only sets the cursor to now (no back-fill); the
cursor advances after each page PostHog accepts, so a failure resends that page on the next
run rather than dropping it. Inert without the Convex `POSTHOG_KEY` env var
(same one `convex/lib/errorReporting.ts` reads; `POSTHOG_HOST` optional).

`convex/lib/productEvents.ts` is the ONE mapping (`toPostHogEvent`): job created / status changed
/ version created / made live, quote created / sent / accepted / declined / recalled, invoice
created / issued / voided / credit, payment recorded / voided, gear deployed / returned / force
returned / scan verified, write undone; every other audit row is `flow_audit` with its
`entity_type` + `action`. Each carries `distinct_id` = the actor's user id (`"server"` for a
system write), `$groups.organization`, `actor` (`agent` for an API key), entity id / name,
`project_id` / `asset_id` where known, `from_status` / `to_status`, the summary and `audit_id`.
To add a named event, add a rule there; never `capture()` the same write from the client too.
Prep / pack writes no audit row today, so there is no prep event.

## Test Fake

`src/lib/posthog-fake.ts`'s `createFakePostHog()` is the deterministic, inspectable
counterpart to `captureServerException`/`captureServerEvent` for unit tests (POLICY.md
R-8.10.4) — an in-memory capture recorder, mirroring the `email-fake.ts` pattern. It is
not wired into `posthog-server.ts` via dependency injection; tests that need a fake import
it directly in place of the real functions.

## Sourcemaps (readable stack traces)

`next.config.ts` wraps the Next config with `withPostHogConfig` from `@posthog/nextjs-config`
— **outermost wrapper**, required, or its build hooks are silently dropped (see the code
comment / github.com/PostHog/posthog-js/issues/3572).

`sourcemaps.enabled` is gated on `POSTHOG_SOURCEMAPS_REQUIRED`, a flag only the production
`Dockerfile` sets (hardcoded `true`, not passed from local dev or the PR-validation `Build`
job in `ci.yml`). When it's on, the plugin throws synchronously at config-resolution time if
`POSTHOG_CLI_TOKEN` / `POSTHOG_CLI_ENV_ID` are missing — a hard build failure, not a silent
skip (R-8.9.2). `POSTHOG_CLI_TOKEN` is passed to the Docker build as a **BuildKit secret
mount** (not a build-arg) so the write-scoped personal API key never lands in an image layer;
`POSTHOG_CLI_ENV_ID` and `POSTHOG_RELEASE_VERSION` (`github.sha`) are ordinary build-args.

## Latency budgets (T-9 query timing, T-P6 per-endpoint SLOs)

Two Prisma/Convex-level extensions time every call and report crossings of the `docs/budgets.md`
R-0.4 budget registry thresholds through `captureServerEvent()` (`src/lib/posthog-server.ts`,
a general-purpose sibling of `captureServerException`). Both share the same two-tier severity
shape (structured log always; PostHog event only past the "slow" line; `incident: true` past
a second, higher line) and are never allowed to throw or alter the wrapped call's result:

- **`src/lib/prisma-query-timing.ts`** (`withQueryTiming`, wired into the `prisma` singleton in
  `src/lib/prisma.ts`) — times every Prisma query via a Client Extension. `> 100ms` (T-9
  interactive-path p95) emits `slow_query`; `> 1000ms` escalates to an incident.
- **`src/lib/convex-op-timing.ts`** (`withConvexOpTiming`, wired into the singleton in
  `src/lib/convex-client.ts`) — times every `query`/`mutation` the app server sends to Convex
  via `getFunctionName()` (`convex/server`) for the op name. `> 300ms` (T-P6 "API" p95 target)
  emits `convex_op_latency`; `> 1000ms` escalates to an incident. This measures the Convex leg
  only — a server action making several sequential Convex calls (or Convex + Prisma work) can
  still miss the end-to-end budget with every individual call under 300ms; there is no
  request-wide wrapper today (would need either an OTEL pipeline or per-action instrumentation
  across ~30 `src/server/*.ts` files — out of scope here, revisit if the per-call signal proves
  insufficient).

Both events feed p95 alerts in PostHog once real traffic is flowing (same pattern as the CWV
alerts in R-8.1.5 — created only after confirming live event volume, not speculatively before).

**2026-07-25 round-3 audit finding (#862, R-8.9.3):** the LCP p75 and `convex_op_latency` p95
alerts had been firing continuously since 2026-07-22. Triaged via direct PostHog SQL against
both events rather than guessing — confirmed real (not low-sample noise), found two concrete,
fixed contributors (an uncached public iCal feed re-running its full Convex read chain on every
external poll; `RequirePermission` flashing a false "Access Denied" while its permissions query
loaded, on every one of its 56 gated routes), and a residual client-rendering-architecture /
infra-baseline-latency gap too large for one cycle, registered as a dated exception. Full
breakdown: `docs/convex-observability-runbook.md`'s "Current firing state" table and
`docs/exceptions.md`'s R-8.9.3 row.
`convex-op-timing.ts` additionally tags both the log line and the PostHog event with the ambient
`x-request-id` (above) when one is present — a de facto trace id correlating the Convex leg back
to the originating Next.js request (POLICY.md R-8.9.6). A true W3C `traceparent` propagated into
the Convex function body itself would need threading a trace id through every query/mutation's
args across all ~43 `*Writes.ts` domain modules — out of scope here.

**2026-07-26 follow-up (#802/#803/#804):** all three latency alerts were still breaching after
the round-3 fixes. Two shared-root-cause remediations landed: (1) the JWKS endpoint Convex
verifies every function-call token against (`/api/auth/jwks`) was an uncached per-request DB
read measuring 0.9–5.6s TTFB from us-east — now memoized in-process + served with
`Cache-Control` (`src/lib/jwks-route-cache.ts`, see FEATUREDOCS/54); (2) the public login
page's `getOrgLoginInfo` — whose `SsoProvider.findMany` was the sole T-9 `slow_query` p95
incident driver — is now behind a 60s in-process cache (`src/lib/org-login-info-cache.ts`,
see FEATUREDOCS/33). LCP (T-7, #802) is expected to recover downstream of the Convex-leg
fix per #802's own triage; re-check all three alerts after a few days of traffic.

**2026-12-11 follow-up (PostHog alert sweep, 5 Nov – 10 Dec):** `slow_query` p95 was still
breaching (1.0–1.34 s on 10 alert days) and #804's login cache had not moved it, because the
754 `SsoProvider.findMany` runs (p95 1.18 s, ~half of all slow-query time) came from a
different caller: better-auth 1.7 evaluates a function-valued
`account.accountLinking.trustedProviders` on EVERY `/api/auth/*` HTTP request, and ours was an
unfiltered `findMany`. They arrived in bursts of 3–4 parallel calls per page load
(get-session + token + …), contending for pooled connections. Fixes: (1) that list is served
from a 60s deduped in-process cache, invalidated by every `/api/auth/sso/*` POST and
`deleteSSOProvider` (`src/lib/sso-trusted-providers.ts` on the shared
`src/lib/ttl-value-cache.ts`); (2) the JWT plugin's keyring (`Jwks.findMany` on every token
signature, p95 610 ms) is served from memory (`src/lib/jwt-keyring-cache.ts`, both signer
instances); (3) API-key auth reads the key and the org kill switch in ONE Convex round trip
(`apiKeys.authLookupByTokenHash`, was two serial ones), stamps `lastUsedAt` at most once a
minute, and reuses a positive org/user existence answer for 30s
(`src/lib/api-key-actor-cache.ts`), removing most of the 726 `Organization.findUnique` /
866 `User.findUnique` runs; since 23 Dec 2026 the Convex key lookup itself is also reused
for 30s per token (`src/lib/api-key-lookup-cache.ts`, cleared by revoke / rotate / kill
switch), after an always-on agent client drove `apiKeys:authLookupByTokenHash` to 400–950
`convex_op_latency` events a day (p50 ~550 ms, about a third within 30s of the previous one); (4) the `/projects/:id` crash (`TypeError` reading `toLowerCase`
of a keyless autofill `keydown`) is fixed in every global shortcut listener via
`src/lib/keyboard-event-key.ts`, and the page opens the header's discussion-count
subscription alongside the project read so that row no longer pops in late (CLS). The
apparent ~300 ms floor on server-side Convex calls (`convex_op_latency` p5 306 ms) is not a
floor: that event is only emitted past 300 ms. App and Convex were both in Sydney until the app's
server move on 20 Dec 2026, which brought the slow calls back (`src/lib/convex-fetch.ts` and the
2027-01-02 update in `docs/convex-observability-runbook.md`) (`fastidious-rat-58`, since ~2026-10-01, when slow calls fell from ~1,500 to ~30 a day); what is left
is a tail led by `projects:getById`, which was the crew iCal feed reading each project with its own
parallel call (now one `projects.listByIds`, `getProjectsByIds`). Separately, the Postgres pool was dropping connections after
10 s idle (fixed: `buildPgPoolConfig`) — see `docs/convex-observability-runbook.md`.

**2026-12-14 follow-up (after #1507 / #1510):** `SsoProvider.findMany` was still ~1 s p95 at the
same rate (24 slow calls Mon 14 Dec vs 26 on 7 Dec), in bursts of 4–6 inside ONE second, in hours
with no page views, next to `Jwks` / `User` / `Organization` finds. Two causes, neither fixable by
a query plan (the table is a handful of rows; `providerId` is unique): (a) the 60 s cache was
per MODULE COPY — Next evaluates the same server module in several bundle layers and we run two
Better Auth instances, so a cold process ran one load per copy, in parallel, which the in-flight
dedupe could not join; (b) Better Auth also evaluates `trustedProviders` when each instance
INITIALISES (no request), which is what API-key / agent traffic on a cold process triggered.
Fixes: (1) `createTtlValueCache({ shareKey })` keeps the state on `globalThis` (one cache and one
in-flight load per process, like the Prisma client), used by both the SSO and the JWKS caches;
(2) `getTrustedSsoProviderIds(request)` loads the list only on the paths that read it (OAuth /
SSO / SAML callbacks, social sign-in, `link-social`, one-tap, the OAuth proxy, `/sso/register`),
and returns `[]` with no DB read for everything else and for the init-time call
(`needsTrustedProviders`; `sso-trusted-providers.drift.test.ts` fails if a Better Auth upgrade
adds a consumer); (3) every load of either cache emits an `auth_cache` PostHog event
(`src/lib/auth-cache-telemetry.ts`): `cache`, `instance_id` (random per process), `uptime_s`,
`first_load`, `duration_ms`, and the `hits` / `joined` / `misses` / `errors` / `skipped` counts
since the previous event (skips also flush at most every 10 min), so a per-instance hit ratio is
one breakdown away. It also carries `db_provider` / `db_region` / `db_sydney`, parsed from the
`DATABASE_URL` host only (`src/lib/db-region.ts`), which answers "is Postgres in SYD1?" from
production (#1507 left it unchecked; the repo and CI cannot see the Coolify env). If it reports
Neon, note that a Neon compute that scales to zero after idle pays a cold start of roughly
0.5–1 s on the first query, which matches bursts that only appear in quiet hours: turn
autosuspend off for the production branch. `apiKeys.authLookupByTokenHash` is already index-only
(`by_tokenHash` → `by_previousTokenHash` → `orgSettings.by_organizationId`, all `.unique()` point
reads, now pinned by `convex/apiKeysAuthLookup.test.ts`); its 9 slow calls (≥300 ms, one 1.4 s)
are round-trip / cold-path cost, not a scan.

## Vendor cost budget tracking (T-P4, R-9.12/#764, #831)

The `docs/budgets.md` R-0.4 registry registers a $15/mo ceiling each for Resend and Google
Maps (plus a Convex plan cap), but until #764 nothing measured usage against them — a Major
compliance gap (zero enforcement/alerting). `src/lib/vendor-cost-tracking.ts` adds the
`vendor_usage` PostHog event (`AnalyticsEvent.VendorUsage`, `{ vendor, operation, units }`) as
the per-unit signal for the top spend drivers:

- **Resend, direct send path** — `reportVendorUsage("resend", "send")` fires from
  `src/lib/email.ts`'s `sendEmail()` after every real (non-dev-mock) send.
- **Resend, Convex-scheduled send path** — `convex/emailActions.ts`'s `deliver` (the Node-runtime
  action `emails.enqueue` schedules) fires `reportConvexVendorUsage("resend", "send")` after
  every real (non-mock) confirmed send. This is a **separate** helper
  (`convex/lib/vendorUsage.ts`), not `src/lib/vendor-cost-tracking.ts` re-exported — Convex
  actions run in Convex Cloud's own deployment, a different runtime from `src/`, so they can't
  import `posthog-server.ts` (Next-only `posthog-node` singleton). It's a raw `fetch` POST to
  PostHog's `/capture/` HTTP API instead, mirroring `errorReporting.ts`'s pattern, emitting the
  same `vendor_usage` event name so both paths land in one insight. Until #831 this path was
  invisible to the tracked metric — a real send routed through the Convex-scheduled path (crew
  offers, timesheets, etc.) spent budget with zero visibility.
- **Google Maps** — `capture(AnalyticsEvent.VendorUsage, { vendor: "maps", operation: ... })`
  fires client-side from `src/components/ui/address-input.tsx` for the two billable Places API
  (New) operations it makes: `"autocomplete"` (`fetchAutocompleteSuggestions`) and
  `"place_details"` (`place.fetchFields`).

**What this does NOT do (and why):** compute a live $ total, auto-alert at 80%, or stand up
the "reviewed monthly with a named owner" insight yet. All three need a way to read usage back
over a monthly window — a persistent counter (out of scope: no Convex deploy credentials
available when #764 landed, and a new Postgres table would be scope creep beyond the
Better-Auth/audit models Postgres is limited to post-migration) or a PostHog **query-capable**
personal API key (the app only holds the public write-only ingestion key) — plus, for alerting
specifically, a freed slot under the PostHog plan's already fully-allocated 5-alert cap (see
`docs/convex-observability-runbook.md`). `vendor-cost-tracking.ts`'s doc comment carries the
target reference lines for whichever lands first — Resend 2,400 sends/mo (80% of a 3,000/mo
free-tier estimate), Maps $12/mo (80% of the $15 budget, priced off Places API Essentials list
pricing) — so the next engineer has concrete numbers instead of a blank slate.

Both the 80%-alert and the monthly-review insight/cadence are covered by the dated §15
exception in `docs/exceptions.md` (R-9.12, expires 2026-10-23) rather than being silently
unimplemented — as of this writing the `vendor_usage` event hasn't yet accumulated meaningful
volume in PostHog, so creating the "Vendor usage (T-P4)" insight now would ship an empty chart
nobody reviews. Once deployed and emitting live volume from both Resend paths, create the
insight (same precedent as the CWV/crash-free insights above — created only after confirming
live event volume, not speculatively before) for the named owner (Jayden Nawotka, matching
R-9.12) to review monthly, and extend/replace the exception accordingly.

## Convex job/cron error forwarding

Convex function/cron errors used to land only in the Convex dashboard — never forwarded
anywhere (POLICY.md R-8.9.1). `convex/lib/errorReporting.ts`'s `reportConvexJobError()` is a raw
`fetch` POST to PostHog's `/capture/` HTTP API (not the `posthog-node` SDK — Convex actions run
in Convex Cloud's own deployment, a separate runtime from `src/`, so they can't import
`posthog-server.ts`). Wired into `convex/scheduledJobs.ts`'s `invokeCronRoute` — the single
funnel both durable cron executors (`runNotificationEmails`, `runTestTagReminders`) go through —
so a failure is reported to PostHog as a `$exception` event before the original error is
re-thrown (Convex's own cron-run log still records it too; reporting is best-effort and never
masks the real failure). Requires `POSTHOG_KEY` set on the **Convex** deployment (`pnpm exec
convex env set POSTHOG_KEY <phc_...>` — separate from the Next.js `.env`); inert until set.
`invokeCronRoute`'s `fetch` also carries an explicit 10s `AbortController` timeout (R-9.6/#763)
— previously an unbounded call, so a hung executor route could pin a Convex action's execution
budget indefinitely instead of failing fast into the reporting path above. `reportConvexJobError`
itself gained the same 10s timeout on its own outbound POST to PostHog (R-9.6/#830) — until then
it was the one remaining unbounded call in the cron-failure path, sitting right in the reporting
leg `invokeCronRoute`'s own timeout was added to protect.

Both Resend send paths' outbound calls also carry an explicit 10s timeout (R-9.6/#830): the SDK
exposes no `AbortSignal`/timeout option of its own, so `src/lib/email.ts` and
`convex/emailActions.ts` each wrap `resend.emails.send(...)` in a `withTimeout()` helper
(`src/lib/fetch-with-timeout.ts` / `convex/lib/promiseTimeout.ts` — duplicated, not imported,
same reason as `errorReporting.ts` above) that races the SDK call against a timer. This can't
cancel the underlying in-flight request the way an `AbortController` can, but it bounds how long
the caller waits instead of relying on the SDK's library-default (potentially infinite) behavior.
In `email.ts`'s `sendViaResend` (#828 added `retryWithBackoff` there), the timeout wraps each
individual attempt, not the whole retry loop — a timed-out attempt is just a normal retryable
failure, so a hung single attempt can't eat the entire retry budget.

**Scope note:** this covers the two cron executors, not the other 43 `*Writes.ts` domain
mutation modules. See `docs/convex-observability-runbook.md` for the optional blanket
function-level log-stream (needs interactive Convex dashboard access).

## Crash-free sessions (T-13)

A "Crash-free sessions (T-13)" PostHog insight (id `10376263`) computes
`(1 - unique_session($exception) / unique_session($pageview)) * 100` — the `docs/budgets.md` R-0.4
budget registry's ≥99.5% floor, with a paired alert (fires below 99.5%). Created 2026-07-23
after retiring the never-fired T-P7 `queue_lag` alert to free a slot under the project's
5-alert PostHog plan cap — see `docs/convex-observability-runbook.md` for the full slot
allocation and how to restore the queue_lag alert.

## Env vars

See `CLAUDE.md` → Environment Variables → Analytics + error tracking.

## Migration history

- v1: PostHog SDK wired alongside Sentry (analytics + Web Vitals only).
- v2: PostHog Error Tracking added, capturing alongside Sentry (additive, safe rollback).
- v3: Sentry fully removed — `@sentry/nextjs`, `sentry.*.config.ts`,
  `instrumentation-client.ts` (Sentry-only, no PostHog equivalent needed), and all
  `SENTRY_*`/`NEXT_PUBLIC_SENTRY_*` env vars deleted. Sourcemap upload wired into the deploy
  build to close out #650.
- v4 (this doc, #776): `x-request-id` correlation fixed to cover every middleware branch and
  auto-thread into `logger.*`/`onRequestError`; `posthog.identify()` wired to the org-membership
  cuid with sign-out reset; Convex cron/job failures forwarded to PostHog (`POSTHOG_KEY` set on
  the Convex deployment 2026-07-23); Convex-op telemetry correlated with the originating request
  id; crash-free-sessions (T-13) insight + alert created, after retiring the never-fired T-P7
  `queue_lag` alert to free a slot under the PostHog plan's 5-alert cap.
- v5 (#764): `vendor_usage` PostHog event added for Resend sends + Maps Autocomplete/Place
  Details requests — the first real signal against the T-P4 cost budget (previously
  registered with zero enforcement). Live $ computation and 80%-threshold alerting are
  deferred pending a persistent monthly counter or a query-capable PostHog key; see "Vendor
  cost budget tracking" above for the concrete target numbers already worked out.
- v6 (#829): `posthog-fake.ts` added — the PostHog server adapter had no fake/local
  implementation for tests, unlike `email-fake.ts`/`maps-fake.ts` (R-8.10.4 is a per-adapter
  clause).
- v7 (#830, #831): `errorReporting.ts`'s outbound PostHog POST gained the same 10s
  `AbortController` timeout `invokeCronRoute`'s fetch already had (R-9.6); both Resend SDK send
  paths (`src/lib/email.ts`, `convex/emailActions.ts`) wrapped in an explicit `withTimeout()`
  since the SDK exposes no timeout of its own — in `email.ts` this wraps each individual
  `retryWithBackoff` attempt (#828 added retry there), not the whole retry loop, so a timed-out
  attempt is just a normal retryable failure. `convex/emailActions.ts`'s `deliver` — the
  second, Convex-scheduled Resend send path — now reports T-P4 vendor usage too (previously
  invisible to the tracked metric), via a new Convex-native `reportConvexVendorUsage` helper
  (`convex/lib/vendorUsage.ts`, mirroring `errorReporting.ts`'s raw-fetch pattern since `convex/`
  can't import the Next-only PostHog client). The R-9.12 §15 exception (`docs/exceptions.md`)
  was extended to explicitly cover the "reviewed monthly with a named owner" clause alongside
  80%-alerting — both share the same "needs live event volume + a query-capable key or counter"
  blocker, and the `vendor_usage` event has no meaningful volume yet as of this landing.
