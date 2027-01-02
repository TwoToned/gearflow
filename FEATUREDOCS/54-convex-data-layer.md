# Convex Data Layer

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-23 (review quarterly — POLICY.md R-5.5)_

The living reference for the Convex data layer. Read this (plus CLAUDE.md's Convex
rules) before touching anything under `convex/` or the read/write plumbing in `src/`.

## Overview

All domain/business data lives in **Convex** (Convex Cloud, deployment
`fastidious-rat-58`, region `ap-southeast-2` (Sydney); migrated from the US-east
`useful-cuttlefish-334` on ~2026-10-01). Convex is the sole copy of that data and of the uploaded
file bytes — there is no Prisma domain mirror behind it.

Postgres (via Prisma) holds **only**:

- **Better Auth**: `user`, `session`, `account`, `verification`, `organization`,
  `member`, `invitation`, `twoFactor`, `backupCode`, `passkey`, `jwks`,
  `ssoProvider`, `pendingSSOApproval`.
- The **dormant custom-API pair**: `apiKey`, `apiIdempotency` (agent/MCP API, not yet
  live).
- A **frozen** `activity_log` (audit history; no longer written by the domain layer).

The Prisma domain tables were dropped at cutover (the decommission). Adding a new
domain entity means adding a Convex table + `*Writes.ts` mutations, not a Prisma model.

## Reads

- **Browser components** subscribe to native reactive queries: `useQuery(api.*)` /
  the `useAuthedQuery` wrapper (`src/hooks/use-authed-query.ts`), authenticated with
  the end-user's Better Auth token and scoped to the caller's org. Reads are
  live-updating — no manual invalidation, no SSE, no React Query for domain data.
- **Page switches reuse the last result (2026-12).** Leaving a page and coming back
  renders what it showed at once, and the live data swaps in behind it:
  - Reactive reads go through `useQuery` from `convex-helpers/react/cache/hooks`
    (`useAuthedQuery` does this). `ConvexQueryCacheProvider` (`convex-provider.tsx`)
    keeps an unmounted subscription alive for 5 minutes (250 idle entries max), so
    a revisit with the same args hits a live subscription. Don't import `useQuery`
    from `convex/react` for a page read; per-keystroke search is the exception.
  - The args must match on the revisit. `useStableNow()` shares one clock snapshot
    across mounts for up to `STABLE_NOW_REUSE_MS` (5 min, the same window); a
    per-mount `Date.now()` gave every `now`-keyed query (Jobs list, segment counts,
    dashboard lists) a new key, so they reloaded on every visit.
  - Server-action reads (`useServerQuery`) keep their last result per key in
    `src/lib/server-query-cache.ts` and show it while the read re-runs. Entries are
    scoped to the signed-in user and active org (`ServerQueryCacheScope`, mounted in
    `convex-provider.tsx`): a sign-out or org switch empties the cache, and a read
    that started under an older scope is never stored. Memory only, 300 entries.
  - A list's saved DEFAULT view is part of the args too. `SavedViewsMenu` records the
    default's query in `src/lib/list-default-view.ts` (keyed by the list spec, scoped like
    the server-query cache), and `useListUrlState` starts in it on the first render when
    the URL has no list params, then `router.replace`s the URL once. Before this the list
    showed its plain state and switched to the default after the views loaded, so rows,
    filters and statuses jumped on every open. "Clear view" never brings it back.
- **Reopening the app shows the last data (2026-12).** `src/lib/device-read-cache.ts`
  saves the last result of each read on the device (IndexedDB), under the three caches
  above, so a cold PWA launch shows what each page showed last time while the live
  data loads:
  - `useAuthedQuery` saves each live result (key: function name + args, without a
    `now` arg) and returns the saved one until the live one arrives, also while the
    token is still attaching. `useServerQuery` and `list-default-view` do the same
    for server-action reads and default views, so lists open straight into their
    default on the first launch too (applied when the copy loads, before the rows).
  - Scope: the same `user:org` string. The (app) layout passes it from its server
    render (`ReadCacheScopePrimer`, `primeServerQueryScope`) so the copy can be used
    before the browser's session request returns; `ServerQueryCacheScope` only sets
    the scope once the session and org have settled. A stored copy is served only to
    the scope that wrote it; any other scope, a signed-out session or `signOut()`
    wipes it first.
  - Bounds: 300 entries, 256 KB each, 6 MB in all, a week old at most. `null` results
    are not saved. Reads use `useSyncExternalStore` with an empty server snapshot, so
    hydration never sees the copy. Writes are batched and flushed when the app goes to
    the background. No IndexedDB (private mode, tests) means memory only.
  - Caveat: until the live result lands, a page can show data up to a week old. Live
    data replaces it within the first round trip, and writes still go to the server.
