# PII Data Inventory

Satisfies POLICY.md **R-8.12.1** (classify personal data: what is stored, where, and why).
**New PII fields MUST update this file in the same PR** (R-5.2 / R-8.12.1).

**Owner:** Jayden Nawotka · **Last reviewed:** 2026-07-22

Two persistence systems hold data (see CLAUDE.md dual-backend note):

- **Postgres (Prisma)** — Better Auth identity + the audit log only.
- **Convex Cloud** — all domain data (clients, crew, suppliers, activity).

All Convex domain rows are org-scoped (`organizationId`) and, for sensitive fields,
redacted for non-service callers via `convex/lib/auth.ts` `redactFields()`.

## Inventory

| Data class | Where (system · table) | Fields | Why we hold it |
|---|---|---|---|
| **Account identity** | Postgres `User` · Convex `users` (mirror) | `name`, `email`, `emailVerified`, `image` | Authentication, addressing the user, notifications |
| **Session metadata** | Postgres `Session` | `ipAddress`, `userAgent` | Session security / device identification (Better Auth) |
| **Auth factors** | Postgres `Account`, `TwoFactor`, `BackupCode`, `Passkey` | credential material (hashed/secret) | Login, MFA (managed by Better Auth — never hand-rolled, R-8.4.1) |
| **Org membership / invites** | Postgres `Member`, `Invitation`, `PendingSSOApproval` · Convex `members`, `invitations` | `email`, `name`, `role` | Team management, pending invitations |
| **Clients** | Convex `clients` | `contactName`, `contactEmail`, `contactPhone`, `billingAddress`, `shippingAddress` (+ lat/long), `taxId`, `notes` | Rental customer records, quoting, delivery |
| **Suppliers** | Convex `suppliers` | `email`, `phone`, `address`, `notes` | Vendor / sub-hire directory |
| **Supplier contacts and files** | Convex `supplierContacts` (`name`, `role`, `email`, `phone`, `notes`), `supplierDocuments` (`name`, `kind`, `expiryDate`, `notes`, plus the uploaded file), `supplierOrderFiles` (`name`, plus the uploaded PO / docket / other file) | Named people at a vendor; vendor paperwork (insurance, contracts, delivery dockets) | Vendor management and sub-hire paperwork. Readable by every org role with `supplier:read` (every built-in role holds it; the existing `/api/files` org-membership check is therefore equivalent, and an API key additionally needs the `supplier` scope); written by `supplier:update`. Retention: with the supplier or order (deleted, bytes included, when either is deleted); swept with the org by the export and erasure scripts (DIRECT tables + `storedFiles`) |
| **Crew documents** | Convex `crewDocuments` (`kind`, `name`, `expiresAt`, plus the uploaded file in the `crew-documents` stored-file folder) | Licences, tickets, insurance, contracts, ID: identity material | Proving a person's right to do the work. **Most restricted data in the app (owner ruling B2):** visible only to the member themself or a caller with `crew:update`, on a USER session; never an API key or agent, never `warehouse` / `viewer`; the expiry health is as private as the document. The generic `/api/files` serve and `files.getServeInfo` refuse the folder; the file is served only by `/api/crew/documents/[id]/file`, which re-applies the rule and sends `private, no-store`. The add/remove audit rows name the document KIND, never the file or its label; an edit row keeps label, kind and expiry for the exact Undo and every activity read drops them (`crewDocumentRedactor`) for a caller failing the rule. Retention: with the crew member; deleted (stored bytes included) when the member is deleted, and swept with the org by the export and erasure scripts (DIRECT table + `storedFiles`). No retention job |
| **Crew members** | Convex `crewMembers` | `firstName`, `lastName`, `email`, `phone`, `image`, `address` (+ lat/long), `emergencyContactName`, `emergencyContactPhone`, `dateOfBirth`, `abnOrGst`, pay rates | Crew scheduling, payroll inputs, emergency contact, tax/invoicing |
| **Client handover contact** | Convex `projectServices` (client pick up / drop off types) | `clientContactName`, `clientContactPhone`, `clientVehicle` (vehicle and rego of the person collecting) | Who comes to our counter for a client pick up / drop off. Readable by org members with `project:read`; printed on the call sheet and runsheet (internal). Redacted from the API request log. Retention: with the job (active relationship + 12 months, T-P2); removed when the service or job is deleted |
| **iCal feed token** | Convex `crewMembers.icalToken`, `orgSettings.icalToken` | opaque token | Authenticates a personal calendar feed (set only while the feed is enabled) |
| **Audit trail** | Postgres `ActivityLog` · Convex `activityLogs` | `entityName` (human-readable label at action time), actor id | Append-only audit log (R-8.11.4) |
| **Free-text notes** | Convex (many tables' `notes`; `crewTimeEntries.queryReason`) | arbitrary user content, may contain PII | Operational notes; `queryReason` is the manager's reason for querying a timesheet entry (D47), shown to the org's `crew:read` members, also printed in the activity summary and the timesheet CSV; kept with the entry, cleared when it is resubmitted or approved |
| **Offline warehouse copy (on the device)** | Installed app only: IndexedDB `rvlt-offline` on the user's own computer or phone (`src/lib/offline/`) | Per job: number, name, status, client name, dates, live version; per gear line: name, quantity, status, prep status, kit links, asset tags; per unit: tag and status. No prices, contacts, notes or addresses | Warehouse check-out and check-in with no signal (FEATUREDOCS/87). Only what the user can read online, through the same reads. Encrypted at rest (AES-GCM, non-extractable device key), scoped to one user + org (wiped on switch), locked after 7 days without a sync, wiped on sign-out. Retention: replaced on each sync; jobs outside 7 days back to 30 days ahead are removed |

### Sensitive fields (extra care)

- `crewMembers.dateOfBirth`, `emergencyContact*`, `abnOrGst`, pay rates — most sensitive;
  redacted from non-service reads. Pay (member default rates, assignment rate/cost,
  derived timesheet totals) is additionally hidden below manager and from
  `noFinancials` keys on the planner, timesheet and people-picker reads
  (`canSeeCrewPay`, `convex/lib/crewPayVisibility.ts`, UX Phase 15 / D49).
- `icalToken` — capability secret; a `by_icalToken` hit means "valid + live". Redacted.
- `Session.ipAddress` / `userAgent`.

## Not logged / not leaked (R-8.12.4)

URLs use opaque cuids, not names/emails. Logs and every non-PostHog sink stay under
R-8.12.4; PostHog is the one registered exception (below).

**PostHog (analytics processor), under exception.** Since 2026-12-14 PostHog runs full
capture under a registered §15 exception (`docs/exceptions.md`, R-8.12.4 / R-8.9.4 / R-8.9.5,
expires 2027-06-14; owner decision: Flow is internal-only and PostHog is a trusted processor).
What the browser SDK (`src/components/providers/posthog-provider.tsx`) sends:
- **Session replay**, inputs and text unmasked except password inputs and anything marked
  `data-ph-mask`; console logs; network timing with no headers or bodies.
- **Autocapture** clicks, dead clicks, heatmaps, page views / leaves, web vitals, exceptions.
- **Identity**: `identify(user.id, { email, name, role, member_id })` and the `organization`
  group (`{ name, slug }`) from `posthog-identify.tsx`; person profiles are `identified_only`.
- **`user_error_shown`** (`src/lib/user-error-capture.ts`): the text of every error toast a user saw.
- **`convex_server_error`** (`src/lib/convex-server-error.ts`): the function name and the first 300
  characters of an unexpected server error message (`detail`), which can name a record id or a value
  the failing code read.
- `app_release` / `app_env` super properties.

URL properties and replay network names go through `redactSensitiveUrl`
(`src/lib/analytics-url.ts`): a query param or fragment whose name looks like a secret
(token, key, code, state, signature, session, …) is replaced by `[redacted]`. The rest of the
query is kept.

Server side: the **audit-log export** (`convex/posthogExport.ts`, a one-minute cron, inert
without the Convex `POSTHOG_KEY`) sends each new `activityLogs` row as a product event
(`convex/lib/productEvents.ts`: `job_*`, `quote_*`, `invoice_*`, `payment_*`, `gear_*`,
`write_undone`, else `flow_audit`) with the actor's user id, the org group, entity
type / id / name and the audit summary. The `auth_cache` event
(`src/lib/auth-cache-telemetry.ts`) carries only labels and counts: the cache name, hit / miss
/ skip counts, durations, a random per-process `instance_id`, and the database provider /
region LABEL parsed from the `DATABASE_URL` host (`src/lib/db-region.ts`, never the host,
user, password or database name).

**PostHog Error Tracking** (migrated off Sentry, #650) captures exceptions client-side
(`capture_exceptions`) and server-side (`src/lib/posthog-server.ts`, `posthog-node`). Server
exceptions from `onRequestError` are captured against the signed-in user's id (and their
active org as the `organization` group) when a session resolves, else a fixed `"server"`
distinctId; the request path goes through `redactSensitiveUrl`. Error *messages* and stacks
are sent as-is (they may contain user input), but no locals, cookies, or auth headers.

## Retention periods (T-P2)

Registered per PII class. Owner-confirmed 2026-07-22 (`docs/budgets.md` R-0.4 registry).

| PII class | Store | Retention | Erasure path |
|---|---|---|---|
| User identity (name, email, auth creds) | Postgres (Better Auth) | active relationship + 12 months (T-P2) | `adminDeleteUser` → **`verifyUserErased`** (R-8.12.2) |
| Session / token | Postgres | session TTL / on sign-out | cascades on user delete |
| Crew PII (DOB, rates, contact, ical token) | Convex `crewMembers` | active relationship + 12 months (T-P2) | crew delete + user-erasure sweep; `crewMember.userId` link scrubbed via `crewMembers.scrubUserRefs` |
| Activity / audit logs (actor name) | Convex `activityLogs` / Postgres | 2 years (T-P1) | retained for audit; actor refs scrubbed on erasure |
| Uploaded files | Convex `_storage` / `storedFiles` | until owner deletes | `/api/files` delete |
| Backups | Convex export | 90 days (T-P3, `convex-backup.yml`) | point-in-time — see bound below |

## User-erasure workflow (R-8.12.2)

`adminDeleteUser` (site-admin) runs a cross-org GDPR sweep — deletes the Postgres identity
(sessions/accounts cascade), removes the Convex `users` mirror (which also clears search
indexes), deletes the user's authored kit/scan/test records, and scrubs their FK references
on line-items / projects / maintenance / **crew members** (`crewMembers.scrubUserRefs`, #614).
It then calls **`verifyUserErased`**, which confirms the identity PII is gone from Postgres,
the Convex mirror, and any linked `crewMembers` row, and logs a warning if anything remains —
making the erasure **verifiable**, not fire-and-forget.

**Backup exposure bound:** `convex-backup.yml` takes a full daily export retained as a
GitHub Actions artifact for exactly 90 days (`retention-days: 90`), then GitHub deletes it
automatically — no manual purge step exists or is needed. A user erased today may still
appear in a backup snapshot taken *before* the erasure, for up to 90 days after that
snapshot was taken, after which it is gone by construction. We do not retroactively edit
already-created snapshot archives (this is pre-launch, non-customer data — disproportionate
for the current risk level); if/when that changes, revisit as a scoped R-15 exception or a
restore-then-re-erase drill.

_Review this inventory at each quarterly sweep (§12) and whenever a PII field is added._
