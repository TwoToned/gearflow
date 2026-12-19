# Authentication, Multi-Tenancy & Permissions

> _Owner: Jayden Nawotka · Last reviewed: 2026-08-01 (review quarterly — POLICY.md R-5.5)_

## Multi-Tenant Architecture (#1064, Phase A)

The app is multi-tenant: any number of `Organization` rows can exist, and a user's
memberships determine which org(s) they belong to. Single-org mode (exactly one
`Organization` row, every user auto-joined) was removed in Phase A (#1071, A1) —
`src/lib/single-org.ts` and its `getTheOrg()` cached singleton no longer exist.

**Self-serve org creation gate is live** (Phase B, B3/#1095, D6):
`allowUserToCreateOrganization` in `src/lib/auth.ts` allows the one-time
bootstrap (no org exists anywhere yet, `src/app/(auth)/setup/page.tsx`)
unconditionally, then falls through to the site-admin `SiteSettings.allowOrgCreation`
toggle (`/admin/settings`, `updateSiteSettings`). If `orgCreationCodeEnabled` is
also on, `organizationHooks.beforeCreateOrganization` additionally requires a
matching signup code, submitted as `organization.create({ metadata: {
orgCreationCode } })` — that hook only receives `{ organization, user }` (no
request/session), so the code has to travel in the create call itself, not a
separate pre-check. The code is stripped out of `metadata` before the org row
is persisted either way (`stripOrgCreationCode`) — it's a one-time proof of
authorization, not org data. The signup code itself is a SECRET, deliberately
kept out of `SiteSettingsRow`/`mapDoc()` (`src/lib/site-settings-read.ts`) —
that function feeds `/api/registration-policy`-style public routes and
`usePlatformBranding()`; `src/lib/org-creation-gate.ts` (`getOrgCreationGateSettings`,
`verifyOrgCreationCode`) is the only place the raw code is read, and every
caller is either the `requireSiteAdmin()`-gated settings page
(`getOrgCreationCodeAdmin`/`regenerateOrgCreationCode`, `src/server/site-admin.ts`)
or the gate check itself. Verification is constant-time
(`crypto.timingSafeEqual`) and rate-limited per acting user
(`checkOrgCreationRateLimit`, `convex/siteSettings.ts`, 5/hour) — **not** per-IP,
since neither Better Auth hook exposes the request in this version (1.6.25); see
`org-creation-gate.ts`'s doc comment for the scope note. `getOrgCreationPolicy`
(any authenticated user) is the status check `/welcome` (the B1 fork screen,
#1092) uses to decide whether to show a "set up a new company" card at all,
and whether `/setup` (C1, #1098) — the "Set up a new company" destination —
should render a signup-code field. It never returns the code itself; hiding the card
or the field is cosmetic only, `beforeCreateOrganization` is the real gate
either way (R-9.3). Additional orgs can also still be created by a site admin
directly (`adminCreateOrganization`, `src/server/site-admin.ts`), which is not
code-gated (a site admin is already trusted).

### Org resolution: the session, re-validated (`src/lib/auth-server.ts`)
- `requireOrganization()` / `getActiveOrganizationId()` resolve the **active org from
  the session** (`session.session.activeOrganizationId`, set by the client-callable
  `organization.setActive()`), but **never trust it alone** (R-9.3) — every
  resolution re-validates it against a live `Member` row. A removed member, an
  archived membership, or a stale/forged session value falls through to the
  sole-membership fallback below rather than resolving to the claimed org.
- **Sole-membership fallback**, shared with the Convex JWT mint below: if
  `activeOrganizationId` is unset, or doesn't re-validate, and the caller has
  **exactly one** live membership, that org is used — nothing is guessed with 0
  or 2+ memberships (still `null`). This exists for the SSO-redirect race
  `OrgActivator` (`src/components/providers/org-activator.tsx`) heals
  client-side: an SSO login redirects straight to `/dashboard` via
  `callbackURL`, bypassing the login page's `handlePostLogin()` →
  `organization.setActive()` call, so `activeOrganizationId` can still be unset
  on the very first server-rendered request/server action after the redirect.
  Before this fallback existed, that request threw `"No active organization.
  Please select an organization."` (observed in production) instead of just
  resolving the obvious answer.
- Memoized per-request with React `cache()` so every caller in the same request
  shares one session fetch + one membership query (plus the fallback query only
  when needed).
- The Convex JWT's `orgId`/`role` claims (`src/lib/auth.ts`'s `definePayload`) are
  minted the same way — re-read from a live `Member` row at every mint, with the
  identical same-request fallback to the user's SOLE membership if
  `activeOrganizationId` is unset or stale. With 0 or 2+ memberships and no active
  org set, nothing is guessed — `orgId: null`.

### Membership creation — invite/provisioning only, never auto-join
Membership is only ever created by: invite-accept (`organization.acceptInvitation`),
SSO auto-provisioning (`handleSSOProvisioning`, AUTO_CREATE mode), org-create
(`creatorRole: "owner"`), or a site admin (`adminCreateOrganization`,
`adminAddMemberToOrg`). The `user.create` database hook's old single-org auto-join
(every new signup silently joined "the org") was deleted (#1071, A1) — a fresh
signup with no invite and no org to bootstrap lands with **zero** memberships and is
routed to `/welcome`, the create-vs-join fork (#1092, B1) — same target every other
0-org entry point uses (login, register, `/no-organization`, and the authenticated
app-shell gate in `src/app/(app)/layout.tsx`). An invite signup never sees the fork
at all: `register/page.tsx` routes straight to `/invite/[id]` when an `invite` query
param is present.

`/welcome`'s "Set up a new company" card is hidden outright when `getOrgCreationPolicy()`
returns `allowed: false` (site admin has org creation switched off, D7's soak
posture); its "Join my team" card (#1094, B2) offers two real paths — paste an invite
code/link (validated via `checkInviteCode()` before navigating to `/invite/[id]`; no
verification needed, possession of the invite is the proof), or, for a user with a
**verified** email, search for orgs whose `joinPolicy` (`src/lib/org-join-policy.ts`) is
`DOMAIN_REQUEST` and that already have a member sharing their email domain
(`getJoinableOrgs()`/`requestToJoinOrg()`, `src/server/org-join.ts`). A personal-email
domain (gmail.com and similar, `convex/lib/personalEmailDomains.ts`) never matches —
otherwise any Gmail user would match every org with a Gmail-using member. Requests land
in Settings → Team's "Pending Join Requests" section (`approveJoinRequest`/
`rejectJoinRequest`, same atomic PENDING→APPROVED/REJECTED claim as
`approveSSOUser`/`rejectSSOUser`), with an immediate email to the org's owners/admins
(`joinRequestReceivedEmail`) and a `pending_join_requests` bell notification
(FEATUREDOCS/17) visible to owner/admin viewers only.

### Which org(s) does this user belong to? (`src/server/public-org.ts`)
- `getMyOrganizations()` — the calling session's memberships (`{ id, name, slug,
  role }[]`), membership-derived, never a list of all orgs filtered client-side
  (R-9.3). The multi-tenant replacement for the single-org `getTheOrgId()` —
  login/register/invite/`/setup`/`OrgActivator`/the `(app)` layout gate all
  resolve through here: **0 → `/welcome`, 1 → activate it, 2+ → `/select-organization`
  (never guess which one).**
- `getSoloOrgBranding()` — best-effort org name for the pre-auth login page, returned
  only when exactly one org exists system-wide (an anonymous visitor's org isn't
  otherwise knowable pre-auth).
- `mirrorMyMembership(organizationId)` — mirrors the calling session's own
  membership into Convex; still required after `organization.create()` (see its
  docstring — without it the bootstrap owner has a Postgres membership and no
  Convex one, and every Convex-authorized action fails).

### The org switcher and picker (#1072, A2 — D14)
- `src/app/(auth)/select-organization/page.tsx` — the "never guess" picker: shown to
  a 2+-membership user post-login/post-SSO/via `OrgActivator`, lets them choose,
  then calls `organization.setActive()` and navigates to a tenant-neutral
  `callbackUrl` (never a stale id from the previous context).
- `OrgActivator` (`src/components/providers/org-activator.tsx`) heals a
  missing active org on the client (mainly the SSO-redirect gap): 1 membership →
  activate it; 2+ → route to the picker; 0 → nothing to activate (the `(app)`
  layout's own guard handles 0 memberships).
- **The switcher dropdown** (`UserNav`, `src/components/layout/user-nav.tsx`) adds an
  "Organisations" group to the existing sidebar-footer menu — one item per
  `getMyOrganizations()` membership (never a client-filtered list of all orgs), a
  check against the active org, role as secondary text. Shown only with ≥2
  memberships; the active org's name fills the trigger's second line regardless
  (replacing what used to be a duplicate of the email shown two rows below).
  Picking an org calls `organization.setActive()` then `router.push("/dashboard")` —
  same tenant-neutral-root rule as the picker.

#### The sharp edge: re-minting the Convex token on switch

`organization.setActive()` updates the Better Auth session, but the Convex JWT bakes
`orgId` in as a claim (`definePayload`, `src/lib/auth.ts`) — and Convex's
`ConvexProviderWithAuth` only refetches that token on its own schedule (mount +
pre-expiry), never merely because a render happened. Left alone, every live
subscription would keep serving the **previous** org's data until the token
happened to expire — a cross-tenant read produced by the switcher itself.

Fixed centrally in `src/components/providers/convex-provider.tsx`, not in the
switcher. Convex's own `ConvexAuthStateFirstEffect` calls
`client.setAuth(fetchAccessToken, ...)` inside a `useEffect` keyed on that
callback's identity (and on `isLoading`) — and `client.setAuth`
(`AuthenticationManager.setConfig`, verified against the installed `convex`
package source, not assumed from docs) unconditionally pauses the socket,
force-fetches a fresh token, and re-authenticates. `useBetterAuthForConvex` gives
`fetchAccessToken` a new identity exactly when the active org differs from the
`orgId` claim of the token Convex holds (read from each token the callback
returns): a real switch, or `OrgActivator` choosing an org after a token minted
without one. Every subscription then re-evaluates under the new claim. It does
NOT re-key when the org merely resolves to the token's own org on a cold load
(undefined → X): keying on the org id itself did that on every page load, a
second socket pause + token mint before the first query (LCP). At most one
re-auth per target org, so a token the server will not mint for that org can't
loop. No caller (switcher, picker, `OrgActivator`) has to orchestrate this itself
— there's exactly one place a Convex identity is minted, and the reactivity lives
there. Tests: `src/components/providers/__tests__/convex-auth-bridge.test.tsx`.

**The first token is minted by the server render.** The `(app)` layout already
has the session, so it calls `auth.api.getToken` beside `getMyOrganizations()`
and `ConvexTokenPrimer` stores the result in `src/lib/convex-token-prime.ts`. The
bridge reports auth settled from the first render and hands that token to Convex
on its FIRST fetch with no request, so the first query no longer waits on
`useSession()` and then `GET /api/auth/token`. The store is browser-only (a no-op
on the server, whose module state every request shares), first-fetch-only (a later
prime, e.g. `router.refresh()`, is ignored, so an old org's token can't be handed
out after a switch), and drops a token within a minute of `exp`. A session that
resolves to none still de-auths. Minting fails open: no token means the old
client fetch.

`useServerQuery` reads (server-action-backed, not Convex subscriptions) invalidate
correctly only when their `queryKey` includes `orgId` — `UserNav`'s own
`my-crew-id`/`my-organizations` keys follow this. **Known gap**: no exhaustive
sweep of every `useServerQuery` call site for a missing `orgId` key has been done
yet — deferred to A6 (`#1076`), the registry-driven cross-tenant audit, rather than
hand-checked here.

**Known gap, E2E coverage**: the design called for an explicit E2E (a user in two
orgs switches, asserts the second org's dashboard shows none of the first org's
entities), but writing one hits the same root cause already blocking
`harness-onboarding`/`harness-revenue-path`/`harness-sign-out` (`#1118`): the
shared-DB harness can't create a second org once one exists in a run, and this
scenario additionally needs invitation-acceptance across two accounts, which has
no test-harness affordance for reading a sent invite without email delivery.
Covered instead by a jsdom smoke test that actually opens the menu
(`src/components/layout/__tests__/user-nav.test.tsx`) — proves the group's
membership-count gating, the per-item render, and that a click fires
`setActive()` + `push("/dashboard")`, but not live cross-tenant data isolation.
Tracked under the same `#1118` as the other quarantined harness gaps.

### Org archiving (#1075, A5 — D12) — archived, never deleted, reversible
- `Organization.archivedAt DateTime?` (Postgres — `apiKillSwitchAt`'s sibling column).
  Deliberately **not** mirrored to Convex: unlike `apiKillSwitchAt` (moved to the
  Convex `orgSettings` row in the Phase 1 inversion), nothing Convex-side needs to
  check it directly — see the next bullet.
- **Enforced at the identity chokepoints, not per-query.** Three guards, all with an
  `organization: { archivedAt: null }` filter on their existing membership query (no
  extra round trip): `resolveActiveOrganizationId` (`src/lib/auth-server.ts`),
  `definePayload` (`src/lib/auth.ts`, the Convex JWT mint — this is the one every
  Convex read/write ultimately trusts, so an archived org's `orgId` is never minted
  into a claim at all), and `getApiKeyActorContext` (`src/lib/api-key.ts`, the agent/
  API-key path, mirroring the `ORG_KILL_SWITCH` check next to it with a new
  `ORG_ARCHIVED` `ApiKeyRejectionCode`). Better Auth's own `organization.setActive()`
  has no archival concept (only checks membership) and can't be hooked, so archiving
  can't be enforced there — it's enforced downstream instead, same as a removed
  member.
- **Non-chokepoint paths need their own explicit check** — anything resolving org
  identity from a bare id, a public token, or an unauthenticated fallback doesn't go
  through the chokepoints above: the WooCommerce webhook (`src/app/api/integrations/
  woocommerce/webhook/route.ts`), the iCal feed (`src/app/api/calendar/[token]/
  [feed]/route.ts`), and the outbound-email cron sweeps (`notification-email-
  sender.ts`, `test-tag-reminders.ts`'s digest send) all filter `archivedAt: null`
  explicitly. **Known gap:** background Xero push jobs weren't audited for the same
  gap — spot-check before relying on this list being exhaustive.
- `src/server/site-admin.ts`'s `adminArchiveOrganization`/`adminUnarchiveOrganization`
  replace the old `adminDeleteOrganization`, which was a bare `prisma.organization.
  delete()` — Postgres FKs cascade, but every model/asset/project/quote lives in
  Convex now (no cascade), so a hard delete orphaned the entire domain dataset while
  the orphaned docs kept their `organizationId` and stayed reachable by any
  global-index read that skipped its org check. Archive releases the org's `slug`
  (rewrites it to `<slug>-archived-<id>`, since `slug` is `@unique`) so a new org can
  claim it immediately; **unarchive does NOT auto-restore the original slug** (it
  could be taken by then) — an admin renames it back manually if wanted.
- `getMyOrganizations()` (`src/server/public-org.ts`) filters archived orgs out, so
  they never appear in the picker/switcher/`OrgActivator`.
  `hasOnlyArchivedMemberships()` distinguishes "every org I'm in got archived" from
  "never had one" for the `(app)` layout gate, which routes the former to
  `/organization-archived` (an explanatory screen) instead of `/welcome`.

### Tenancy hygiene (#1077, A7)

- **Cron fairness.** `convex/maintenanceScheduleGeneration.ts`'s daily PM-cycle
  generator bounds its platform-wide `serviceSchedules` scan with `collectCapped`
  (R-9.8) — but a single global cap alone isn't FAIR across tenants: one org
  supplying most of the rows within that budget could starve every other org's
  schedules out of every run, forever (same table prefix read every tick).
  `applyPerOrgFairnessCap` (`convex/lib/cronFairness.ts`) is a pure post-filter
  capping how many rows any one `organizationId` contributes; capped rows are
  picked up on a later run, same semantics as the overall cap.
- **Rate-limit scope.** `enforceBrowserWriteLimit` (`convex/lib/rateLimiter.ts`)
  keys the `browserWrite` token bucket on `(orgId, userId)`, not `userId` alone —
  a multi-org user's write budget in one org must not bleed into their unrelated
  activity in another (possible since A2's org switcher made real multi-org
  membership normal). `agentWrite` stays keyed on the API key alone: a key
  already belongs to exactly one org.
- **Storage visibility.** No per-org storage quota exists, and an archived org
  keeps its Convex `_storage` bytes (#1075) — an invisible, growing liability.
  `files.ts`'s `getOrgStorageUsage(organizationId)` (SERVICE-gated) sums file
  sizes for an org via `storedFiles`'s new `by_organizationId` index. Not a
  quota system, just visibility — A8 wires it into the site-admin org list.
- **Right-to-erasure hard-delete (M5).** Archiving (#1075, D12) is the automatic
  terminal state and never destroys. `scripts/erase-org.ts` is the ONE thing
  that can actually delete an org's data — a separate, explicitly-invoked CLI
  tool for a genuine erasure request (POLICY §8.12), never a UI button. It
  reuses `scripts/org-export-tables.ts`'s table classification verbatim (the
  same DIRECT/FILTER/PARENT_JOIN buckets `scripts/export-org.ts`'s reader
  already covers, so export and erasure coverage can never silently drift
  apart), driving the four SERVICE-gated mutations in `convex/orgErasure.ts`.
  Refuses to run unless the org is already archived, requires `--confirm <orgId>`
  typed exactly, deletes storage blobs before the `storedFiles` records that
  reference them, then deletes the Postgres `Organization` row last (cascading
  `Member`/`Invitation` via the schema's own `onDelete: Cascade`).
- **Seed-vs-operating tax rate + currency.** `resolveOrgDefaultTaxRate`
  (`convex/lib/orgSettings.ts`) treats an org's own `orgSettings.defaultTaxRate`
  as the sole operating value, and `formatConfigFromOrgSettings`
  (`src/lib/formatters.ts`, I2/#1081) does the same for `orgSettings.currency`
  — `SiteSettings.defaultTaxRate`/`.defaultCurrency` would otherwise be pure
  admin-UI decoration with no live-read path into any org's actual tax math or
  formatting. `seedOrgDefaults` (`src/server/public-org.ts`, extended to
  currency by C1/#1098) copies the platform's *current* defaults into a
  freshly-created org's own settings once, at creation, wired into both
  org-creation paths (`/setup`'s step 0 and `adminCreateOrganization`) — never
  a live cross-org read. It also busts the org/SSO login-info cache
  (`org-login-info-cache.ts`) for the new org's slug, in case a pre-creation
  slug-availability probe already cached it as an "unknown org" miss.

### Site admin: the real org list (#1078, A8)

`/admin/organizations` (`src/server/site-admin.ts`'s `getAllOrganizations`)
replaces the old single-org "the platform organization" view — `adminGetTheOrg`
(a deliberate placeholder, per its own doc comment) is deleted along with it.
Columns: name/slug, members, storage size (#1077's `getOrgStorageUsage`), last
activity, created, archived/never-activated/active status, and a Manage link
into the existing per-org drill-down (`[id]/page.tsx`, unchanged — it already
had stats + export + archive/unarchive from A5).

**Two Convex round trips for the whole visible page, never N+1**:
`getBatchOrgStats` (`convex/orgAdminStats.ts`) batches last-activity +
milestone existence for every org on the page in one call; per-org storage
usage is fetched in parallel (bounded to page size, ~20 rows).

**"Never activated" filter** reuses the design doc's §5.4 predicate — exactly
1 member, zero milestones (no model/asset/real project, ever — a template
project doesn't count), no activity-log entries, older than 30 days — computed
from data that's already queryable, no new column. Only the Phase A slice
ships here: a filter a human can act on. The full Phase B lifecycle (the
`dormancyNoticedAt` field, the daily `org-dormancy-sweep` cron, the five-email
ladder, auto-archiving at day 30) is out of scope — this just surfaces the
list.

Since the predicate depends on Convex data the Postgres query can't push a
`WHERE` down to, `neverActivatedOnly` pages over a wider (capped at 500,
not unbounded) Postgres window, filters in application code, then re-slices
to the requested page. Fine for a list that's supposed to stay small — a
platform with 500+ never-activated orgs needs the Phase B automation, not a
bigger cap here.

The org-creation gate controls (`allowOrgCreation` toggle, "require a signup
code" toggle, and the signup code field itself) landed separately on this same
`/admin/settings` page as their own `SettingsCard` (B3/#1095) — see the "Org
resolution" section above for the full mechanics.

## Better Auth Configuration (`src/lib/auth.ts`)
- Plugins: `organization({...})` (no `organizationLimit` cap — creation is gated by
  `allowUserToCreateOrganization`, not a per-user limit), `twoFactor({ issuer: "RVLT Flow" })`, `admin()`, `passkey()`, `sso()`, `jwt()`
- Social OAuth login (Google/Microsoft) was removed — only email/password, passkeys, and SSO remain. (Existing `account` rows for legacy google/microsoft links are left untouched.)
- SSO: SAML 2.0 and OIDC via `@better-auth/sso` plugin — org provider configuration
- Account linking: `accountLinking: { enabled: true, trustedProviders: getTrustedSsoProviderIds }` — existing users with matching email auto-linked on SSO login; the provider-id list is a 60s in-process cache because better-auth evaluates it on every `/api/auth/*` request (FEATUREDOCS/33)
- Email verification, password reset via Resend
- Session stored in PostgreSQL `Session` table
- Passkey RP ID configurable via `PASSKEY_RP_ID` env var (defaults to `localhost`)

### ⚠️ `prisma/schema.prisma` must track the plugin columns Better Auth expects at runtime
`better-auth` (and `@better-auth/passkey`/`@better-auth/sso`) are pinned `^1.7.4` in
`package.json`, so a routine `pnpm-lock.yaml` dependency bump can silently resolve a
newer patch/minor whose `admin()`/`twoFactor()`/`jwt()` plugins expect NEW columns —
Better Auth's Prisma adapter validates its schema at **request time**, not build time,
and throws `SCHEMA_MISMATCH` (never a `ConvexError`/typed error — Next just returns a
bare 500) on every auth call once the columns are missing. This bit production on
2026-09-16: the 1.6.25 → 1.7.4 resolution shipped in the 0.28.0 deps-group bump landed
in `prisma/schema.prisma` was never regenerated, and the deploy pipeline's own two-step
gap (`ci.yml` never runs against a real Postgres; migrations run in
`docker-entrypoint.sh` at container start, so nothing in CI/build catches a schema
mismatch before prod) let it reach main and deploy clean. `getSession` and
`get-full-organization` 500'd for every user; see
`prisma/migrations/20260916100000_fix_better_auth_schema_mismatch/`.

**After bumping `better-auth`/`@better-auth/passkey`/`@better-auth/sso`, always run
`prisma validate` against the plugin config in `src/lib/auth.ts` (or the framework's
`generate` helper, if available) before merging** — a green `pnpm build`/`ci.yml` run
proves nothing here, since the adapter only checks its schema against a live DB
connection at runtime. Current plugin-required columns, for reference:
- `admin()`: `user.banned`, `user.banReason`, `user.banExpires`, `session.impersonatedBy`
- `twoFactor()`: `twoFactor.verified`, `twoFactor.failedVerificationCount`, `twoFactor.lockedUntil`
- `jwt()`: `jwks.alg`, `jwks.crv` (this app pins `JWKS_ALG = "ES256"` — see
  `src/lib/convex-auth-constants.ts` — so `alg`/`crv` are always `"ES256"`/`"P-256"`, never
  Better Auth's EdDSA default)

## Auth Client Base URL & CORS (`src/lib/auth-client.ts`)
The browser auth client resolves its `baseURL` from `window.location.origin` — **never** from `NEXT_PUBLIC_APP_URL`. The `/api/auth` handler is co-located with the app, so auth calls are always same-origin; there is no CORS preflight and no `Access-Control-Allow-Origin` requirement.

**Why not `NEXT_PUBLIC_APP_URL`?** `NEXT_PUBLIC_*` vars are *inlined into the client bundle at `next build`* (baked via the Dockerfile `ARG` + the `vars.NEXT_PUBLIC_APP_URL` GitHub Actions variable in `build-image.yml`). A baked URL keeps pointing at the *old* domain after a move, even after you update Coolify's runtime env — the compiled JS can't change. That caused a `get-session` CORS failure when the app moved to `flow.rvlt.app` while the bundle still called `gearflow.prod.rvlt.app`. Using `window.location.origin` means **moving domains never requires a rebuild**; only SSR (no `window`) falls back to `NEXT_PUBLIC_APP_URL`.

Server-side origin allow-listing still uses env (`trustedOrigins` in `src/lib/auth.ts` reads `env.NEXT_PUBLIC_APP_URL` + `env.SSO_TRUSTED_ORIGINS`), and these are read at *runtime*, so a Coolify env change is enough for the server. After any domain move, set runtime `BETTER_AUTH_URL` + `NEXT_PUBLIC_APP_URL` (Coolify) and `CONVEX_AUTH_ISSUER` + `CONVEX_AUTH_JWKS_URL` (Convex deployment) to the new origin.

## Middleware (`src/middleware.ts`)
- Checks cookies: `better-auth.session_token` or `__Secure-better-auth.session_token` (HTTPS)
- Public routes exempted: `/login`, `/register`, `/api/auth`, `/invite`, `/two-factor`, `/welcome`, `/setup`, `/api/platform-name`, `/api/registration-policy`, `/pending-approval`
- Unauthenticated requests redirect to `/login?callbackUrl=...`

## Session Cookie Hardening (POLICY.md R-8.4.5)
- `src/lib/cookie-security.ts` — `shouldUseSecureCookies(appUrl)` gates Better Auth's `advanced.useSecureCookies` on the app's serve protocol (`NEXT_PUBLIC_APP_URL`), so local http dev doesn't drop cookies while prod (https) stays hardened. Unit-tested in `src/lib/__tests__/cookie-security.test.ts`.
- `e2e/harness-cookie-flags.spec.ts` — integration test asserting the Better Auth session cookie carries `HttpOnly` + `SameSite` after a real login (runs against the seeded harness, `E2E_HARNESS=1`).

## Session Helpers (`src/lib/auth-server.ts`)
- `getSession()` — Returns session + user or null
- `requireSession()` — Throws if not authenticated
- `requireOrganization()` — Returns `{ session, organizationId }`, resolving the active org from `session.session.activeOrganizationId` and re-validating it against a live `Member` row (never trusted alone, R-9.3)
- `getActiveOrganizationId()` — Same resolution, org id only. Both share one memoized (`cache()`) per-request lookup.

## Organization Context (`src/lib/org-context.ts`)
- `getOrgContext()` — Returns `{ organizationId, userId, userName }` for the current request
- `orgWhere()` — Returns `{ where: { organizationId } }` for Prisma queries
- `requireRole(roles)` — Validates member has one of the specified roles
- `requirePermission(resource, action)` — Checks permission map, throws 403 if denied

## Multi-Tenant Data Rules
- Every database query MUST include `organizationId` in its WHERE clause — the real tenancy boundary now that more than one org can exist (R-8.4.3)
- Asset tags, project numbers, test tag IDs are unique per org (composite unique indexes)
- File storage is org-prefixed: `{orgId}/{folder}/{entityId}/{filename}`
- A user's active org comes from their session, re-validated against a live membership on every resolution; `organization.setActive()` is called during login/register/invite-accept/org-create, and by the picker/`OrgActivator` when a session arrives with no (or an invalid) active org set

## Two-Tier Permission Model
1. **Site-level**: `User.role` = `"user"` or `"admin"`. Admin gets access to `/admin` panel
2. **Org-level**: `Member.role` = `owner | admin | manager | member | viewer` (legacy: `staff`, `warehouse`)

### Site-Admin Guard — single source of truth (`src/lib/admin-auth.ts`, POLICY.md R-8.4.2/R-8.4.4)
All site-admin checks (`User.role === "admin"`) go through exactly one module — no call site re-queries `role` directly:
- `requireSiteAdmin()` — throws if not a site admin, returns the session. Used by server actions in `src/server/site-admin.ts`.
- `requireSiteAdminApi()` — for API routes; returns `{ userId }`.
- `isSiteAdmin()` — boolean check, never throws. `src/server/site-admin.ts` delegates to this; `src/app/(admin)/layout.tsx` uses it directly to redirect non-admins.

## Resource-Action Matrix (`src/lib/permissions.ts`)
16 resources: `asset, bulkAsset, model, kit, project, client, supplier, warehouse, testTag, maintenance, location, document, orgSettings, orgMembers, crew, reports`

Actions per resource: `create, read, update, delete` (varies by resource). The read action is `read` on every
resource except `reports`, where it is `view`; `readActionFor` (`convex/lib/permissionsCore.ts`) is the one place that
says so, and the read guards (`requireOrgReadFor`, `callerMayRead`) ask it. Every role holds `document:read` (seeing the
org's files), so a `document` read is never owner-only.

## Role Hierarchy (default permissions)
- **owner/admin**: All permissions on all resources
- **manager**: All CRUD except orgSettings.delete, orgMembers.delete
- **member**: Read + create + update on operational resources, no org settings
- **viewer**: Read-only on all resources
- **Custom roles**: removed — `CustomRole`/`customRoles` and `src/server/custom-roles.ts` no longer exist anywhere in the codebase (Prisma or Convex). Only the fixed owner/admin/manager/member/viewer roles above exist today.

## Client-Side Permission Checking
- `useCurrentRole()` hook from `src/lib/use-permissions.ts` — returns `{ permissions, isLoading }`
- `hasAccess(resource)` in sidebar checks if user has ANY permission for a resource
- `PermissionGate` component conditionally renders children
- **`RequirePermission` (`src/components/auth/require-permission.tsx`) reads `useCurrentRole()` directly, not `useCanDo`.** `useCanDo` returns `false` while its permissions query is still loading (a deliberate safe default for gating individual write buttons — see `useIsViewer`'s doc comment). A page-level gate built on it would flash "Access Denied" for every authorized user on every gated route before flipping to the real content once the query resolves — a false negative, and a spurious late LCP/CLS candidate on data-heavy dashboards (fixed 2026-07-25, R-8.9.3 finding #862). `RequirePermission` renders nothing while `isLoading` (or `permissions` is still null), the denial only once the check has actually run.

## Server-Side Enforcement
```typescript
const { organizationId, userId } = await getOrgContext();
await requirePermission("asset", "create"); // throws if denied
```

## Agent (API/MCP) auth kind

A third identity kind sits alongside `service`/`user`: `agent` — a short-lived JWT
minted per API/MCP request from an org's `apiKeys` row (`convex/lib/auth.ts`'s
`getAuthContext`). It behaves **exactly like `user` everywhere** (same member-row
RBAC, same `resolveActor` subject pinning, same kill switch) plus a scope
intersection (`requireAgentScope` — the key's granted scopes ∩ the acting user's live
role) and its own rate-limit bucket. `requireService()` still rejects it, which is
what makes the ~600 SERVICE-only functions structurally unreachable from the API. Full
design, the token-minting invariants, and the scope vocabulary: **FEATUREDOCS/56**
(Agent-Accessible API + MCP). Mira, the in-app assistant, is the first first-party
consumer of this same identity kind — **FEATUREDOCS/68**.

## User Customisation & Auth Methods

### Profile Pictures
- **UserAvatar component** (`src/components/ui/user-avatar.tsx`): Reusable avatar with image + initials fallback. Sizes: `xs` (24px), `sm` (32px), `md` (40px), `lg` (48px), `xl` (64px).
- **Upload**: `POST /api/avatar` — resizes to 256x256 via `sharp`, stores under global `avatars/users/{userId}/` S3 prefix.
- **Remove**: `DELETE /api/avatar` — deletes S3 file, sets `User.image` to null.
- **File proxy**: `GET /api/files/avatars/...` allowed without org prefix validation (avatars are global).

### Passkeys (WebAuthn)
- **Plugin**: `@better-auth/passkey` — server config in `src/lib/auth.ts`, client in `src/lib/auth-client.ts`.
- **Login page**: "Sign in with Passkey" button using `authClient.signIn.passkey()`. Email input has `autocomplete="username webauthn"`.
- **Account page**: Passkey management — list, add (`authClient.passkey.addPasskey()`), rename, delete.
- **Env vars**: `PASSKEY_RP_ID` (e.g. `rvlt.app` in production, `localhost` for dev).

### Social Login (Google & Microsoft) — REMOVED
- Google/Microsoft OAuth social login was removed end-to-end. There is no longer a `socialProviders` block in `auth.ts`, no `/api/auth/social-providers` route, no social buttons on the login page, and no "Connected Accounts" section on the account page.
- The admin "Social Login" toggles and the `SiteSettings.socialLoginGoogle` / `socialLoginMicrosoft` columns were dropped (migration `20260617120500_remove_social_login_settings`).
- Existing Better Auth `account` rows for legacy google/microsoft links are left in place (harmless, no destructive migration). SSO (a separate plugin) is unaffected.

### Invitations
- **Invite-only registration**: Site admin can set registration policy to INVITE_ONLY.
- **Invite signup**: Registration page prefills and locks email when `invite` query param is present.
- **Server actions**: `src/server/invitations.ts` — `getInvitationEmail()`, `getInvitationOrganizationId()`.
- Each invitation targets a specific org (`Invitation.organizationId`) — the invite-accept page resolves which org to activate from the invitation row itself via `getInvitationOrganizationId()`, not a single-org assumption.
- **Membership always requires the recipient's consent (#1073, A3).** `addMemberByEmail` (`src/server/settings.ts`, the "Invite" control on `/settings/team`) creates an `Invitation` and emails an accept link (`/invite/[id]`) for EVERY case — including an email that already has an account. There is no direct-add path: under multi-tenancy, silently creating a `Member` row for a known email would let any org owner pull a stranger's account into their org with no consent, putting an unwanted org in that person's switcher. `/invite/[id]` itself branches on whether the recipient is already signed in (accept immediately) or needs to sign in/register first — the invite email is the same either way (`invitationEmail`, not a register-specific template).
- **Per-org join policy (#1073/A3's deferred half, shipped in #1094/B2)**: `OrgSettings.joinPolicy` (`INVITE_ONLY` | `DOMAIN_REQUEST` | `CLOSED`, `src/lib/org-join-policy.ts`), distinct from the platform-global `registrationPolicy` above — set in Settings → Team, default `INVITE_ONLY` (byte-identical to every pre-B2 org). Only `DOMAIN_REQUEST` orgs are discoverable by `/welcome`'s domain search; `CLOSED` is invite-only and not even shown as a match. See the "Membership creation" section above for the full request/approve/reject flow.

### Account Page Sections
The `/account` page is organized into: Profile (avatar + name), Security (password, 2FA, passkeys, connected accounts), Active Sessions.

## Enterprise SSO

### Overview
Per-org SAML 2.0 and OIDC SSO via `@better-auth/sso` plugin. Managed in `/settings/sso`.

### Key Files
- `src/lib/sso-types.ts` — `OrgSSOSettings` and `SSOGroupMapping` interfaces
- `src/lib/sso-provisioning.ts` — `handleSSOProvisioning` hook (provisionUser)
- `src/server/sso.ts` — SSO server actions (settings, providers, approvals)
- `src/app/api/auth/sso/org-lookup/route.ts` — email-domain → org(s) lookup for login page SSO detection (IP rate-limited)
- `src/app/(app)/settings/sso/page.tsx` — SSO settings UI

### SSO Settings (stored in `Organization.metadata.sso`)
- `enabled` — Master SSO toggle
- `provisioningMode` — `AUTO_CREATE`, `REQUIRE_APPROVAL`, or `EXISTING_ONLY`
- `defaultRole` — Fallback role when no group mapping matches
- `roleSyncBehavior` — `SYNC_ON_LOGIN`, `INITIAL_ONLY`, or `MANUAL_ONLY`
- `allowPasswordLogin` — Allow email/password alongside SSO
- `enforceSSO` — Require SSO (must pass test login first via `ssoTestedSuccessfully`)
- `groupMappings` — Array of IdP group → RVLT Flow role mappings
- `oidcGroupsClaim` / `samlGroupsAttribute` — Claim names for group extraction

### Provisioning Modes
1. **AUTO_CREATE**: User is created as org member immediately on first SSO login
2. **REQUIRE_APPROVAL**: Creates `PendingSSOApproval` record; admin must approve in `/settings/sso`
3. **EXISTING_ONLY**: Only existing org members can sign in via SSO

### Group-to-Role Matching (priority order)
1. Custom roles with `ssoGroupClaim` matching an IdP group
2. Explicit group mappings in SSO settings
3. Default role fallback

### Login Flow
- `/login` — Two-step: email first, then checks for an SSO match via `POST /api/auth/sso/org-lookup` (domain-based, multi-org-aware detection; ambiguous across 2+ orgs falls through to password)
- `/pending-approval` — Shown when user authenticated but not yet approved
- No org-specific login route — SSO is triggered automatically from the main login page

### Database Models
- `SSOProvider` (mapped to `sso_provider`) — Created by Better Auth SSO plugin
- `PendingSSOApproval` (mapped to `pending_sso_approval`) — Pending approval records
- `CustomRole.ssoGroupClaim` — Optional field for automatic IdP group matching

## Cross-tenant audit: registry-driven exhaustive + ratcheted (#1076, A6)

**The Phase A gate** — the last piece of the multi-tenancy epic (#1064), because it
audits everything the earlier sections (A2/A7/A8) added. `convex/xtenantHardening.test.ts`
already proved the cross-tenant guard pattern with a representative, hand-written sample
("the fix is identical across all sites"); this extends that claim from a sample to the
full surface, machine-checked, in three layers:

1. **`scripts/xtenant-bycuid-ratchet.mjs`** — static backstop. Every public `query`/
   `mutation` in `convex/*.ts` containing a `withIndex("by_cuid", ...)` read is checked
   for a guard indicator (`requireOrgReadFor`/`requireOrgReadDoc`/`requireOrgPermission`/
   an inline `organizationId !==` check/a local wrapper matching those names) ANYWHERE in
   its body. Deliberately excludes `internalQuery`/`internalMutation` — those are reachable
   only from first-party Convex code in the same deployment, never directly by a
   user/agent/session identity, so they sit outside this trust boundary (a caller-side
   org-scoping bug in whatever invokes them is a different, narrower risk this scan can't
   see). Ratcheted like every other repo ratchet: baseline is 0, CI fails on the first new
   unguarded site. `pnpm run xtenant-bycuid-ratchet`.

2. **`convex/xtenantExhaustive.test.ts`, Sweep A (org-mismatch)** — every operation with
   `guard: "orgReadFor" | "orgPermission"` that takes an `orgId`/`organizationId` arg
   (~500 operations) is invoked with a session belonging to org A but the arg naming org
   B, args synthesised from the function's own Convex validator (same technique as
   `agentServiceUnreachable.test.ts`, so a new operation joins automatically — nothing to
   add to a list). Asserts every single one rejects. Generalises the one hand-written case
   in `xtenantHardening.test.ts` ("organizationId in the request naming the OTHER org
   doesn't widen it") from 1 operation to all of them. Coverage floor ratcheted at 90% of
   the operation count (today: 100%, 499/499) rather than the raw count, so the sweep
   widens automatically as the registry grows.

3. **`convex/xtenantExhaustive.test.ts`, Sweep B (FK-collision leak)** — the 72 `listBy*`
   queries specifically. For each one whose module name is a real Convex table and whose
   non-org required args are all scalars, seeds a row in org A and org B sharing the same
   FK value (schema-driven synthesis — `tests/helpers/convex-schema-synthesis.ts` builds a
   minimal valid document for ANY table from `schema.tables[name].validator`, so this
   doesn't need per-table hand-written fixtures), calls the query as org A, and asserts
   org B's row never comes back. Coverage floor is an absolute count (20) rather than a
   percentage — batched `listByIds`-style array-arg queries are out of scope for this
   sweep (single-FK collision doesn't apply; Sweep A still covers their org-mismatch
   behaviour) and are filtered out, so the candidate pool itself is smaller (today: 32).

**A real bug this sweep found on its first run**: `invoiceLines.listForInvoice` checked
whether the requested `invoiceId` existed BEFORE checking whether the caller's org matched
the requested `orgId` — a caller from an unrelated org got a silent `[]` instead of a
rejection when probing a nonexistent id, rather than the unconditional rejection every
other org-scoped read gives. Never an actual data leak (a REAL foreign-org invoice was
still caught by the mismatch check that ran after the lookup), but exactly the
order-of-operations inconsistency this class of sweep exists to catch. Fixed by moving the
`requireOrgReadFor` call before the lookup, matching every other `getById`/`listBy*` guard
in the codebase.

Both sweeps only count an operation as "swept" when the guard actually got a chance to
reject (an `ArgumentValidationError` — the call never reaching the handler — doesn't
count), so a synthesis regression that silently narrowed the sweep still trips the
coverage-floor assertion; one genuinely unsynthesisable validator or unseedable table
doesn't turn a green suite red. See the file-level comment in `xtenantExhaustive.test.ts`
for the full rationale.