- **Non-browser server contexts** (PDF generation, public API routes, email senders)
  can't hold a user session, so they read Convex through the `src/lib/*-read.ts`
  service helpers using a **service token** (e.g. `project-line-item-read.ts`,
  `test-tag-read.ts`, `warehouse-display-token-read.ts`,
  `maintenance-record-asset-read.ts`). These bypass read-side org scoping by design
  (see the write-side FK note below).
- **The service token itself** (`src/lib/convex-auth.ts`'s `getConvexServiceToken`) is
  minted by `src/lib/convex-service-signer.ts` — a SEPARATE, minimal Better Auth
  instance carrying only the `jwt` plugin, not the full `auth` instance
  (`src/lib/auth.ts`). It signs against the same shared Postgres `jwks` table and the
  same `BETTER_AUTH_SECRET`, so Convex's customJwt provider validates tokens from
  either instance interchangeably; it is never mounted as an HTTP route. This split
  exists because `auth.ts`'s hooks mirror data into Convex (which needs the service
  token, which would need `auth.ts`) — importing the full instance from the signer
  would be circular (POLICY.md R-3.5).
- **The JWKS endpoint Convex verifies those tokens against is cached (#803).**
  Convex's customJwt provider fetches `CONVEX_AUTH_JWKS_URL`
  (`/api/auth/jwks`, served by Better Auth) to verify the ES256 token attached
  to every function call. Better Auth's own handler reads the `jwks` table on
  every request and sets no cache headers, so each fetch was a full dynamic
  origin round trip (measured 0.9–5.6s TTFB from us-east, where Convex Cloud
  runs) — a fixed per-call overhead shared by every Convex op, the uniform-slowdown
  signature behind the T-P6 `convex_op_latency` incident. `src/lib/jwks-route-cache.ts`
  now memoizes the JWKS response in-process (5 min TTL, stale-on-error — the key
  set only ever changes at bootstrap; no rotation is configured) and serves it
  with `Cache-Control: public, max-age=300, s-maxage=300, stale-while-revalidate=86400`
  from the `[...all]` auth route. All other auth routes pass through untouched.
- **Convex's own copy of that key set is refreshed in the background (2027-01).**
  Convex downloads `/api/auth/jwks` again once the 5 minutes are up, and the next
  call waits for it. `src/lib/convex-auth-warm.ts` (started by `getConvexClient()`)
  runs `systemFlags.getFlags` every 30 s so that call is usually not a real request.
  Token and API key checks are unchanged. About 86,000 small Convex calls a month.
- **The signing keyring is cached too (2026-12).** The jwt plugin read the whole
  `jwks` table on every signature (every `/api/auth/token`, service and agent
  token). Both signer instances (`auth.ts`, `convex-service-signer.ts`) pass
  `adapter: cachedJwtKeyring` (`src/lib/jwt-keyring-cache.ts`): one shared 5-min
  in-memory keyring over the same `jwks` table, whose `createJwk` writes through
  Prisma and invalidates, so the public JWKS Convex verifies against is unchanged.
- **Cross-domain joins that need two `*-read.ts` modules both ways** (e.g. a model
  needs its category, AND a category's counts need the org's models) live in a
  dedicated `*-join.ts` module (`model-category-join.ts`), not in either domain's
  own read file — putting the join in either one creates a circular import between
  the two domain modules (POLICY.md R-3.5).
- **Unbounded-read ratchet (R-9.8, `scripts/collect-ratchet.mjs`)**: prefer an
  indexed/status-narrowed read or `.paginate()`/`.take()` over `ctx.db.query(...).collect()`
  on a table that grows with usage. The CI-blocking ratchet recursively scans every
  non-test `convex/**/*.ts` file (including `convex/lib/`, not just the top-level
  directory) and tracks three numbers: the full non-test `.collect()` count
  (`.collect-ratchet-full-baseline`); within that, org-wide-index-only or no-index
  unjustified collects (`.collect-ratchet-baseline`, target 0); and, independent of
  hazard shape, `r9.8-ok` markers that aren't backed by a real `docs/exceptions.md`
  row (`.collect-ratchet-unregistered-baseline`, target 0 — #901). A `.collect()`
  that genuinely needs the whole set (an aggregation, a reconciliation job, or a
  small platform/roster-scale table) is marked `// r9.8-ok: <reason>` on the query
  line — but per R-15.1 a bare comment alone is not a valid exception once it's
  load-bearing; register it in `docs/exceptions.md` too and have the comment point
  there (see the `R-8.3.3` rows for the pattern). A marker only counts as
  "registered" for metric 3 if the comment names `docs/exceptions.md` **and** that
  file actually mentions the source filename — round-4 audit (#901) found 211 of 225
  markers were bare inline reasons with no exceptions.md row at all, which the old
  hazard-shape-only "0 unjustified" metric couldn't see. Raising
  `.collect-ratchet-full-baseline` via `--write` now requires `--reason "..."` and is
  logged to `docs/collect-ratchet-log.md` — a baseline bump with no recorded reason
  was round 4's own finding (665→671 framed as remediation).

## Writes

Every domain write is **browser-direct**: forms call
`useMutation(api.<domain>Writes.<fn>)` with the end-user token. There is **no
server-action hop** for domain writes. The `convex/*Writes.ts` mutations are the
security boundary — treat them as untrusted-input handlers.

### The write security bar

Every public browser-direct mutation MUST enforce, in order:

1. **`assertWritesEnabled`** — global kill-switch.
2. **`enforceBrowserWriteLimit`** — per-caller rate limit.
3. **`requireOrgPermission(orgId, resource, action)`** — RBAC, enforced inside Convex.
4. **`resolveActor`** — pins the audit actor to the verified token subject, so the
   acting user is **unspoofable** (the client can't claim to be someone else).

Plus, on every mutation:

- **Per-row org re-check on GLOBAL-index fetches.** `by_cuid`, `by_modelId`, and
  friends are *global* indexes; a fetched doc's `organizationId` must be re-checked
  against the caller's org or you have a cross-tenant read/write.
- **Kit-by-cuid goes through `getKitByCuid` (`convex/lib/kits.ts`), never an inlined
  `ctx.db.query("kits").withIndex("by_cuid", ...)`.** One accessor for a global index
  means one place to get the org re-check right, instead of ~30 independent chances
  to forget it (R-8.3.4). Callers still MUST check the returned doc's
  `organizationId` — the helper doesn't scope by org.
- **Client-supplied FKs are org-validated** via `convex/lib/orgRef.ts`
  (`assertRefInOrg` / `assertMemberInOrg`). Because the service-token server reads
  bypass read-side org scoping, **write-side FK validation is the only reliable
  cross-tenant guard** — never skip it for a client-provided id.
- **Money is recomputed in-mutation from server truth** (`lineTotal`, `discount`,
  totals) via `convex/lib/moneyGuards.ts`. Never trust monetary values sent by the
  client.
- **Business constraints (string length caps, numeric min/max, array length caps)
  are mirrored server-side**, not just checked by the client Zod schema
  (POLICY.md R-8.6.1/R-8.6.2 — a caller with a valid session can call a public
  mutation directly and skip the browser's `.parse()` entirely). Each
  `convex/*Writes.ts` file exposing constrained fields to the browser declares a
  local `assert<Entity>Fields(...)` mirroring the paired `src/lib/validations/*.ts`
  schema's bounds, built from the shared primitives in `convex/lib/fieldGuards.ts`
  (`assertStrLen`/`assertNumRange`/`assertArrayMax` — generalises the
  `moneyGuards.ts` pattern above to non-money fields). Called at the top of every
  create/update/createMany/bulk handler that writes those fields, before the DB
  write. `convex/validationDrift.test.ts` separately guards that the Zod schema and
  the Convex arg validator's *field set* stay in sync — the `assert*Fields` guards
  are the matching *value*-level guarantee.

### Errors the user sees
A failed write must always say why — never the raw `[CONVEX M(fn)] [Request ID: …] Server Error\nUncaught ConvexError: …` wrapper. `useServerMutation` normalises every thrown error through `convexErrorMessage` (`src/lib/errors/convex-error-message.ts`) before `onError`/`error`, so `toast.error(e.message)` is always safe (original kept as `cause`). A `ConvexError` shows its `data.message` / string payload; a masked server failure (plain `Error` thrown in a Convex function, which production reduces to `Server Error`) shows "Something went wrong on our side (ref <request id>)". Code that calls a Convex mutation outside `useServerMutation` must use `convexErrorMessage(e, fallback)` itself. In `convex/*.ts` always throw `ConvexError` with a human message so the first case, not the generic one, is what users get.

**Unexpected throws are never masked any more.** Every public `query` / `mutation` / `action` is built with `convex/lib/functions.ts`, not `_generated/server` (a lint error and `convex/convexErrorCapture.test.ts` both enforce it; internal builders stay raw, since a public function that calls one is itself wrapped). A handler that throws anything but a `ConvexError` (a bug, a `.unique()` that found two rows, a system error) rethrows it as `ConvexError({ code: "INTERNAL_ERROR", message, ref, detail })` (`convex/lib/internalError.ts`): `message` is the friendly line with a short `ref`, `detail` the real `Name: message` (first 500 characters), and the original error and stack go to the Convex log as `[internal error ref <ref>]`. Both Convex clients (the browser's in `convex-provider.tsx`, the Next server's in `convex-op-timing.ts`) report it through `src/lib/convex-server-error.ts` as a `convex_server_error` PostHog event (`reason: "internal"`, function, kind, ref, request id, detail, path), and a failure Convex still masks (argument validation, before the handler runs) as `reason: "masked"` with its request id. The error is always rethrown unchanged; the user sees only `message` (`INTERNAL_ERROR` is in the native-write map, `src/lib/native-writes.ts`). Look up a report by `ref` in PostHog, then the Convex log line with the same ref.

## What stays a server action (permanent)

A set of surfaces is server-only **by nature** — they need secrets, crypto, Node
APIs, or external I/O the browser must never touch. These are NOT migration
leftovers; they will not become browser-direct:

- **Better-Auth / crypto:** `sso`, `org-members`, `site-admin`, `settings`,
  `user-profile`, `invitations`, `api-keys`.
- **HMAC / crypto tokens / external API:** `webhooks`, `woocommerce`,
  `test-tag-auditor`, `warehouse-display`.
- **Email / iCal:** `notification-email-sender`, `crew-calendar`, `org-calendar`,
  `crew-communication`.
- **CSV / Node:** `csv`, `crew-time`, `test-tag-reports`.
- **Two carve-outs** inside otherwise browser-direct files: `sub-hires` (ref-counted
  media/file delete via `media-write.ts`) and `project-services` (crew-message +
  CSV export).

## Operational

- **Prod is Convex Cloud** (`fastidious-rat-58`, `https://fastidious-rat-58.ap-southeast-2.convex.cloud`, Sydney), deployed via
  `pnpm exec convex deploy` in the CI pipeline (see CLAUDE.md → Deploy pipeline).
- Convex is the **sole copy** of domain data + file bytes, so the operational
  runbooks are load-bearing:
  - [`docs/convex-backup-restore-runbook.md`](../docs/convex-backup-restore-runbook.md)
    — scheduled backups + rehearsed restore.
  - [`docs/convex-observability-runbook.md`](../docs/convex-observability-runbook.md)
    — monitoring + the write kill-switch.
- Postgres (Better Auth + activity log, above) has its own separate backup/restore
  runbook — [`docs/postgres-backup-restore-runbook.md`](../docs/postgres-backup-restore-runbook.md).
  The Convex runbook explicitly marks Postgres out of scope; don't assume Convex's
  backup posture covers it.

## Gotchas

These are covered in full in CLAUDE.md's "Convex" rules — cross-referenced here, not
duplicated:

- **Throw `ConvexError`, never plain `Error`** in `convex/*.ts` (plain errors get
  masked to `InternalServerError` in prod, breaking the mirror tolerance pattern).
- **Use `createIfMissing`, never `create`** for first-writes that mirror a row into
  Convex (avoids duplicate-id crashes on the non-unique `by_cuid` index).
- **Never regenerate `convex/schema.ts` over itself** — the generator is scaffolding
  and drops hand-added search/composite indexes and Convex-only tables.
- **Expand-contract any change to a live-called mutation** — the deployed app calls
  prod Convex directly, so a breaking signature change breaks prod until redeploy.
- `by_cuid` / `by_modelId` are **global** indexes; `requireOrgPermission` authorises
  the *caller's* org, not the *row's* — re-check `organizationId` on every such fetch.
- **Derive `Mapped*`/Prisma-row-shaped types from `Doc<"table">`, never hand-duplicate
  them field-by-field** (POLICY.md R-8.2.4): `Omit<Doc<"table">, "_id" | "_creationTime"
  | "<transformed fields>"> & { "<transformed fields with their coerced/converted
  types>" }`. A hand-copied interface silently drifts the moment the Convex schema
  gains/renames a field — the compiler has no way to catch it. See
  `src/lib/categories-read.ts` (`MappedCategory`), `src/lib/crew-scheduling-read.ts`,
  `src/lib/locations-read.ts`, `src/lib/project-line-item-read.ts`,
  `src/lib/suppliers-read.ts`, `src/lib/assets-read.ts`, and
  `src/lib/custom-fields-read.ts` for the pattern.
