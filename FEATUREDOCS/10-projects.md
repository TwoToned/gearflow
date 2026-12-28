# Project & Rental Management

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-28 (review quarterly — POLICY.md R-5.5)_

## Jobs list (`/projects`, #1393, spec 9b)
The list is `JobsList` (`src/components/projects/jobs-list.tsx`) on the shared `ListPage`
(`src/components/ui/list-page.tsx`, see FEATUREDOCS/25): rows are `LineRowList` rows, **the URL
is the state** (`seg`, `q`, `status`/`type`/`client`/`pm`/`date`/`overdue` comma lists, `sort=key:dir`,
`page`, `view=board`; defaults omitted, junk dropped; codec `src/lib/list-url-state.ts`). Page
size is fixed at 25. Nothing about filters/sort/view is read from localStorage any more (only
column visibility, `colVis`, stays local). Config + row mapping live in
`src/lib/list-views/jobs.ts`, row menu in `src/lib/row-actions/job.ts`.

- **Fidelity pass:** default sort is the start date, **newest first** (`rentalStartDate:desc`); the job
  number is the first thing in the Job cell (mono, `jobNumberLead`; the phone prints `#num · client`
  in the sub line; a client that only repeats the job's own name is not printed again, `clientUnderJob` in
  `src/lib/row-names.ts`, shared with the Board cards, the Schedule's rows and the Finance Job cell), dates print mono as `26 – 28 Dec`; flags read `1 blocking` and `18d overdue`
  (`projects.listPage` returns `overdueDays` per page row from the same `overdueReturnsFromRows` rule as
  the filter and the Home tile; absent = not overdue). Row ⋯: **Open** · **Warehouse page** (booked
  jobs only, `warehouse:read`) · Set status… · Duplicate… · Save as template… · Cancel job…. Page ⋯:
  Templates · Overbookings · Show cancelled. `Assign PM…` (bulk) and `Export this view` are not built (no
  PM bulk write with an exact Undo; no all-matching-rows read).
- **Segments** (counts from `projects.segmentCounts`): All (excludes CANCELLED), **Active**
  (D86: Booked + Out, derived from those two lists in `convex/lib/projectSegments.ts`; the same
  set Home's Active jobs tile counts), Quoting, Booked, Out, Done, **Needs you**
  (`projects.needsYouIds`, derived on read: an unresolved blocking discussion, an overdue return,
  a quote untouched for the stale window, or a hard-overbooked job).
- **Overdue returns: one rule** (`convex/lib/overdueReturns.ts`, UX Phase 11 D85/D86; one gear rule
  2026-12-08). A job that is not a template, whose end date (`rentalEndDate ?? projectEndDate`) has
  passed and whose LIVE version still has a `CHECKED_OUT` line, **whatever its status**: gear out on
  a Completed, Invoiced, Returned or Cancelled job is still out, exactly what the floor's Returning
  mode lists (it used to exclude those statuses, so Home said `all back` while the floor showed jobs
  months overdue). It feeds the `overdue=1` filter (a cancelled job in it shows in `All`), the
  Needs-you set (cancelled included), the phone More sheet's Returns count and Home's Overdue returns
  tile (`dashboardStats.bundle`: `overdueReturnJobs` = jobs, `overdueReturns` = lines still out,
  `overdueClosedJobs` = how many of the jobs have a finished status, `overdueTruncated`), so a tile's
  number is the list it opens. Bounded: the org-wide read discovers jobs from CHECKED_OUT lines (2000)
  and loads at most 1000 of them, past-end candidates are probed most recently ended first (500),
  lines per job (1000); a hit cap sets `truncated`.
- **Closing a job with gear out gets a heads-up.** Moving a job into Completed or Invoiced (from any
  other status) runs the status gate's one-shot `projectReadiness.gearStillOut` (CHECKED_OUT lines on the
  live version). With any out, `ConfirmStatusImpactDialog` says `This job still has gear out` and
  `Mark Completed anyway` proceeds with the same write: closing never returns gear, so it stays an
  overdue return until received. Fails open, like the confirm preview. Before Phase 11, Needs you used "status is Out and the end date passed"
  instead: it now also catches a part-deployed Booked job with gear out past its end, and no
  longer flags an Out job whose gear is all back (or a job with no live version).
- **Filter words:** Status (multi; cancelled via page ⋯ › Show cancelled), Type, Client (name
  search + `clientIn`), PM (`pmIn`, names from the org roster), Dates (presets resolved with
  `useStableNow`, never a fresh `Date.now()` in query args), **Returns: Overdue** (`overdue=1`,
  `projects.listPage`'s additive `overdue` arg; it composes with any segment).
- **Columns:** # · Job (client, tags, red dot-word flags for overbooked / reduced stock /
  blocking comments) · Status (+ lock glyph) · Dates · Type · Total (whole dollars); PM and Tags
  are opt-in under ⋯ › Columns. Sortable headers. Dates are `26 – 28 Dec` / `10 Feb` this year; a date in any
  other year carries it (`11 – 12 Sept 2027`, `30 Dec 2026 – 2 Jan 2027`), the year from the page's stable clock.
- **Row ⋯ and bulk:** only verbs backed by an existing write. Set status (the server gates
  CONFIRMED on an accepted quote and unlock rights; the overbooking preview is advisory and
  fails open; bulk cannot target CONFIRMED), Duplicate, Save as template, Cancel, Delete (cancelled
  only; server-enforced). Bulk: Set status…, Add tag… (`projectWrites.addTagNative`: one call,
  reads tags in-transaction, returns `{ changed, full }`; jobs at 25 tags are named in the
  toast; one activity row per changed job), Export (formula-safe CSV of the visible facts),
  Cancel jobs. Per-row gates; skipped rows are named; Undo is one closure
  (`announceListWrite`) and only reverts rows still in the state the write left.
- **Page ⋯:** Templates, Overbookings, Show cancelled, Columns. Primary: `New job` (`n`).
- **Saved views:** URL mode (below and FEATUREDOCS/25); built-ins **My jobs**, **Out this week**,
  **Unquoted enquiries**.

The old `ProjectTable` (a DataTable) is retired; `projects.listPage` (filter/sort/client join
done in Convex, now with `segment`, `clientIn`, date and PM args) backs the list via
`useAuthedQuery`. `ProjectBoard` (kanban, `project-board.tsx`) is unpaginated —
`projects.listBoard` returns every non-template, non-cancelled project in one
query, grouped by lifecycle stage client-side (a "browse everything" view, not a
table). Both replaced whole-org live subscriptions (`useProjects`/`useClients`/
`useLocations`) that used to filter/join/sort client-side (perf fix, 2026-07 — see
`docs/designs/perf-convex-efficiency-2026-06.md` Finding #1). Per-page issue flags
and blocking-comment counts are separate reads already scoped to the current
page's project ids, unaffected by this change. `ClientsDashboard`'s own
`useProjects` call (aggregate revenue/count stats, not a list) is a known,
separate follow-up — not yet converted.

## Project detail IA (#1061 — see FEATUREDOCS/69)

`/projects/[id]` opens on an **Overview** tab (the project's home), not
Equipment. The reservation-conflicts banner became a row in Overview's readiness
section. UX Phase 7 (§6b) removed the four-tile summary strip: each figure lives
on the tab that owns it (FEATUREDOCS/69's keep · move · remove table).

The context sidebar (Schedule · Location · Team · Activity, `<ProjectContextRail>`)
still renders on every tab EXCEPT Overview (#1063). Overview composes the same
content into its own When · Where · Who columns and Recent, so the one tab where that context IS the page reads
as a single composition rather than page-plus-rail. Both renderings read
`src/lib/project-context.ts`, so they can't disagree about the facts.

Still page-level, above the tabs, visible from every tab: the **job header**
(UX Phase 7, see "Project Detail Page Layout" below). Its progress line and lock
glyph change what you can DO in every tab, so they are page context rather than
Overview content.

The tabs are CONTROLLED: a failing readiness check navigates you to the tab that
fixes it. A `?tab=` deep link still overrides the Overview default, so #992's
org-Finance deep links land where they meant to. The keys, aliases and
availability rule live in `src/lib/job-tabs.ts` (see below).

## Status Flow
```
ENQUIRY → QUOTING → QUOTED → CONFIRMED → PREPPING → CHECKED_OUT → ON_SITE → RETURNED → COMPLETED → INVOICED
                                                                                        ↗
                                           Any status → CANCELLED ─────────────────────┘
```

### Lock tiers (#957 — see FEATUREDOCS/62-project-lifecycle-locks.md)

Each status maps to one of four lock tiers, resolved by `lockTierForStatus()`
(`convex/lib/projectLocks.ts` — the single source of truth every gate site imports):

| Statuses | Tier | Gated |
|---|---|---|
| `ENQUIRY` / `QUOTING` / `QUOTED` | **OPEN** | Nothing |
| `CONFIRMED` / `PREPPING` / `CHECKED_OUT` | **FINANCE_LOCKED** | Money fields (`FINANCIALS_LOCKED` without an open unlock session) |
| `ON_SITE` / `RETURNED` | **JUSTIFY** | Above, plus structural mutations need a confirm + written justification |
| `COMPLETED` / `INVOICED` | **HARD_LOCKED** | Everything — no per-edit path, only a FULL unlock session |
| `CANCELLED` | OPEN | Ungated (open question — see FEATUREDOCS/62) |

Phase C (#988) makes the resolver take the project's quote state as a second
input (`resolveLockTier({ status, quoteState })`), so a sent quote raises the
tier without any gate site changing. Not built yet.

### Acceptance gate on CONFIRMED (#986 — see FEATUREDOCS/66)

A project may not advance to `CONFIRMED` until one of its quote revisions is
`ACCEPTED`. Confirming a job whose price the client never agreed to is the
failure the revision model exists to prevent.

Org admins/owners and the project's assigned PMs override with a bounded
justification (≥10 chars, ≤1000 — `requireJustification` in
`convex/lib/projectLocks.ts`, the same audience and bounds as #792's hard-lock
revert). The justification lands on the `STATUS_CHANGE` audit row's `metadata`.

Only an actual transition INTO `CONFIRMED` is gated — re-saving an
already-confirmed project never re-prompts. A **re-crossing** (revert to
`PREPPING`, then back) IS gated again, matching `crossesIntoSnapshotStatus`'s
own re-crossing rule: pricing may have moved while the project was reverted.

## Project revisions (`projects.revision`)

The single version counter shared by the project, its quote and its snapshot
(#986 — full model in [FEATUREDOCS/66](./66-finance-quotes-invoices-xero.md)):

```
projects.revision : number         ← the authority (starts at 1 on create)
  quotes.version  = the revision it was cut from   (one quote row per revision)
  projectSnapshots.revision                        (frozen entity state for that revision)
```

Project v2 == Quote v2 == the snapshot taken at v2. There is deliberately no
second counter (R-3.1).

**Server-owned.** Written ONLY by `createNative` (seeded to 1 — and by both
service-token create paths, including the WooCommerce order → project flow) and
`quotesWrites.newVersionNative`. It is stripped from every generic client patch
alongside `PROJECT_MONEY_ANCHORS` (`PROJECT_SERVER_OWNED` in
`convex/projectWrites.ts`) and can't be cleared: a client-settable revision
would let a browser caller renumber, skip or rewind versions, orphaning the
quote rows keyed to those numbers.

**Templates carry no revision** — they are never quoted, and a project created
from one starts its own count at 1 rather than inheriting a number. Absent reads
as 1 via `projectRevision()` (`convex/lib/quoteState.ts`), so pre-#986 documents
and any row the backfill hasn't reached behave as v1.

### `projects.liveRevision` — split from the allocator (#1080/#1085)

`projects.revision` above is now purely the ALLOCATOR (the highest version
number ever handed out); `projects.liveRevision` (NEW) is the pointer at the
version currently projected onto the live tables — same server-owned treatment,
coalesced via `projectLiveRevision()`. Phase 1 (this backlog item) never
decouples the two — every mutation that bumps one bumps the other in lockstep
— only a later promote can point `liveRevision` at an older number than
`revision`. Full model, the new `saveVersionNative` "Save version" verb and the
resulting one-live-DRAFT invariant: see
[FEATUREDOCS/66](./66-finance-quotes-invoices-xero.md#projectsliverevision--the-pointer-split-from-the-allocator-10801085)
and [`docs/designs/project-version-switching.md`](../docs/designs/project-version-switching.md).
No UI ships in this phase.

## Project Hierarchy
```
Project
  → ProjectCategory (top-level organiser: "RF", "IEM", "PA")
      → ProjectGroup (billable unit: title, description, qty, price)
          → ProjectLineItem (equipment tracking only, not on quote)
      → ProjectLineItem (standalone, appears as its own line item)
  → ProjectLineItem (uncategorized)
  → ProjectService (direct cost roll-up)
  → CrewAssignment (direct cost roll-up)
  → ProjectManager (multi-PM via join table)
```

## Job edit sheet (UX Phase 9, D22)

`/projects/[id]/edit` is a redirect to `?edit=1` on the record. `JobEditSheet`
(`src/components/projects/job-edit-sheet.tsx`, hosted once by the job page, built
on `FormSheet`) opens from the header `Edit`, the readiness fixes and the
Overview `Edit` links; it renders the shared `ProjectFields`
(`project-fields.tsx`, the ONE field list in `projectSchema` order, also used by
the wizard) with Job · Where · Money sections (no Money for a template).
- **Status is not a field.** It moves only through the header stepper, which runs
  the accepted-quote, blocking-discussion and confirm-impact checks. (The update
  mutation still accepts `status` for API callers; closing that is a contract
  change, deferred.)
- **Save sends only the changed fields** (`buildProjectUpdate` with `before`,
  `src/lib/project-edit-patch.ts`), so a pricing-locked job never has an
  untouched `discountPercent`/`taxRate` in the payload (the old full payload made
  every save fail on a locked job). `Save changes` is disabled until something
  changed; the footer names what.
- **D25:** moving the rental dates carries a set project window by the same
  calendar-day offset (`shiftWindowWithRental`, `src/lib/project-form-dates.ts`);
  a blank window stays blank.
- The #1227 date-move gate runs only when the gear window moved and the status is
  Confirmed or later (`DateMoveImpactDialog` over the sheet, fails open).
- The save toast has **no Undo yet**: an exact one needs `fieldEditUndo` and a
  money-safe audit snapshot (the activity log redacts money by field diff; a
  `details.fieldEdit` blob would carry the discount unredacted). Tracked for the
  Phase 9 follow-up.

## New job wizard (`src/components/projects/new-job/`, UX Phase 9)

`/projects/new` → `<NewJobWizard />`: three steps as words, **Who and when · What n ·
Review** (no Site step, no helper rail). Step one is the shared `ProjectFields` (job +
schedule): Name · Job code, Client · Contact, a collapsed `Rental dates` field that opens the inline calendar and presets,
the job window as a `same as rental · Change` word (start/end date and time, `Reset to rental`), Type · Job manager(s), Tags;
Description, Site and Discount are folded under `Site, description and discount ▾` (`ProjectFields` sections
`detail` / `where` / `money`; the edit sheet shows `detail` with Job). A dates-and-availability
line sits under the rental dates (`projects.windowOverlap`: other jobs whose gear
window overlaps, plus busy-day dots on the calendar via `RangeCalendar`'s optional
`busyDays`; the gear line reads the draft's own lines).
- **Draft (D24).** The job row is written the first time it has a valid name
  (`useJobDraft`): an ordinary Enquiry through the normal create, the number allocated
  in that mutation when the org auto-numbers, then kept in step with diff updates
  (debounced, single-flight). `Create job` finishes the same row (a Quoting start goes
  through the normal status path); `Create as enquiry` finishes from step one. An
  abandoned wizard is just an empty Enquiry. `Discard draft…` (page ⋯, confirm) cancels
  then deletes it (delete needs `project:delete`; without it the draft is only
  cancelled); its Undo exists only for a draft with no lines.
- **What** is the Equipment tab's own `EquipmentAddBar` and write path pointed at the
  draft (plus a `Groups` kind: a saved group template applies through `groupTemplatesWrites.applyNative`, a typed name
  creates an empty group with an exact Undo), and the draft's lines under their category heads with counts and groups as
  nested heads (`wizard-sections.ts`; qty inline, price, `short n` / `unpriced`, ⋯, bulk `Sub-hire n short` (the Schedule's
  batch cover dialog on the draft) and `Remove n`, a `n lines · Totals $X · priced for n days` footer, the total being
  the server's own subtotal). Sub-hire, custom and sale add in place through the Equipment tab's own
  `UnifiedAddDialog` / `SubHireOrderDialog` pointed at the draft (the same writes). Review prints the managers by name, the job
  window formatted, the contact in the Job row, the site contact with its phone, an `n unpriced` word, `Starts as ● Quoting ▾`
  (a dot-word menu), a `Creates` line and the status note. The page ⋯ is there from the first paint (`Manage templates…`,
  `New template…`, then `Discard draft…` once a draft exists).
- `?clientId=` pre-picks the client; an org switch resets the wizard (the draft is left).
- The e2e harness drives it with Next, Next, Create job.

## Templates (UX Phase 9, D23)

There is no templates page and no separate template wizard. `/projects/templates` redirects to
`/projects?templates=1` and `/projects/templates/new` to `?templates=new`; `projects/layout.tsx` hosts
`TemplatesHost`, so the same dialog opens over any `/projects/*` page (nav row, palette, the Jobs ⋯,
the wizard's own menu).
- **`Manage templates…`** (`templates/manage-templates-dialog.tsx`): always-on checkboxes with shift
  range, a row ⋯ built by `buildTemplateRowActions` (`Use for a new job` → `/projects/new?template=<id>`,
  `Edit template…` → the job edit sheet opened over the dialog (`JobEditSheetOpen`), `Delete…` red), a bulk `Delete n`. Each
  action is absent without its permission (`project:create` / `update` / `delete`). Data:
  `projects.listTemplates` (newest updated first, capped AFTER the filter with `truncated`, gear line
  counts, sell-side only). Usage isn't stored, so the picker is "recently updated".
- **Delete ARCHIVES** (status `CANCELLED` on the template row, no schema change) with an exact Undo:
  `projectTemplateWrites.archiveTemplatesNative` returns each forward audit id and
  `unarchiveTemplatesNative` takes ids only and reads them (`fieldEditUndo`: author, 10-minute server
  window, once, every field still as left, all-or-nothing). The **Archived** word lists archived
  templates, where `Delete forever…` (bulk asks for the typed word) is the real delete
  (`deleteTemplateNative`, which refuses a template that is not archived). No Undo for that.
- **`Start from template ▾`** on wizard step one (`new-job/start-from-template.tsx`): the five most
  recently updated, `Start from scratch` once one is set, `Manage templates…`, `New template…`. A pick
  applies onto the draft with `applyTemplateNative` (the same copy `duplicateNative` runs,
  `duplicateCore`): gear, categories, groups, managers, and type / tags / description / discount only
  where the draft has none; dates are not copied; it refuses a draft that already has gear, a
  non-draft, another org's or an archived template. A pick before the job is named waits and applies
  when the draft exists. Its Undo (`undoApplyTemplateNative`, ids only) removes exactly what the apply
  made and refuses if any of it was edited since; `Start from scratch` is that same Undo.
- **`New template…`** (`templates/new-template-sheet.tsx`): the shared `ProjectFields` job block in a
  `FormSheet` (name, type, tags, description, client, managers; no code, discount or dates); it creates
  the template through the ordinary create and opens its page, where gear is added.
- **Restore** (Archived tab, row ⋯ and bulk `Restore n`): `restoreTemplatesNative` returns an archived
  template to a live Enquiry. Gated like archive (`project:delete`), no confirm, and its own exact Undo
  (`unrestoreTemplatesNative`, ids only; both Undos share one helper over `fieldEditUndo`). A live template in
  the list is skipped. The bulk bar sits INSIDE the dialog (`BulkBar inDialog`, sticky, no body portal): a Radix
  modal sets `pointer-events: none` on `<body>`, so a portaled bar would swallow every click on a phone.
- **The wizard form adopts what an apply writes.** `applyTemplateNative` returns the scalars it filled
  (`applied`) and what the draft had (`previous`); the Undo returns `restored`. `useJobDraft.adopt` puts them in
  the form AND the saved baseline, so the next autosave diff never sends a stale form value over them (and the
  Undo, which checks the draft is as the apply left it, keeps working).

## Job fields

- **Project code is required.** In the wizard the draft allocates it (see above); the field is blank
  until then, or typed by the org that numbers its own jobs.
- **Schedule — two windows (WS2 #941).** Two `RangeCalendar` blocks
  (`src/components/ui/range-calendar.tsx`, a custom date-fns range calendar — no
  external calendar dep): **Rental** (the chargeable window, `rentalStartDate`/
  `rentalEndDate` — duration preset chips: 1 day / 2 days / Weekend / 1 week) and
  **Project** (the gear-committed window, `projectStartDate`/`projectEndDate`).
  Project is **blank by default** with "(same as rental)" ghost text — it stays
  genuinely unset in the form/DB unless the user explicitly diverges it (an
  earlier load-in, a later strike); there is no auto-copy from the rental range
  (R-3.1 — a duplicated-but-in-sync value is still a defect). Per-window
  start/end times live in an optional "Project window" fine-tune accordion
  (`projectStartTime`/`projectEndTime`). A **soft (non-blocking)** hint appears
  when the project window doesn't fully contain the rental window
  (`projectStart > rentalStart` or `projectEnd < rentalEnd`) — shown inline,
  never registered as a form error, so it can't block Continue/submit. The
  legacy `loadInDate`/`loadOutDate`/`eventStartDate`/`eventEndDate` fields are
  **DEPRECATED** — the wizard reads them (pre-migration projects) but never
  writes them. See [11-availability.md](./11-availability.md) for the full
  two-window design and `getProjectWindow`.

### Edit-sheet Undo (UX Phase 9 follow-up)

The edit sheet's Save toast offers **Undo**, backed by the exact, guarded
`projectEditUndo.undoUpdateNative` (ids only: project + the save's `auditId`). `updateNative` writes ONE audit
row carrying `details.fieldEdit` (before/after of only the changed fields, `lib/fieldEditUndo.ts`); the Undo
reads that back and refuses as a whole, changing nothing, unless the caller is the author, it is inside the
10-minute server-clock window, it has not already been undone, every changed field still holds what the save
left (`CHANGED_SINCE`), and a restored locked money field (`discountPercent`/`taxRate`) is not on a
pricing-locked job. Restoring a recalc input recalculates in the same transaction. It restores ONLY fields
the edit sheet may write: `updateNative` is also reachable directly, so a snapshot holding `status`, `packerUserId`
or any server-owned field (`PROJECT_UPDATE_IMMUTABLE`) is refused (`NOT_UNDOABLE`), never raw-patched past
`transitionProjectStatus`; a restored `clientId` / `locationId` / `clientContactId` is re-checked against the org. The sheet offers no Undo
when the manager set changed in the same Save (a separate write the Undo does not cover). The activity readers
redact `details.fieldEdit` by field name with the same lists as `details.changes` (`lib/activityPay.ts`).

### Discount default cascade (QW-4 / #953)

`Client.defaultDiscount` (`convex/schema.ts`) is a per-client default discount
percentage, set on the client record (`client-sheet.tsx`, `src/lib/client-fields.ts`).
It snapshots onto `Project.discountPercent` **at project-create time only**:

- **Server-authoritative (R-9.3).** `projectWrites.createNative` resolves it
  in-mutation: when the caller doesn't pass an explicit `discountPercent` AND the
  project has a `clientId`, it org-checked-reads the client row and stamps
  `client.defaultDiscount` (when set) onto the new project. `== null` (not a
  truthy/falsy check) decides "not provided" — an explicit `0`% discount from the
  caller always wins over the client default, never gets silently overwritten by
  it (see the `== null` auto-pricing comment in `convex/lineItemWrites.ts` for the
  same lesson applied elsewhere). This is the only place the cascade fires;
  `updateNative` has no equivalent — reassigning a project's client later does
  **not** retroactively recompute its discount.
- **WooCommerce order assembly** builds projects directly (not through
  `createNative` — see FEATUREDOCS/35 §"Order Processing" step 5), so it seeds the
  same cascade independently via `resolveWooDiscountPercent` (canonical copy in
  `src/lib/woocommerce-utils.ts`, a verbatim-copied twin in
  `convex/wooCommerceActions.ts` since Convex functions can't import from `src/`).
- **Wizard UX** (`project-wizard.tsx`, Basics step, next to the Client picker) is a
  convenience layer only — the server snapshot above is authoritative regardless
  of what the browser sends. Selecting a client prefills Discount (%) from
  `client.defaultDiscount` with a "from client default" hint; the field stays
  freely editable. Switching clients before submitting re-prefills, but **only**
  while the user hasn't touched the field themselves (`discountTouchedRef`) —
  once they type a value (including an explicit `0`), their choice sticks through
  further client changes. Opening an existing project for edit never re-prefills
  from the client's *current* default over whatever discount was actually saved
  (`prefilledDiscountForClientId` seeds from the project's original `clientId`, so
  the effect only fires on an actual client *change*, not on mount).

## Project Managers
- **Manager picker permissions (#727).** The wizard's "Project manager(s)" field
  (basics step) loads options via `getOrgMembers()`, which requires
  `orgMembers:read` — the `member` role was granted this (`fix(rbac): grant
  member role read-only access to orgMembers`) so it no longer 403s for
  `member`-role users creating projects. `useServerQuery`'s `error` is destructured
  and surfaced through `Field`'s `error` prop (not just `data`), so any future
  permission regression (or a real network failure) renders a visible "Couldn't
  load org members" message instead of silently resolving to an empty picker
  indistinguishable from "this org has no other members".
- **Who may set a job's managers: `project:update`.** `projectManagersWrites.{add,remove,set}Native`
  gate on `project:update`, the same permission as the Jobs list's bulk `Assign PM…`
  (`projectPmBulkWrites.assignManagerManyNative`): one rule for one write. They used to ask for
  `project:manage`, an action no built-in role holds, so only the owner bypass passed and every
  admin / manager / member got "Forbidden: insufficient permissions" picking a PM in the wizard
  (the draft's manager save) or on the job. A viewer is still refused.
- Multi-PM support via `ProjectManager` join table (replaces old single `projectManagerId`)
- Managed on the project detail page sidebar via `ProjectManagersPanel`
- Add/remove PMs via browser-direct mutations `addNative` / `removeNative` in
  `convex/projectManagersWrites.ts`, called via `src/hooks/use-project-managers-writes.ts`
  (the old `src/server/project-managers.ts` server actions are gone)
- PMs shown as avatar row in project header

## Financial Calculations (`recalculateProjectTotals()`)
```
equipmentRevenue = SUM(group.price × group.quantity) + SUM(standalone.lineTotal)
serviceCostTotal = SUM(service.costTotal) where status != CANCELLED
labourCostTotal = SUM(assignment.estimatedCost) where assignment.serviceId IS NULL

saleRevenue = SUM(standalone SALE line.lineTotal)          -- WS11 #950
saleCostTotal = SUM(SALE line COGS) where status != CANCELLED and not optional  -- WS11 #950

subtotal = equipmentRevenue + serviceRevenue + saleRevenue
discountAmount = subtotal × discountPercent / 100
taxRate = project.taxRate ?? org.defaultTaxRate ?? 0
taxableAmount = subtotal - discountAmount
taxAmount = taxableAmount × taxRate / 100
total = taxableAmount + taxAmount

margin = taxableAmount - (serviceCostTotal + labourCostTotal + subHireCostTotal + saleCostTotal)   -- EX GST
marginPercent = margin / taxableAmount × 100
-- UX Phase 10 fix: this used `total` (which includes tax), so "Margin ex GST" overstated the margin by the GST.
-- One definition: `marginExGst()` in convex/lib/recalc.ts (the operational P&L uses the same base).
```

### Tax Rate Cascade
- Per-project `taxRate` (Decimal, nullable) takes priority
- Falls back to `Organization.defaultTaxRate` (configurable in Settings)
- Falls back to **0** — no hardcoded rate (#1088). An org with neither value
  set produces zero tax, never an invented Australian GST rate. This is
  deliberate: the US ships with no default tax rate by design (there is no
  national rate — see `docs/designs/multi-tenant-and-international.md` §3.4),
  so a US org is exactly the case that used to reach this fallback.

### Derived Billing Weeks/Days + Best-Price Capping (#943)
> **Correction to earlier drafts of this doc:** a "Billing Weeks/Days Pricing"
> feature (`Project.billingWeeks`/`billingDays` + a `ProjectGroup` override,
> formula `(weeklyRate × weeks + dailyRate × days) × quantity`) was documented
> here as the shipped "Primary Model". It never actually shipped in the
> running system — Prisma migration `20260326000000` added the columns,
> migration `20260617000000` dropped them again five days later ("removed in
> favour of simple auto-pricing"), and the fields never reached Convex,
> Zod, or any TS in between. The doc was simply never updated to match. A
> separate `Project.defaultRentalPeriod`/`defaultRentalQuantity` +
> `ProjectGroup.rentalPeriod`/`rentalQuantity` "legacy fallback" pair *did*
> ship and *was* the live pricing path — but nothing in the UI ever wrote
> `rentalPeriod`/`rentalQuantity` on a group either, so in practice every
> line priced at `dailyRate × qty × 1`. #943 replaces both retired
> mechanisms with the derived system below — deliberately restoring the
> *spirit* of the original weeks/days design doc, in a derived (not
> hand-entered) form, plus best-price capping.

Pure module: `src/lib/billing-derivation.ts`, byte-parity-ported to
`convex/lib/billing-derivation.ts` for code that runs inside a Convex
mutation (pinned equal by `convex/lib/billing-derivation.test.ts`). This is
the SINGLE canonical implementation — it replaced three independently
hand-duplicated copies of the "suggested group price" formula.

**Chargeable days.** `inclusiveCalendarDays(rentalStartDate, rentalEndDate)`
— calendar days, inclusive (Fri→Mon = 4 days). Either date missing → 1 day
(matches the pre-existing `duration` field's default).

**Best-price capping.** For a model with both `dailyRate` and `weeklyRate`:
```
weeks = floor(chargeableDays / 7)
remainderDays = chargeableDays % 7
uncapped = weeks × weeklyRate + remainderDays × dailyRate
capped   = (weeks + 1) × weeklyRate
perUnitCharge = min(uncapped, capped)   // capped only ever wins when remainderDays > 0
```
E.g. 6 days at $20/day vs $100/week: 6×$20=$120 > 1×$100, so it's billed as
"1 wk (capped)" for $100. A daily-only model (no `weeklyRate`) just bills
`chargeableDays × dailyRate`, never capped.

**Auto-priced line storage (the de-risked shape).** `lineTotal = unitPrice ×
quantity × duration` is UNCHANGED — every consumer of that formula (three
byte-parity copies: `convex/lib/lineTotal.ts`, the inline copy in
`convex/lineItemWrites.ts`, `src/hooks/use-native-line-item-writes.ts`) is
untouched. An auto-priced line instead stores:
- `unitPrice = perUnitCharge` (the capped blended charge, above)
- `duration = 1` (always — the blended charge already bakes in the whole
  chargeable window)
- `priceBreakdown = JSON.stringify({ weeks, days, weeklyRate, dailyRate, capped })`
  — the previously-dead `projectLineItems.priceBreakdown` field, now
  populated. Rendered in the UI/PDFs as e.g. `"2 wk @ $150.00 + 3 d @ $30.00"`
  or `"charged as 1 wk (capped)"` (`formatPriceBreakdown`). On the quote /
  invoice only when the org opts in (`documents.showPriceBreakdownOnDocs`,
  FEATUREDOCS/13).

Auto-pricing triggers in `addLineItemSmartNative` on ANY model-backed line
with no manual `unitPrice` set — the old auto-pricing only fired for
`pricingType === "PER_DAY"`, so a `PER_WEEK` line silently never auto-priced;
that gate is gone (the derivation itself picks the tier from the rates
available, so `pricingType` no longer matters to auto-pricing).

**Project-level billing summary.** A read-only "billed as 1 week 2 days" label (`billingSummaryLabel`: words, a zero part left out, never `0 wk 2 d`) in
the Financials tab (`BillingSummaryRow`), computed by `deriveBillingSummary`
— plain `floor`/`%` split of `inclusiveCalendarDays`, no capping (capping is
a per-line PRICING concept, not a project-wide date-range label). Overridable
via `Project.billingWeeksOverride`/`billingDaysOverride` (absent = derived;
present = the manual override, shown with an "edited" badge). Edited from a
small dialog that calls `projectWrites.updateNative`'s generic set/clear
directly (no full project-form round-trip needed for a two-field patch).
Per-group overrides are explicitly out of scope.

**Stale-price flow.** A rental-date edit NEVER silently reprices anything.
`lineItemWrites.projectPricingStaleness` (query) compares every auto-priced
line's STORED `priceBreakdown` against what the CURRENT project dates would
derive (`isBreakdownStale`); a non-zero count surfaces a warn banner
(`StalePricingBanner`) that says what happened in the job's words —
`2 lines are priced for 1 day, but this job is 2 days.` + `Reprice for 2 days`
(the query also returns `jobLength` and, when every stale line agrees,
`pricedLength`). A job priced before it had dates was priced for 1 day, so the
old "rates derived from old dates" was often untrue.
`lineItemWrites.recalcAutoPricedLinesNative` (mutation) — the only thing that
ever recomputes — runs exclusively from that banner's "Recalculate" click,
recomputing every eligible line (model-backed, has a stored `priceBreakdown`,
NOT `priceOverridden`, and still on its derived price: `priceStillDerived`,
`unitPrice === breakdownCharge(stored)` — a price typed by hand keeps its old
breakdown, and Recalculate once reset a typed $120 to the model's $0 rate) and
every affected group's `suggestedPrice`, then
`recalcProjectTotals`. A manually overridden line's price (`priceOverridden:
true`) is never touched by the recalc, mirroring how the derived billing
summary itself is never touched once overridden.

**Allocation.** `convex/lib/allocation.ts`'s weekly-vs-daily rate-scale
choice (`AllocationInput.billingWeeks`) now reads the project's derived (or
overridden) `billingWeeks` via `deriveBillingSummary`, replacing the retired
`rentalPeriod: "DAILY" | "WEEKLY"` string field — `billingWeeks > 0` selects
the same weekly-scale behaviour `rentalPeriod === "WEEKLY"` used to.

### Finance soft-lock (#957 — see FEATUREDOCS/62-project-lifecycle-locks.md)
Once a project is FINANCE_LOCKED+ (CONFIRMED and later), the fields that feed the
formula above — `taxRate`/`discountPercent` on the project,
`price`/`discount`/`rentalPeriod`/`rentalQuantity` on a group,
`unitPrice`/`discount`/`duration` on a line item, a crew-less
service's `costTotal`, and crew assignment rate/hours overrides — are rejected
server-side (`FINANCIALS_LOCKED`) unless an unlock session is open. `recalcProjectTotals`
itself is never gated — it only ever reads these fields, never sets them, so
totals stay live on a locked project. New adds while locked default their price
to $0 instead of the normal autofill (an "Unpriced" badge marks them) — this is
server-enforced, not just a client suggestion.

**#940 (WS1 — finance model) update:** `depositPercent`/`depositPaid`/
`invoicedTotal` are OFF this list as of #940 — `depositPercent` moved to the
client payment profile (not a project field anymore); `depositPaid`/
`invoicedTotal` moved from "locked input" to recalc-OWNED (derived from the
project's ISSUED invoices, same treatment as `equipmentRevenue`/`total`/
`margin` — never client-writable at any lock tier, not just gated by one).
See [FEATUREDOCS/66-finance-quotes-invoices-xero.md](./66-finance-quotes-invoices-xero.md).

## Categories (`ProjectCategory`)
- Top-level organiser for equipment (e.g. "RF", "IEM", "PA")
- Sort order via `sortOrder` field, drag-and-drop reorderable
- Deleting a category orphans its groups and line items into the
  Uncategorized zone (FK is `ON DELETE SET NULL` for both
  `ProjectGroup.categoryId` and `ProjectLineItem.categoryId` — the
  group FK switched from CASCADE to SET NULL in v0.10.0.0 so deleting
  a category no longer destroys its groups along with every contained
  line item)
- Optional `subtitle` (max `CATEGORY_SUBTITLE_MAX`): a short muted line under the category's name on the Equipment tab
  and the quote / invoice. See [Equipment tab: text lines and category subtitles](#equipment-tab-text-lines-and-category-subtitles).
- Browser-direct mutations: `convex/projectCategoriesWrites.ts` (`createCategoryNative`,
  `updateCategoryNative`, `deleteCategoryNative`, `reorderCategoriesNative`) — the old
  `src/server/project-categories.ts` server actions are gone

## Groups (`ProjectGroup`) — The Billable Unit
- Groups are the billable units on quotes/invoices
- Fields: `title`, `description` (free-text for quote), `quantity`, `price`,
  `discount` (issue #883)
- `discount` is a **flat $ amount off `price × quantity`**, not per-unit —
  same subtraction shape as `ProjectLineItem.discount`, clamped at 0.
  Editable from `EditGroupDialog` or `PriceEditDialog`'s project branch (both
  share the `DiscountField` `$`/`%` toggle; `%` resolves to a flat dollar
  amount client-side before it reaches `updateGroupPriceNative` — the
  mutation never sees a percentage). Applied in
  `convex/lib/recalc.ts` (`groupRevenue`), `convex/lib/allocation.ts`
  (per-model revenue pool), and `src/lib/pdfme/structure-line-items.ts`
  (the synthetic group row's PDF total) — see
  [FEATUREDOCS/47](./47-cross-type-equipment-unification.md#structural--discount-unification-pass-issue-883)
  for the full plumbing list. There is no discount UI at group *creation*
  (`AddGroupToolbarDialog`) — same as `price`, which is also only set
  after creation via one of the two edit surfaces above.
- `discountMode` (`"$" | "%"`, issue #1012) records **how that discount was
  entered**, next to the resolved dollar amount. It is display-only — recalc,
  allocation and invoicing still read `discount` and nothing else — and exists
  so quote/invoice PDFs can print `-10%` instead of `-$100.00`
  ([FEATUREDOCS/13](./13-pdfs.md)). Absent on every pre-#1012 row and read as
  `"$"`, so no backfill was needed. It is written **only alongside the amount
  it describes**: `updateGroupPriceNative` drops a stale mode when the discount
  is zeroed, and the lifecycle-lock `defaultToZero` path clears both together.
  Both edit surfaces seed the toggle *and* the input from the stored mode on
  open (`discountEntryValue`), so reopening a 10% group shows "10 %" rather
  than silently rewriting it back to `$`. `LOCKED_GROUP_FIELDS` /
  `LOCKED_LINE_ITEM_FIELDS` include `discountMode` so a FINANCIAL-scope revert
  restores the entry shape with the amount.
- `categoryId` is **nullable since v0.10.0.0** — a group can live in
  the project's Uncategorized zone (mirrors `SubHireGroup.targetCategoryId`).
  The toolbar "Add Group" dialog and per-group Move dialog both offer
  Uncategorized as a destination. `createProjectGroup` scopes its
  `sortOrder` aggregate by `projectId` so each project's Uncategorized
  zone has its own sequence.
- **Moving a line item into an uncategorized-zone group:** the
  `MoveItemToGroupDialog` builds its target list from BOTH `categories[]`
  (categorized groups) AND a separate `uncategorizedGroups` prop
  (`native.uncategorizedProjectGroups`). Earlier it was only fed
  `categories[]`, so uncategorized-zone groups were never offered as move
  targets — and a project whose ONLY groups were uncategorized showed the
  false "no groups exist" empty state (read as "can't move into an empty /
  newly-created group"; the real discriminator was *uncategorized*, not
  *empty*). The submit path forwards `categoryId: null` for those targets,
  which `moveLineItemToGroup` / `moveLineItemsToGroup` already accept. Server
  side needs no change. Smoke test:
  `__tests__/move-item-to-group-dialog.smoke.test.tsx`.
- `suggestedPrice` auto-calculated from tracked assets' rates inside the group
- User can override `price` or accept the suggestion with one click
- Assets inside a group are for **tracking only** — never shown on quotes
- Groups only exist within a project, not as standalone library items

### Group Templates
- Save a group configuration as a reusable template (`GroupTemplate` + `GroupTemplateItem`)
- Apply a template when creating a new group (pre-fills line items from template)
- Template picker integrated in the inline "Add Group" form
- Reads: `convex/groupTemplates.ts`; browser-direct mutations:
  `convex/groupTemplatesWrites.ts` (`saveGroupAsTemplateNative`, `updateTemplateNative`,
  `deleteTemplateNative`, `applyNative`) — the old `src/server/group-templates.ts`
  server actions are gone
- Standalone management page at `/settings/group-templates` (linked from
  the Settings sidebar and reachable via `@grouptemplates` in cmd+K)
- Full integration-checklist coverage: `requirePermission(project, ...)` on
  all server actions, `logActivity` on every write, global search,
  page-commands entry, org export/import (`GroupTemplate` +
  `GroupTemplateItem`).
- Notifications: `// FEATUREDOCS/29: N/A — templates are static config
  with no time-based triggers (no expiry, no scheduled state changes)`.
- CSV: `// FEATUREDOCS/29: N/A — templates are hand-curated and small in
  number; bulk CSV import/export would add complexity without a real
  use case`.

### Suggested Price Calculation (`computeGroupSuggestedPrice()`)
Derived billing weeks/days + best-price capping (#943 — see above). Single
canonical implementation: `convex/lib/suggestedPrice.ts` (used from every
Convex call site — `lineItemWrites.ts`, `projectGroupsWrites.ts`,
`subHireLineGen.ts`) plus its src-side twin `src/lib/project-groups-pricing.ts`
(used from the Next.js server, outside a Convex mutation). This collapsed
what were THREE independently hand-duplicated copies of the formula pre-#943
(the two above, plus an inline loop in `groupTemplatesWrites.applyNative`).
```
chargeableDays = inclusiveCalendarDays(project.rentalStartDate, project.rentalEndDate)
For each line item in group (excluding kit children, custom items):
  { perUnitCharge } = computeBlendedCharge({ chargeableDays, dailyRate: model.dailyRate, weeklyRate: model.weeklyRate })
  total += perUnitCharge × item.quantity
```
The same `computeBlendedCharge` derivation auto-fills `unitPrice` on a single
line when it's added (`addLineItemSmartNative`) — `unitPrice = perUnitCharge`,
`duration = 1` (pinned — see "Derived Billing Weeks/Days" above),
`priceBreakdown` stores the weeks/days/capped detail.
- Recalculated when: items added/removed/merged into the group, or the
  project's rental dates change and the operator clicks "Recalculate" on the
  stale-price banner (never silently — see above). Group-level
  rentalPeriod/rentalQuantity overrides are retired; there is nothing left on
  the group ITSELF that can make its suggestedPrice stale.

## Line Items (`ProjectLineItem`)
- `categoryId` (nullable FK → ProjectCategory)
- `groupId` (nullable FK → ProjectGroup)
- Items in a group are for equipment tracking only
- Standalone items (no groupId) appear as their own line items on quotes

### Line Item Types
- **EQUIPMENT**: Links to `modelId`, optionally `assetId`, `bulkAssetId`, or `kitId`
- **SERVICE / LABOUR / TRANSPORT / MISC**: No asset link, just description + pricing
- **TEXT** (a text line): the operator's own words between the gear (`Stage left`, `Rigged by our crew`), never priced,
  counted or booked. Test it only with `isTextLine` (`convex/lib/textLine.ts`), never `type === "TEXT"`. See
  [Equipment tab: text lines and category subtitles](#equipment-tab-text-lines-and-category-subtitles).
- **Custom Items** (`isCustomItem: true`, type stays `EQUIPMENT`): Free-text items with no inventory reference. Set via "Custom Item" button in equipment tab. The `description` field serves as the display name. Shown with a muted "Custom" badge. Skips all availability checks and merge logic. Appears on all documents and in warehouse views.

### Custom Items
Custom items are ad-hoc line items for gear not in the system — borrowed equipment, client-supplied items, one-off rentals tracked informally. They live as regular `ProjectLineItem` records with `isCustomItem: true` and no `modelId`/`assetId`/`bulkAssetId` link.

**Behavior:**
- Created via the browser-direct `addCustomNative` mutation in `convex/lineItemWrites.ts`
  (the old `addCustomLineItem()` server action in `src/server/line-items.ts` is gone —
  that file now only holds reads: `checkAvailability`, `lookupAssetByTag`,
  `checkKitAvailability`, `recalculateProjectTotals`, `checkAvailabilityBatch`)
- Validated by `customLineItemSchema` in `src/lib/validations/line-item.ts`
- Display name: `description` field (already used as fallback across all rendering paths)
- `computeOverbookedStatus` skips custom items (filters on `li.modelId !== null`)
- Never merged with other items (merge logic requires `modelId`)
- Appear in warehouse (pick/prep, deploy, return tabs) — checked out/in via button, no scan
- Appear on all PDFs (`getProjectForDocument` fetches all non-cancelled items regardless of type)
- Appear on pull sheet (`getProjectPullSheet` filters `type: "EQUIPMENT"`)
- A custom item inside a project group counts as an **extra** on top of the group's bundle price — it is not absorbed into the group total and no longer vanishes from the project total.

**Distinction from sub-hires:** Sub-hires represent formally ordered gear from a supplier with a structured order workflow. Custom items are anonymous ad-hoc entries with no supplier and no order tracking.

### The Edit Item dialog
The "Edit" pencil's `EditLineItemDialog` (`edit-line-item-dialog.tsx`) edits
description, quantity, unit price, discount, an advanced tax-rate override,
Xero coding (when linked), placement (category/group), notes, and the optional
flag — plus, for an equipment line whose model/asset has accessories
configured, an **Accessories** section for choosing what ships with that line
on this job (issue #794 — see
[FEATUREDOCS/48](./48-child-assets-accessories.md#per-line-accessory-selection-accessoryplan--issue-794)
for the picker, its eligibility rules, and why the plan saves as its own write
sequenced after the line patch).

Three of those are separate writes fired alongside the main line patch, not
fields on it: placement (`onMove` → `groupWrites.moveLineItem`), the accessory
plan (`onAccessoryPlanChange` → `lineItemWrites.updateAccessoryPlan`), and the
patch itself. Each fires only when its own value actually changed.

### Inline editing (equipment table)
Unit price, discount, quantity, description, and notes are editable directly
in the equipment table row — click the cell, type, then blur (click away or
Tab) or press Enter to save; Escape reverts without saving. This is a second
entry point onto the *same* write as the "Edit" pencil's
`EditLineItemDialog`, not a parallel path: `line-item-inline-cells.tsx`'s
cell components call `equipment-tab.tsx`'s `handleInlineLineItemUpdate`,
which layers the one changed field onto `buildLineItemFormDefaults(item)` and
resolves it via `computeEditLineItemPayload` — the identical helper
`EditLineItemDialog`'s `handleSave` calls for a full-form save (both now live
in `src/lib/line-item-edit-payload.ts`, R-3.1). The resulting payload goes
through the same `updateLineItemMut` mutation function (a second
`useServerMutation` instance, `updateLineItemInlineMut`, shares the identical
`mutationFn` but skips the dialog-close/success-toast side effects — the
row's own `justChanged` flash on `updatedAt` change is feedback enough for a
single-cell save).

- **Description** is only inline-editable when the row has no `modelId` —
  a model-backed row always displays `model.name` regardless of
  `description` (the same read-fallback the dialog's field seeds from), so
  inline-editing it for an equipment line would visibly do nothing on save.
  Custom/service/labour/transport/misc items (no model) are always editable.
- **Discount** reuses `resolveDiscountAmount`/`discountEntryValue` from
  `src/lib/discount-mode.ts` exactly like the dialog's `DiscountField` — the
  inline editor is a number input plus the same `$`/`%` toggle, seeded from
  the stored `discount`/`discountMode` pair. An empty discount renders a
  hover-revealed "+ Discount" affordance instead of a $0 line, matching the
  row's other hover-revealed actions.
- **Quantity** (`InlineEditableQuantity`) reproduces `EditLineItemDialog`'s
  overbook check, just reactively instead of proactively: no per-row
  availability query is pre-fetched (no `rentalStartDate`/`rentalEndDate`
  threaded into `LineItemRow` at all) — the cell attempts the save with
  `allowOverbook: false`, and `patchNative`'s own re-check is the single
  source of truth. On a quantity *increase* past availability, the server
  throws `ConvexError({ code: "INSUFFICIENT_STOCK", message, hint })`; the
  cell catches exactly that code, shows the server's own message plus a
  "Cancel" / "Overbook anyway" pair inline, and only resends with
  `allowOverbook: true` on confirm. `updateLineItemInlineMut`'s `onError`
  skips its normal toast for this one code (the inline confirm handles it)
  but still toasts every other error. Quantity is a *structural* field
  (`LOCKED_LINE_ITEM_FIELDS` doesn't include it), so the cell isn't wrapped in
  `<LockedField>` — same JUSTIFY-tier/toast treatment as description/notes.
- **Price/discount lock**: wrapped in the same `<LockedField>` the dialog uses
  for money fields — when the project's financials are locked
  (`moneyLocked`, FEATUREDOCS/62), the cells render read-only with the same
  tooltip + "Manage unlock" exit, never bypassing the lock client-side.
  Description/notes are the *structural* gate instead (`assertLifecycleGuard`
  `kind: "structural"`) — same as editing them via the dialog today, a
  JUSTIFY-tier project without an open session surfaces the server's
  `JUSTIFICATION_REQUIRED` error as a toast (no inline justification prompt
  yet, matching the dialog's current behaviour).
- **Sub-hire group children** get all five cells too (added after the initial
  pass, which excluded them), routed through a different mutation entirely —
  see FEATUREDOCS/39-sub-hires.md's own "Inline editing" section for why
  `patchNative` isn't safe for these rows and what routes there instead.
  Quantity is the one field with no overbook concept for these rows (no
  `INSUFFICIENT_STOCK` check server-side), so the confirm step simply never
  triggers.
- **Project groups** (`GroupRow`, not a line item) also get inline
  price/discount cells now, wired to the exact `updateGroupPriceNative` call
  `EditGroupDialog`/`PriceEditDialog`'s project branch already make — `price`
  is always-required/full-replace (the cell resends the current price when
  only discount changed); `discount`/`discountMode` are set-or-clear-when-
  provided (resend the current price, omit discount entirely, when only
  price changed). This mutation genuinely is `assertLifecycleGuard({kind:
  "financial"})`-gated server-side (unlike sub-hire groups' `updateGroup`),
  so `GroupRow`'s cells wrap in `<LockedField>` same as `LineItemRow`'s.
  Clearing the discount input resolves to `resolveDiscountAmount`'s
  `undefined` ("nothing to discount"), which the mutation reads as "leave
  untouched" rather than "clear to zero" — a pre-existing characteristic of
  `updateGroupPriceNative` shared with `EditGroupDialog`'s own save, not
  something introduced here.

## Project Detail Page Layout
UX Phase 7 (spec §6b, D92) replaced the hero card, the circular lifecycle
stepper, the lock chip, the amber lock strip, the `v4 · Live ▾` version pill, the
Comments button and the pill tab strip with ONE calm header (`DetailHeader`, the
primitive the warehouse job page also uses) and the underlined-word `TabStrip`.
The shell's breadcrumb trail (`PageMeta` → `buildTrail`) replaces the hero's own.
```
Hilton gala ● Confirmed 🔒                   [Advance to Prep] [Documents ▾] [Edit] [⋯]
#2341 · Hilton · 12 Nov – 14 Nov · 3 days                         (meta line)
━━━━ ━━━━ ━━━━ ▬▬▬▬ ──── ──── ──── ────   Enquiry … Completed     (progress line)
                                                    Set status ▾
[ quiet strip — only while viewing a non-live version ]
[ payment strip — only at AWAITING_PAYMENT ]

Overview  Equipment  Packing 36/44  Logistics  Finance  Tasks 9/14  Notes  Files 3  Versions 3
──────────                                                        (+ the tab's primary, desktop)
┌─── tab content ───────────────────────┐ ┌─── context sidebar (not on Overview) ─┐
```

- **`JobHeader`** (`src/components/projects/job-header.tsx`), on the pure builder
  `jobHeaderProps` (`src/lib/job-header.ts`):
  - title · status word (the shared `projectStatusLabels`; a template reads
    `Template`) · a small lock glyph while pricing is locked on the live version;
  - its menu says who locked it and what is read-only, offers `Unlock pricing`
    (only for the server's `canUnlockPricing` audience, with a confirm) and links
    to Finance;
  - Unlock's toast **Undo reverses exactly that unlock**: `undoUnlockPricingNative`
    restores the original who/when from the unlock's own audit row and refuses
    (`UNDO_STALE`) once anything re-locked or cleared the lock since;
  - meta line: number · type (`Dry hire`, … from `src/lib/project-type-labels.ts`,
    the Jobs list's map) · client link · rental dates and days (PMs are in Team / Who).
- **Actions:** one primary `Advance to {next}` (`project:update`, through the same
  `useConfirmStatusGate` → `updateStatusNative` path; on a phone it sits
  full-width under the progress line).
  - **`Documents ▾`:** Manifest, Pull slip, Delivery docket, Return sheet; Case,
    Kit and Loose item labels, whose lists load the first time the menu opens;
    Call sheet; Job timeline; then `Quote & invoice PDFs → Finance`. It never
    renders a sent quote or an issued invoice, which are stored bytes (#987).
  - **`Edit`** opens the job edit sheet in place (`?edit=1`, see "Job edit sheet").
  - **⋯:** Comments & discussion (with the live blocking count), Warehouse page,
    Runsheet, the `Version ▸` submenu (switch · New version from vN · Compare ·
    Manage versions… `V`), Duplicate job, Save as template, then Cancel job… or,
    when cancelled, Delete job…, last and red with its confirm.
  - A template has `Use template` and no Documents or ⋯.
- **Progress line** (`src/lib/job-lifecycle.ts`):
  - the 8 stages over 11 statuses, with a sub-label on two-status stages
    (`Quote · quoted`, `On site · out`);
  - `Set status ▾` under it, gated `project:update`, the server's own permission;
  - confetti fires on reaching Confirmed or Completed;
  - when cancelled, an off-pipeline notice replaces it with `Set status ▾` and
    `Delete job…`.
- **Lean sidebar** — only four sections: Schedule, Location, Team (client name link
  + `ProjectManagersPanel`), Activity (`ProjectActivityFeed`). It renders on every
  tab except Overview (#1063).

### Tabs (`src/lib/job-tabs.ts`)
- **Keys:** `overview · equipment · packing · labour · finance · tasks · notes ·
  files · versions`. Aliases: `work → tasks`, `logistics → labour`.
- **Availability:** a key is available only when the page supplies a panel for
  it, and a template never shows Packing, Finance or Versions. Anything else
  resolves to Overview.
- **Mounting:** only the active panel is mounted.
- **Counts** come from the tab owners through `src/components/projects/job-tab-sources.ts`,
  not the page: Tasks `done/total`, Files `n`, `Packing n/m` (Phase 8 fills
  `usePackingTabCount`) and `Versions n`.
- **Tab primary:** `JOB_TAB_PRIMARY` holds a tab's one primary for the right of the
  tab row on desktop (outline style; red only as a phone sticky bar).
- **Packing** and **Versions** are real tabs (UX Phase 8, FEATUREDOCS/83): `Packing n/m` is
  `packingCounts()`, `+ Add case` / `Save as new version` are the tab-row primaries, `V` and Manage
  versions… open `?tab=versions`, and Compare is a sheet / Make live one dialog (`VersionOverlays`).

### Equipment Tab
- Flat table layout (`table-layout: fixed` with `<colgroup>`) — no card chrome
- Categories as collapsible row headers with tinted background
- Groups as collapsible table rows with edit button + dropdown menu, showing qty/price columns
- Line items indented under their parent group, drag-and-drop reorderable
- Every row kind (categories, groups, sub-hire groups, line items) drags via
  `@dnd-kit` — one shared `DndContext` (`src/hooks/use-equipment-dnd.ts`)
  with a `SortableContext` per container (the category list; each
  category's mixed project+sub-hire group list; each group's/category's/
  Uncategorized's line items), not one flat context — `handleDragEnd`
  dispatches on the dragged sortable id's `cat-`/`grp-`/`shg-`/`li-` prefix
  to one of three pure resolver functions. No dedicated handle — press and
  hold anywhere on the row (one `PointerSensor` with a `{delay: 200,
  tolerance: 8}` activation constraint covers mouse, touch/long-press, AND
  pen alike); `KeyboardSensor` covers keyboard reordering. Dragging is gated
  on `project:manage_line_items` and disabled at `HARD_LOCKED`. See
  [47-cross-type-equipment-unification.md](./47-cross-type-equipment-unification.md#reordering-drag-and-drop)
  for the full architecture.
- Inline "Add Group" button in toolbar with template picker
- Uncategorized zone at the bottom holds orphan line items, orphan
  sub-hire groups, **and orphan project groups** (since v0.10.0.0) —
  fetched as `uncategorizedProjectGroups` from the composite
  `bundle` query in [`convex/equipmentTab.ts`](../convex/equipmentTab.ts)
  (the old `getUncategorizedProjectGroups` server action in
  `src/server/category-slots.ts` is gone)
- Line item edit dialog; separate "Move to category" and "Move to group" dialogs (split in v0.9.3.0 — see [47-cross-type-equipment-unification.md](./47-cross-type-equipment-unification.md))
- Category rename (inline) and delete with cascade warning

#### List · Client view (UX 2b)
Two view words head the tab: **List** (the default, everything above) and
**Client view**, kept in the URL as `?view=client`
(`useEquipmentViewParam`, `src/hooks/use-equipment-client-view.ts`). The
Client view is the quote as it prints, read-only: the quote's sections, a
rolled-up category's one price on its header, disclosed group members under
their group, the PDF's own cell text (`×qty · unit · discount`, total), the
`optional` / `priceHidden` glyphs, and the footer totals, under
`Client view · vN · as it prints`. No add bar, bulk bar, row menus or list ⋯.

It never decides what prints. `getEquipmentClientView`
(`src/server/equipment-client-view.ts`, `project:read`, Zod-parsed args,
org-checked project) runs the quote's own chain — `buildDocumentLineItemData`
→ `enrichDocumentLineItems` → `structureLineItems` (the quote layout's
collapse mode) + `buildBillableServiceRows` (itemised) →
`buildLineItemsTableModel(items, QUOTE_TABLE_CONFIG)` — and maps it with
`toClientViewSections` (`src/lib/equipment-client-view.ts`) to a slim DTO
with no cost, margin or asset fields. Totals follow the draft-preview rule:
on a viewed version, that version's computed money (`versionPreviewContext`,
the query the `preview=1` quote uses), else the project's stored anchors.
Overbooking is not computed (the quote prints no badges). The view re-reads
400 ms after the tab's reactive trees change, keeping the last result on
screen. Parity with the PDF is a gate:
`__tests__/equipment-client-view.parity{,-pdf}.test.tsx` on one fixture.
Deferred: a "Combine services" toggle (a send-time choice; the view prints
services itemised).

### Internal lines on the Equipment tab
Internal gear is stocked and prepped like any other line but never quoted or billed (`convex/lib/internalLine.ts` is the
one predicate; the writer is `lineItemInternalWrites.setInternalNative`). The tab only SHOWS and ASKS:
- **Derived, never stored client-side.** `equipment-tab-reconstruct.ts` builds ONE `buildInternalIndex` per bundle and stamps
  `internal` + `internalSource` (`line` / `group` / `category` / `parent`) on every line (children included) and group, and
  `internal` on a category. Renderers read the stamp, never `line.internal`.
- **Words.** An Internal row prints `Internal` (muted, `INTERNAL_LABEL`) in the Unit and Total cells and flags its source
  (`internalSourceLabel`: `Internal`, `Internal (from category|group|kit)`); it is never `Unpriced`.
  `isUnpricedLine` is false for it. The phone row sheet carries the same wording and the verb in its context slot.
- **Menus** (all absent-not-disabled): a gear row offers `Mark internal` when `canBeMarkedInternal` says so and
  `Make it billable` only when its OWN flag is the source; a group head offers them only when the group's own flag is the
  source (a group in an Internal category shows neither); a category head always offers one of the two. An Internal row has
  no `Make optional`, no `Charge as extra` (`canChargeAsExtra(line, { internal })`) and no price-reveal / disclosure verbs.
- **One write, one Undo.** Row, group, category, edit sheet and bulk edit all go through `useEquipmentLineCopyWrites().setInternal`
  (`setInternalNative`, exact `undoInternalNative` in the toast). Bulk edit sends Internal as its own argument, never inside
  `patchManyNative`. A locked job is NOT pre-empted: the server's `PRICING_LOCKED` message names the priced rows and is shown.
- **Totals.** Group / category subtotals and `n unpriced` exclude Internal rows; the footer adds `n internal` (a count, never money).
  Filter word `Internal` matches the derived verdict (inherited rows too).
- **Add.** The `+ Add` popover has an Internal checkbox (component state only, not URL or storage); the add, custom and edit
  forms share `optional-internal-fields.tsx` (Optional and Internal exclude each other; an inherited verdict is words, no box).
- **Cases.** A `Container` row made by packing (warehouse or Packing tab) arrives Internal, so it reads `Internal` instead of a
  dash and counts in `n internal`; `Make it billable` turns it off for good (FEATUREDOCS/83).

### Financials Tab
Moved out of the sidebar into its own non-template main-content tab (after
"Labour & logistics") to declutter the right rail. Contains `FinancialSummary`
+ `ProjectCostsPanel` + `ProjectFinancePanel`. The allGroups/pricing computation
that feeds `FinancialSummary` lives in the tab now (same logic as before).

`ProjectFinancePanel`'s quote half is the `<ProjectQuoteRail>` revision rail
(#986): one row per revision with send / recall / new-version / accept / decline.
Phase D (#989) promotes finance to its own top-level tab and retires this one —
until then the rail is the minimum surface for exercising the model, not the
designed layout.
- Total with margin bar (green > 40%, amber 20-40%, red < 20%)
- Equipment revenue, discount, tax breakdown
- Services + Labour costs section
- Pricing progress indicator ("3/8 groups priced" in amber)
- Expandable audit trail breakdown (per-group pricing)

### Project Summary Strip
- Inline metrics strip between header and tabs (not stat cards per DESIGN.md)
- 4 metrics: Equipment revenue, Services (cost + count), Crew (cost + count), Total
- Responsive: 4-column on desktop, 2x2 grid on mobile
- Uses existing financial data + `getProjectServicesSummary()` + `getProjectLabourCost()`

### Logistics Tab
> **Superseded by UX Phase 5a:** the tab is now **Logistics** (`LogisticsTab`,
> `src/components/projects/logistics/`), replacing `ServicesPanel` + `CrewPanel`. See
> [84-job-logistics.md](./84-job-logistics.md). The bullets below describe the pre-5a tab where
> they still apply to the service dialog / date model (the `ServiceDialog` is unchanged).

- Historic: single tab, single component `ServicesPanel` (issue #796) rendering the services
  timeline then a "Project crew" section that mounted `CrewPanel`
  (viewing/status/bulk/messaging/call-sheet for every assignment on the project).
- Timeline view: services grouped by date with SectionHeader overline pattern
- Service cards show StatusIndicator pills, crew avatar stack (3 max + overflow), inline crew cost
- "Generate Services" button auto-creates services from project dates + service templates
- "Import Services" button clones services from another project with date offset
- Empty state with calendar preset and contextual CTA
- FadeIn/StaggerList motion animations
- **Service date model**: only `BUMP_IN` / `BUMP_OUT` / `LABOUR` can span multiple
  days (`canBeMultiDay` in `services-panel.tsx`). For every other type `endDate`
  is forced to equal `date` in `buildServiceData()` (`server/project-services.ts`)
  and the single-day date input keeps `endDate` synced on change. Without this,
  editing only the start date left a stale `endDate` and silently turned a 1-day
  service into a 2-day span (also clamps `endDate` < `date`).

## Project Types (org-managed, Settings → Job types)
Every org starts with nine built-in types: `DRY_HIRE, WET_HIRE, INSTALLATION, TOUR, CORPORATE, THEATRE,
FESTIVAL, CONFERENCE, OTHER`. An org can **add**, **rename** and **remove** types at `/settings/job-types`.

- **One definition:** `convex/lib/jobTypes.ts` (`BUILTIN_JOB_TYPES`, `resolveJobTypes`, `jobTypeLabel`), pure so
  `src/` imports it (`src/lib/project-type-labels.ts` re-exports it). Never keep a second map of type labels.
- **Storage:** a job stores the type KEY in `projects.type` (now `v.string()`). The `jobTypes` table holds only
  what differs from the built-ins: a built-in key with a row = renamed and/or removed; any other key
  (`custom_<cuid>`) = a type the org added. Absent = the built-in default, so there is no seeding or backfill.
- **Rename** changes the label only: every job, template, paperwork rule and the WooCommerce default follow it.
- **Remove** archives (`archived: true`): the type leaves every picker, but a job or template that has it keeps
  it and still prints its label (the job's Type select shows it as `Name (removed)`). Restore puts it back. The
  last type in the list can't be removed (`LAST_JOB_TYPE`).
- **The write gate:** `assertJobTypeAssignable` (`convex/lib/jobTypesRead.ts`) in `projectWrites.createNative` /
  `updateNative` (so API/MCP and Mira too): the key must be in the org's list (`JOB_TYPE_UNKNOWN`), and a removed
  type may only stay on a job that already has it (`JOB_TYPE_REMOVED`). Copies (duplicate, template apply) keep the
  source's type. `jobTypePaperwork.setNative` checks the key is known; the WooCommerce save action checks its
  default the same way.
- **Writes** (`convex/jobTypes.ts`, `orgSettings:update`): `createNative` (Undo `undoCreateNative`: deletes the type
  only while it is exactly as added and nothing uses it: no job or template, no paperwork rule, not the
  WooCommerce default, else `IN_USE` / `CHANGED_SINCE`), `updateNative` (rename / remove / restore, Undo
  `undoUpdateNative` via `fieldEditUndo`). Read: `jobTypes.list` (`project` read), client hook `useJobTypes`.
- A NEW job starts on `Other`, or on the first type still in the list when `Other` was removed
  (`defaultJobTypeKey`, `useNewJobTypeDefault` in `project-fields.tsx`).

## Subhire
Line items with `isSubhire: true` and `supplierId` reference third-party equipment. `showSubhireOnDocs` controls visibility on client-facing PDFs.

## Kit & Prep-Kit Line Items
- Kit/prep-kit parent: `kitId` set, `isKitChild: false`
- Children: `isKitChild: true`, `parentLineItemId` pointing to parent
- Nested kits (kit inside prep-kit): child has its own `kitId` and `childLineItems`
- Queries must include 2 levels of `childLineItems` with `kit: true` for nested rendering
- See [Kits](./09-kits.md) and [Packing containers](./83-packing-containers.md)

## Project Services
Structured operational tasks attached to a project (deliveries, pickups, bump in/out, labour, misc).

### Service Types
`DELIVERY, PICKUP, CLIENT_PICKUP, CLIENT_DROPOFF, BUMP_IN, BUMP_OUT, LABOUR, MISC` (the client types: FEATUREDOCS/84)

### Service Status Flow
`PLANNED → CONFIRMED → IN_PROGRESS → COMPLETED` (any → `CANCELLED`)

### Key Behaviour
- Each service has its own date, time, address (for delivery/pickup), crew count, pricing
- `billableToClient` flag: when true, cost flows into project revenue instead of cost
- `costTotal` field for direct financial roll-up (no shadow line items) — **auto-calculated
  from the service's own crew once it has any** (see Crew Integration below); a
  crew-less service keeps a manually-typed value (e.g. vehicle/transport cost)
- `chargeRateOverride` / `crewChargeTotal` (WS10 #949) — the charge-side twin of
  `costTotal`: once a service has crew AND a charge rate resolves (per-service
  `chargeRateOverride` or the assigned crew role's `chargeRate`), `crewChargeTotal`
  auto-computes and feeds `lineTotal` UNLESS `unitPrice` is manually set (manual
  price always wins — see [31-crew-management.md](./31-crew-management.md) "Charge
  Cascade & Margin"). No manual price + no charge rate configured = `lineTotal`
  stays whatever it was (usually null) — margin UI hides rather than showing a
  fake reading.
- Services grouped by date in the UI

### Crew Integration (issue #796 — per-crew rate table)
- Each service can optionally have a `crewRoleId` (FK to `CrewRole`) and `crewCountRequired`
- Service dialog includes a crew role picker, searchable crew member multi-select,
  and — once 1+ crew are selected — a **per-crew rate table** (`CrewRateTable` in
  `services-panel.tsx`): name, resolved rate (cascade preview), an overridable
  rate/rate-type/hours per row, and that row's cost
- `CrewAssignment` records auto-created with `serviceId` set, running the full rate
  cascade immediately (`convex/lib/crewRate.ts` `resolveRate`/`calculateEstimatedCost`,
  same as a crew-side assignment — no more "$0 until someone edits it later")
- The table's total is the single source of truth for the service's `costTotal`:
  `recalcServiceCostFromCrew()` (`convex/lib/serviceCost.ts`) recomputes it after
  every create/update crew reconcile, AND after a rate edit made from the crew side
  (`CrewPanel`'s assignment dialog / `crewAssignmentsWrites.ts`) — whichever side
  changed the rate, both surfaces show the same number
- Service type maps to assignment phase: DELIVERY→DELIVERY, PICKUP→PICKUP, etc.
- Deleting a service deletes all linked crew assignments
- Query invalidation ensures Crew and Services stay in sync
- See [31-crew-management.md](./31-crew-management.md) "Service ↔ Crew Cost Linkage"
  for the double-counting guard in `recalcProjectTotals`

### Margin Display (WS10 #949)
- `ServiceCard`'s financial line (`services-panel.tsx`) shows charge (`lineTotal`,
  everyone) and, for manager+ only, cost (`costTotal`) + margin (charge - cost,
  with %) — negative margin renders `text-t-out`, UNCLAMPED (a loss-making service
  is meant to be visible, not hidden).
- **A service is billable — shows on quotes/invoices/Xero — iff it has an actual
  charge, DERIVED from `lineTotal`, never a manually-set flag.** `lineTotal` is
  null/0 until a `unitPrice` is typed or a crew charge rate auto-prices it
  (`calculateServiceLineTotal` / `recalcServiceChargeFromCrew`), so "has a charge"
  and "will bill" are the same condition by construction — nothing to keep in
  sync (R-3.1). This replaced an earlier `showOnDocuments` boolean (had two
  failure modes: it defaulted `false` with no UI control at all on a hand-added/
  hand-edited service, the common case — a PM typing a custom delivery/labour
  line had no way to ever bill it; and even once a manual toggle was added, it
  was a second flag that could disagree with whether the service was actually
  priced). `showOnDocuments` stays in the schema (raw stored field, still readable
  via the API/MCP mapper `project-service-read.ts` and the `serviceTemplates`
  "Show on documents by default" seed for `Generate services`) but no longer
  gates anything — the four call sites below all read `lineTotal` directly:
  `buildFinanceLines` (FEATUREDOCS/66, quote/invoice snapshot), the PDF pipeline's
  `billableServices` filter (`build-document-data.ts`), `recalcProjectTotals`'s
  `serviceRevenue` (`convex/lib/recalc.ts`), and `convex/projectCosts.ts` /
  `sumProjectServiceRevenue` (`project-services-read.ts`, the Prisma-mirror P&L
  read). `ServiceCard`'s "On quote" / "Internal (not billed)" badge and the
  Equipment tab's "Services on documents" section (`equipment-tab.tsx`) are the
  same derived condition, so what a PM sees in the app always matches what ends
  up on the document. The create/edit `ServiceDialog`'s pricing section shows a
  live, non-editable hint ("Has a charge — will show on quotes, invoices & Xero" /
  "No charge set — stays internal…") instead of a toggle — a UX-only preview of
  the same server-side rule, mirroring the crew-charge preview it sits next to.
- The services financial summary panel's third tile used to duplicate the second
  ("Total" and "Internal" both read the same `costTotal`-derived value) — it's now
  "Margin" (`onDocumentsTotal - internalTotal`), gated manager+ along with the
  "Internal" cost tile (members see only "On documents").
- The project P&L panel (`project-costs-panel.tsx` / `convex/projectCosts.ts`)
  gained an additive `labourServiceRevenue` field — the slice of `serviceRevenue`
  billed for LABOUR-type services, shown as a "Labour revenue" line once
  auto-pricing makes it non-zero (the pre-existing "Labour" cost row is unchanged —
  it covers standalone, non-service-linked crew, which never has a charge side).

### Defaults from Project
- New services inherit the project location address/coordinates
- Date auto-fills based on service type

### Service Auto-Generation
- `generateServicesNative` (`convex/projectServicesWrites.ts`) creates services
  from the project's **window** (`getProjectWindow` — WS2 #941) + service
  templates, not `loadInDate`/`loadOutDate`/`eventStartDate`/`eventEndDate`
  directly (deprecated). DELIVERY/BUMP_IN sit at the window start (the old
  load-in role), BUMP_OUT/PICKUP at the window end (the old load-out role),
  LABOUR/MISC span the whole window (the old event-start..event-end role — the
  closest single replacement now that the event pair is gone).
- Idempotent: checks existing services by type+date key to avoid duplicates on re-run (intra-batch dedup too, to avoid inflated totals)
- Uses `isAutoAdded` templates; falls back to all active templates if none marked
- Default set if no templates: DELIVERY, BUMP_IN, BUMP_OUT, PICKUP (+ LABOUR
  show days whenever the project has a resolvable window — there's no longer a
  separate "explicit event date" signal to gate on)
- A multi-day window creates one LABOUR service per day

### Service Cloning
- `cloneServicesNative` (`convex/projectServicesWrites.ts`) copies services between projects
- Calculates the date offset from the source/target **project window start**
  (`getProjectWindow`, WS2 #941), not `loadInDate ?? eventStartDate`
- Resets status to PLANNED, preserves crew preferences but not assignments; drops stale/foreign crew member+role FKs

### Crew Notifications
- `generateCrewMessage(projectId, crewMemberId)` (`src/server/project-services.ts`, retained as a live-read carve-out) builds copy-to-clipboard schedule message
- Includes venue, site contact, per-assignment schedule with dates/times/roles

### Service Templates
- Managed in Settings → Services (`/settings/services`)
- `isAutoAdded` flag for templates that should be added to every new project
- CRUD via `createServiceTemplateNative` / `updateServiceTemplateNative` / `deleteServiceTemplateNative` in `convex/projectServicesWrites.ts`

### Architecture
- Service CRUD/status/bulk/generation/template mutations are browser-direct in
  `convex/projectServicesWrites.ts` (12 mutations); money math (equivalent to the old
  `buildServiceData()` DRY helper) and `recalcProjectTotals` are ported server-authoritative
  inline in that file, run at every recalc site
- Line-item sync (equivalent to `syncServiceLineItem()`) has a kit child guard + deleted item guard
- Cascade delete: always unlink line items, never delete them
- Shared constants in `src/lib/constants/services.ts`
- Partial unique index on `CrewAssignment(projectId, crewMemberId, serviceId) WHERE serviceId IS NOT NULL`

### Server Actions vs Convex
`src/server/project-services.ts` was trimmed to a carve-out (reads + one live-effect action):
- Retained: `getProjectServices`, `getProjectServicesSummary`, `getServiceTemplates`,
  `updateServiceCrewStatus` (sendCrewOffer — crypto + email + Prisma), `generateCrewMessage`
- Moved browser-direct, all in `convex/projectServicesWrites.ts`: `createServiceNative`,
  `updateServiceNative`, `deleteServiceNative`, `updateServiceStatusNative`,
  `bulkDeleteServicesNative`, `bulkUpdateServiceStatusNative`, `generateServicesNative`,
  `cloneServicesNative`, `convertLineItemToServiceNative`, `createServiceTemplateNative`,
  `updateServiceTemplateNative`, `deleteServiceTemplateNative`
- **Removed as dead code** (unused, never wired to any UI): the old `getCrewSuggestionsForProject`
  (matched `Category.suggestedCrewRoles` to equipment categories) and `getServiceCostHistory`

### Day-of Runsheet
- **Retired (UX Phase 5a):** `/projects/[id]/runsheet` now redirects to `?tab=logistics` (with
  `print=1` for the print view). Its job is the Logistics tab's **phone day mode** (one rendering of
  one data set, no read-only fork) and `print-runsheet.tsx`. See [84-job-logistics.md](./84-job-logistics.md).

### Timeline PDF
- API route: `/api/documents/timeline/[projectId]`
- Portrait A4, date-grouped service rows with type/title/time/crew/cost
- Uses existing pdfme infrastructure (gearflowPageHeader/Footer plugins)
- Available via Documents dropdown on project detail page

### Documents ▾ is warehouse-only (#987)
The project header's **Documents ▾** offers Pull slip, Delivery docket, Return
sheet, Call sheet and Project timeline — all artifacts of LIVE project state,
which is correct for them (a packer wants today's list).

"Quote / proposal" and "Invoice" were removed. A client-facing finance document
is the STORED revision, downloaded from the finance panel
(`/api/finance/{quote,invoice}/…/pdf`), never a fresh render — two clicks a week
apart used to produce two different documents under the same name. See
[FEATUREDOCS/66](./66-finance-quotes-invoices-xero.md) "Immutable documents".

## Duplicate Model Handling
Adding a model that already exists as a line item on the project **auto-merges** into the existing line item (increments quantity) by default. When a duplicate is detected, the add dialog presents a choice:
- **Combine with existing** (default) — merges quantity into the existing line item
- **Add as separate line item** — creates a new row via `forceSeparate` parameter

Sub-hire items (`isSubhire: true`) always create separate line items and never merge with own-stock items of the same model. The merge query matches on `modelId`, `groupId`, `categoryId`, and `isSubhire` to prevent cross-type merging.

## Project Templates
- `Project.isTemplate = true`. Templates use the same `Project` table but are completely isolated.
- `generateTemplateCode()` creates `TPL-0001`, `TPL-0002`, etc.
- Templates MUST be excluded from: dashboard stats, notifications, reports, search results, availability calendar, availability checks
- All project list queries: add `isTemplate: false` filter
- `updateProjectStatus()` rejects templates. `getProjectForWarehouse()` throws for templates.
- Duplication preserves full hierarchy: categories, groups, line items, services

## Project Deletion
Only cancelled projects can be deleted (`deleteNative` in `convex/projectWrites.ts`, browser-direct — the old `deleteProject` server action in `src/server/projects.ts` is gone; that file now only holds reads).

### Cleanup on Delete
`deleteNative` (`convex/projectWrites.ts`) performs these steps explicitly in one
mutation — there is no more Postgres FK cascade to rely on (domain tables were
dropped from Postgres in the Convex decommission):
1. **Reset checked-out assets**: All `CHECKED_OUT`/`CONFIRMED` serialized assets linked to project line items → `AVAILABLE`, restore default location
2. **Reset checked-out kits**: All `CHECKED_OUT`/`CONFIRMED` kits + their serialized assets → `AVAILABLE`, restore locations
3. **Cascade line items**: every top-level line item (+ children + units) is deleted via `removeLineItemCascadeCore`
4. **Cascade crew, PMs, tasks, services, grouping (categories/groups/slots), the `projectModelRevenues` rollup, and (#957) `projectSnapshots`/`projectSnapshotEntries`/`projectUnlockSessions`**, then the project row itself + counters + audit log

## Server Action Files vs Convex
Writes moved browser-direct during the Convex-native migration (see [54. Convex Data Layer](./54-convex-data-layer.md)); `src/server/*.ts` now holds reads-only carve-outs where a file remains at all.
- `src/server/projects.ts` — Project **reads only** (`getProjects`, `getProject`,
  `peekNextProjectNumber`, etc.); CRUD/duplication/status live in `convex/projectWrites.ts`
  (`createNative`, `updateNative`, `deleteNative`, `duplicateNative`,
  `updateStatusNative`, `archiveNative`, `saveAsTemplateNative`, …)
- Category CRUD/reorder: `convex/projectCategoriesWrites.ts` (`src/server/project-categories.ts` is gone)
- Group CRUD/pricing/reorder/move items: `convex/projectGroupsWrites.ts` (`src/server/project-groups.ts` is gone)
- PM add/remove: `convex/projectManagersWrites.ts` (`src/server/project-managers.ts` is gone)
- Template CRUD/save/apply: `convex/groupTemplatesWrites.ts` (`src/server/group-templates.ts` is gone)
- `src/server/line-items.ts` — Line item **reads only** (`checkAvailability`,
  `lookupAssetByTag`, `checkKitAvailability`, `recalculateProjectTotals`,
  `checkAvailabilityBatch`); add/update/remove/reorder live in `convex/lineItemWrites.ts`
- `src/server/project-services.ts` — trimmed carve-out (reads + `updateServiceCrewStatus` +
  `generateCrewMessage`); CRUD/status/generation/templates live in `convex/projectServicesWrites.ts`
- Crew assignment management: `convex/crewAssignmentsWrites.ts` (`src/server/crew-assignments.ts` is gone)

## Validation Schemas
- `src/lib/validations/project.ts` — Project form (includes
  billingWeeksOverride/billingDaysOverride — the derived billing-summary
  override, #943 — and taxRate)
- `src/lib/validations/project-category.ts` — Category (name, sortOrder)
- `src/lib/validations/project-group.ts` — Group (categoryId, title,
  description, quantity, price). No rentalPeriod/rentalQuantity — retired
  #943; a group's billing window is derived purely from the project's dates.
- `src/lib/validations/group-template.ts` — Template (name, description, items[])
- `src/lib/validations/line-item.ts` — Line item (includes categoryId, groupId)
- `src/lib/validations/project-service.ts` — Service (includes billableToClient, costTotal)

## Operational P&L Panel
The project detail page shows the costs panel in the Financials tab (`src/components/projects/project-costs-panel.tsx`, reactive via `useProjectOperationalCosts`/`convex/projectCosts.ts`'s `operationalCosts`). It shows revenue minus service / labour / sub-hire / maintenance costs (`ProjectOperationalCosts` in `src/lib/project-costs.ts`) with a net-margin bar. Operational only — Xero owns invoicing. Hides itself when the project has no revenue.

**Doc-drift correction (WS7 #946, 2026-07-26):** this section previously claimed a
"damage" cost line and "charge-back-aware" logic (damage marked charged-back to the
client excluded from cost) — **neither exists in the codebase.** There is no
`damageCost`/`chargeBack`/`chargedBack` field anywhere in `convex/` or
`src/lib/project-costs.ts`; the only costs are `serviceCostTotal`, `labourCostTotal`,
`subHireCostTotal`, and `maintenanceCostTotal`. Charge-back-aware damage costs remain
an unbuilt, undesigned feature — WS7 explicitly deferred it (sub-hire order totals
also do NOT feed the P&L; see [22-suppliers](./22-suppliers.md#supplier-orders-purchase-orders)).

## Reservation Conflict Resolution
When a serialized asset is booked on this project AND on another live project whose PROJECT window overlaps (WS2 #941 — `getProjectWindow`, falls back to rental when unset), an amber banner (`src/components/projects/project-conflicts-banner.tsx`) surfaces on the project page. Each conflict row expands to a one-click swap picker of free same-model assets. The swap (`swapLineItemAsset`, `convex/projectLineItems.ts`, browser-direct via `src/hooks/use-reservation-swap.ts`) re-checks free-in-window and reassigns inside one mutation, so a stale candidate can't push through a fresh double-booking. Conflict/swap-candidate reads live in `convex/reservationConflicts.ts` (`projectConflicts`, `swapCandidates`); the old `src/lib/reservation-conflicts.ts` is gone. Both reads `.collect()` the org's full line-item/unit/asset/project/model graph (`loadOrgGraph()`) rather than paginating — correctness requires comparing against every booking anywhere in the org, so a bounded read would silently miss conflicts outside the fetched page. This is a registered §15 exception, not an oversight — see `docs/exceptions.md` (R-8.3.3 `reservationConflicts-orgGraph`).

## Equipment tab on the UX primitives (Phase 2a)

The Equipment tab renders `LineRowList` sections (`equipment-sections.tsx`) instead of the old per-kind row
components (deleted: `GroupRow`, `SubHireGroupRow`, `LineItemRow`, `CategoryRow`, the card helpers). Row actions come from
`src/lib/row-actions/` (one `ActionMenu` per row, absent-not-disabled); selection is `useRowSelection` + `BulkBar`;
drag-and-drop wraps rows in sortable shells (`equipment-list-dnd.tsx`, drop resolution still `use-equipment-dnd.ts`).

- **Toolbar (UX fidelity, slice A).** `equipment-toolbar.tsx`: view words · `Find a line` · `Filter ▾` · ⋯ · primary
  `+ Add`. Find and Filter live in the URL (`?q=`, `?filter=`; `use-equipment-filter.ts`, defaults omitted, junk dropped).
  Filter is All · Short · Unpriced · Sub-hire · Optional · Hidden on documents · Needs review and the button wears the
  active word (`Short ▾`); the per-line test is `src/lib/equipment-filter.ts`, reading facts the row already carries (the
  derived overbooking answer, `isUnpricedLine`, `isLinePriceHidden`, the open review marker). A group with no matching member
  drops out; the category head's subtotal stays the whole category's. The ⋯ is Expand all · Collapse all · Show/Hide cost &
  margin · Sync accessories / kits (+ New group / New category).
- **`+ Add` (`A`) replaces the inline AddBar** on the job: a popover (a bottom sheet on a phone) over the SAME
  `AddBarCommand`; chips All · Gear · Kits · Sub-hire · Custom · Sale; Enter adds with a blank price (the server auto-prices;
  Undo on a fresh line); a model already on the job shows `already ×4 here → ×5`; free text also offers `Add "x" as a custom
  line` / `Sub-hire "x"` (both open the existing add dialog). Phone: a sticky red `+ Add line` bar that the BulkBar replaces
  while anything is ticked. `?modelId` still preselects once per mount. `EquipmentAddBar` (the inline bar, same
  `useEquipmentAdd` logic) remains for the new-job wizard's What step only.
- **Category head.** Count, a derived subtotal right-aligned (`equipment-summary.ts`: the recalc arithmetic, blank when
  nothing is priced, never stored), `n short` (error), `n unpriced` (warning), `Combined price` (info). ⋯ gains Move up /
  Move down (the drag's own `reorderCategoriesNative`, absent at the edges) and uses the mockup's words (Show combined price /
  Show individual prices / Delete category).
- **Money prints its cents when it has them** (`formatCurrency(…, { cents: "whenNeeded" })`, a money fact's `exact`, a
  section's `amountExact`): row totals, group and category subtotals, the orders and the footer read `$1,800` but `$37.50`,
  never a rounded `$38` beside the row's to-the-cent `$50.00` and `−$12.50`. List pages keep whole dollars.
- **Unpriced is ONE rule** (`convex/lib/unpricedLine.ts`: `isUnpricedLine`, `isUnpricedGroup`, `countsOnItsOwn`): a blank
  price (never `$0`) or a price forced to $0 under a lock; a group by its bundle price, its members covered by it. The row word,
  the category head's and footer's `n unpriced`, the `Unpriced` filter and the job's readiness check (FEATUREDOCS/69) all read it.
- **Footer.** `EquipmentFooter` (`equipment-footer.tsx`): left `n lines · n short · n unpriced · sub-hire $ · n% margin`
  (margin only when the server sent every sub-hire group's cost), right `Breakdown` (dialog: Gear and kits, Sub-hire charged
  on, Sales, Services, Discounts, Total, Sub-hire cost of confirmed orders) and `Total $ ex GST`. The total and Breakdown come
  from the project's STORED anchors only (`subtotal - discountAmount`, `equipmentRevenue`, `saleRevenue`,
  `subHireCostTotal`); services is the leftover of the anchors, never summed from rows. A non-live version prints the counts
  but no total; blank is `null`, never $0. (`equipment-footer-totals.ts` remains for the Client view.)
- **Bulk bar.** `n lines selected · m in groups`; `Sub-hire N short` (primary; walks the existing shortfall sheet one short
  line at a time, only with `subHire:create`), Edit…, Move to… (Group… / Category…), Exclude from ROI (the row verb's own
  `setRoiExclusion` per eligible line, skips named), Delete. `Confirm N orders` (slice B2) is the one verb about
  selected ORDER rows: the Orders section is selectable, the line verbs read only lines, and with only orders selected the bar
  offers just that verb (`buildBulkEquipmentActions`). It loops the existing `setStatus(CONFIRMED)` per DRAFT order, names what it
  skipped, and has no Undo (the status write has no exact reverse).
- **Orders, Services and the order sheet (slice B2).** The job's sub-hire orders are selectable rows pinned after the lines
  (`equipment-orders-section.tsx`): `SH-no`, supplier, status word, `PO` / `paid` tags, a `start → end · n items · ref` sub-line,
  `n lines on the quote` under Availability, charge under Total, cost and margin only under `Show cost & margin`. The head's ⋯
  has `New sub-hire order`. Words come from `src/lib/sub-hire-order-facts.ts`; ⋯ = Open the order, Add an item, the next
  lifecycle step, Duplicate and Cancel, from ONE transition table (`src/lib/sub-hire-transitions.ts`). Open the order is
  `SubHireOrderSheet` (`sub-hire-order-sheet.tsx`: status trail, Cost/Charge/Margin tiles, items, supplier ref, payment), built on
  `setStatus` / `setPaymentStatus` / `update`; `Edit` / `Add an item` open the existing `SubHireOrderDialog`. `Services on
  documents` is a pinned collapsible section (`equipment-services-section.ts`, subtotal derived from its rows, a link to
  Logistics, no cost or pay figure) and replaces the old card. Category subtotals and pills count the FILTERED lines. The
  shortfall sheet's `Show on quote` / `Show as sub-hired` switches ride in the one `coverShortfallNative` call (always explicit).
  The add popover has a `to <category>` target and a `Just added` strip (last four, Remove). Still needs backend: PO number /
  create PO, order file count and attach, availability on add results, Templates chip, asset-tag resolve.
- **Equipment backend writes (BK-E).** Four server writes sit under the tab, each ONE transaction. **Bulk Exclude from ROI**
  (`lineItemRoiWrites.setRoiExclusionManyNative`): per changed line a `recordFieldEdit` audit row, then one recalc per project;
  eligibility is `lineCanExcludeFromRoi`, which a test pins equal to `canExcludeFromRoi`; its Undo `undoRoiExclusionManyNative`
  takes only `{id, auditId}` pairs (`undoFieldEdit`: author, server window, once, per-field compare-and-set), re-runs the
  allocation, and names the lines that changed since. **Confirm N orders** (`subHiresWrites.confirmSubHiresManyNative`) runs the
  same `applySubHireStatus` as the single status write per DRAFT order that has a job; skipped orders are named; NO Undo (CONFIRMED
  has no way back to DRAFT) and the toast says so. **Duplicate** (`lineItemDuplicateWrites.duplicateLineNative`) copies a
  model-backed gear line by running `addNative` as a nested sub-transaction (availability, lock default, accessories, recalc) and
  stores a snapshot in its own audit row; `undoDuplicateLineNative` (ids only) deletes the copy through `removeNative` only while
  every snapshotted field is unchanged and nothing is prepped or unit-backed. Kit, kit member, sub-hire, sale, case, custom and
  serial-asset lines are refused (`duplicateRefusal`, mirrored by `canDuplicateLine`, parity-tested). **Sync members** for one kit
  line is `resyncProjectKitsNative` with an optional `lineItemId` (no Undo). `Mark on hire` is `SUB_HIRE_TRANSITIONS[CONFIRMED].also`
  (the server already allowed it). Client wiring: `use-equipment-bulk-writes.ts`.
- **BK-E run 2.** *Create PO* (`subHirePurchaseOrderWrites.createPurchaseOrderNative`): ONE write makes a DRAFT PURCHASE order for the
  sub-hire's supplier and links it; the number is DERIVED from the order's (`SH-0012` -> `PO-0012`, `-2`, `-3` when taken), it
  carries no money or lines, and Flow never emails it. Its Undo (`undoCreatePurchaseOrderNative`, ids only, needs
  `subHire:update` + `supplier:create` + `supplier:delete`) unlinks and deletes the PO only while it is unedited and nothing else
  references it (`referenceBlocker`). The order files are the PO's own `supplierOrderFiles` (`OrderFilesPanel` in the order sheet's
  Paperwork); there is no second file table. `equipmentTab.bundle` carries `orderPaperwork` (PO number, PO id, file count; empty
  without `supplier` read) and `optionalAccessories` (each model's OPTIONAL catalogue keys; empty without `model` read), both derived
  on read; the row prints `Edit accessories · n optional not added` from `optionalNotAddedCount`. The add popover's `n of m free`
  is `equipmentAddAvailability.forModels` over the ONE availability core (`loadModelAvailabilityBundle` + `computeModelAvailability`,
  demand through `stockBackedQty`), and a typed asset tag resolves through `resolveAssetTag`. **Kit pricing**
  (`kitPricingWrites.setKitPricingModeNative`, the only path that changes `pricingMode`): KIT_PRICE -> ITEMIZED prices each member from
  its model's day rate x quantity (the same rule as kit add, `lib/kitMemberPricing.ts`; none = blank, never $0), clears the kit price
  and carries the members' total on the kit line (`lib/kitItemized.ts`, the ONE derivation, pricing-lock aware);
  ITEMIZED -> KIT_PRICE sets the kit price to the members' `lineTotal` sum and clears member prices. Refused on a pricing-locked job;
  the Undo (`undoKitPricingModeNative`) reads the forward audit row and refuses after any later edit to a touched field.
  New row furniture: `LineRowData.link` (an action row: `+ Add to <group>`, the accessories footer) and `titleNode` (custom-line
  inline name, as wide as its words so the tags sit beside it like any other line; it grows only while it is being edited); `Rename` and `Comment` are menu verbs; a group member has a `shown / hidden` eye (the existing `showInGroupOnDocs`).
  Not built: sale New stock / From fleet switch, kit-member ⋯ + qty, group `Charge as extra`.
- **The row (UX fidelity, slice B1).** Columns are select · Item · Availability · Qty · Unit · [Cost · Margin under `Show cost
  & margin`] · Total · ⋯ (`equipmentColumns`): no Stage column (the stage is a dot-word in the Item cell) and no Disc. column
  (the discount sits under Unit: `+ Discount` on hover, `−10%` once set; the empty `+ Discount` hangs in a zero-height slot so a single-line price stays centred with Qty and Total). Every state is a WORD (D91), never an icon-only
  glyph (`glyphsFor` is gone): `Optional`, `Price hidden` / `Price shown` (combined category), `ROI excluded`, `Needs review` /
  `Follow up` (the marker's kind), `Added after lock` (instead of `Unpriced`), `Prepped` / `Out` / `Returned`, the sub-hire
  order status. Kind tags (`RowKindTag`, one renderer `KindTag`, a tinted tag right after the title, prototype `.tag-kit` /
  `.tag-grp` / `.tag-sub`, so a kit never reads like a group): `Kit` (amber), `Sub-hire` (purple), `Custom` · `Container` ·
  `Sale · new stock` (neutral), `Sale · from fleet` (amber); a Project Group head says `Group · n` (blue) and a sub-hire
  order head `Sub-hire`. A category head is a `card` band (semibold, count pill); a Project Group / sub-hire head is a
  container line in its category (its box in the same select column, no band, led by its icon, semibold), as is a kit row
  (`Package` icon). Its members step in one level WITH their box (the box moves into the title cell after a guide rail
  under the parent's box; quieter words), as kit members and accessories do under their line, and a kit member of a
  kit-priced kit prints `in kit` under Unit and Total. **Availability** is derived from the one overbooking sweep (`reconstructOverbookedStatus` fills an optional
  `stockOut` map with `stockPositionOf(effective, booked)`; `useNativeEquipmentTab` returns it as `stockMap`): `2 of 10 free`,
  `Short 2`, `External · <supplier>`, `30 to sell`, `All free` (a group), `Free` (a container). `Short n` is said once: in the
  Availability column on desktop (orange when only pencilled work causes it, red for a hard conflict), as the title's flag
  on a phone (`RowFlag.phoneOnly`, and the folded availability is hidden). **Sub-line** (`subtitleOf`):
  kit `n items · kit price|itemised`; sub-hire `SH-0012 · via Supplier · n items`; serials (collapsing to `n serials assigned`
  past two); `→ <planned case>` (labels from `projectContainers.listForProject`, read only with `warehouse:read`);
  `accessories n`; the note; `price set by hand`. A group head's sub-line is `n shown on docs` on desktop and `$bundle less $disc · n shown on docs` on a phone (`phoneSubtitle`: the money is the desktop's Unit cell; the count is the `Group · n` tag's, never repeated); a
  sub-hire group's is `SH-0012 · via X · n items · 23% margin · shown as sub-hired · not on quote` (margin only under Show cost).
  A sub-hire line shows `cost $` under its charge and its margin in the Margin column (warn under 15%).
- **Row ⋯ (spec §7.1), each item only when an existing write backs it.** Gear line: Edit (E) · Edit accessories · [Un-sell on a
  from-fleet sale: `unsellLineItemNative`] · `Sub-hire the shortfall · n` · `Move to…` (ONE item: a parent with Category… /
  Group… when both apply; M) · Attach to a task · Show/Hide this price · Mark optional / Make it count (a plain `isOptional`
  patch, Undo in the toast) · Exclude from ROI · Needs review · Follow up · Delete (D). Sub-hire (group head and line): Open
  the order (E) · Confirm the order (a draft: the existing status write) · Duplicate the order (`duplicateSubHireNative`) ·
  Take off the quote / Show on quote and Show as sub-hired (`updateSubHireGroupNative`, which full-replaces, so title, quantity
  and the group's stored discount are resent) · Exclude from ROI · `Remove from the order` (a line; `removeSubHireItemNative`,
  confirm, last). Group: `Ungroup (keep the lines)` is the old Delete (the write already keeps the lines). Not built (no
  backing write): Duplicate a line, Serials as a menu entry (the serial indicator still opens it), kit pricing toggle and
  Sync members (`pricingMode` is immutable on patch; sync is project-wide), the sale New stock / From fleet switch (`saleMode`
  is immutable), Comment as a menu item (the badge opens the thread), kit-member ⋯ and inline member qty.
- **Accessory rows (spec §7.2)** under their parent line: an included circle, name, `DEFAULT` / `OPTIONAL`, `×n per unit|kit`,
  the planned case, qty, `no charge`, `Included` / `Added`, a ⋯, and one struck-through `Removed · <reason>` row per catalog
  default taken off (`removedAccessories`, derived on read from the parent's `accessoryPlan`). Every change is the parent's ONE
  plan write (`updateAccessoryPlanNative`, via `src/lib/accessory-plan-row.ts`): the circle on a DEFAULT asks for a reason
  (`AccessoryRemovalDialog`), on an added OPTIONAL it just un-adds, on a `Removed` row it puts the default back; each toasts
  an Undo that re-sends the prior plan. Adding a not-yet-added OPTIONAL stays in `Edit accessories` (its catalog is not on the
  row); a serial accessory is not plan-driven, so only the editor changes it.
- **Phone rows**: the total bold on the right with `×qty` under it (`LineRowData.phone`), the state words and sub-line under
  the name, ⋯ always shown.
- **Desktop cells** (`cells` slot): inline qty / price / discount (`$ / %`; plain % on sub-hire children); the discussion badge
  and serial indicator follow the title (`titleExtras`). E / M / D hotkeys are driven by the row's own menu `kbd`.
- **Phone.** A row tap opens `RowEditorSheet` (`equipment-row-editor.tsx`), saved through ONE `patchNative` via
  `computeRowSheetPayload` (the same payload builder as the dialog and the inline cells; the sheet's resolved dollar discount
  is passed through with `discountMode`, never re-derived). It carries what desktop shows in `cells`: the discussion badge
  (count, opens the thread), the serial indicator (reassign / swap), the availability notice with the sub-hire shortcut,
  and the row's own menu (via the sheet's `contextSlot`). The save toasts with an Undo (the same write with the reverse
  patch); errors, including a refused cleared price that still has a discount, stay in the sheet.
- **Shortfall → sub-hire** is an atomic server write, see [39-sub-hires](./39-sub-hires.md#shortfall-cover-atomic).

## Future-Proofing
- **ROI Tracking**: Asset.purchasePrice supports revenue attribution against rental income — see [42. Asset Utilization](./42-asset-utilization.md)
- **Xero Integration**: Groups as line items + ungrouped standalone assets as separate line items

### Equipment tab: BK-E3 additions
- **Sale source** (`saleSourceWrites.setSaleSourceNative` / `undoSaleSourceNative`): a NEW_STOCK sale -> a rental-fleet unit
  (`Sell from the rental fleet…`, a dialog choosing one asset by tag or one bulk row of the line's own model). Only before the line is
  prepped (`convex/lib/saleSource.ts`); the pool takes the quantity back per lineage (`applyLineageSourceChange`), the unit is disposed
  through the add-sale path's own helpers. The way back is the Undo (or Un-sell); a from-fleet -> new-stock forward switch is not built.
- **Per-job kit members** (`kitMemberWrites`): inline quantity on a bulk member (never above the kit's own quantity), `Remove from this
  kit on this job` (red, confirmed, absent once started); both with one exact Undo. Money follows `lib/kitItemized.ts`.
- **Templates chip** in the add popover lists saved group templates (empty-query `browse` chip) and applies one through the existing
  `groupTemplatesWrites.applyNative` (no exact reverse: the toast says to delete the group).
- **Accessory `Packs into…`** plans ONE accessory line through the packing tab's `planInto` (open cases only).
- **Shortfall sheet**: explicit `Add to draft order SH-n` / `New order`, and (BK-E4) a `Lands in <category>, next to this line` note:
  `coverShortfallNative` now sends the covered item's `targetCategoryId` (the short line's own category unless the caller names
  another; the nested add re-checks it is on the job).
- **Group `Charge as extra`** (BK-E4, owner decision 2026-12-01) is built: one optional per-line flag, one derived rule
  (`convex/lib/groupExtra.ts`), one dedicated write with an exact Undo, refused on a pricing-locked live version. See
  [74](./74-category-price-rollup-group-disclosure.md#charge-as-extra-a-member-that-bills-beside-the-bundle).
- **Not built, by finding:** group `+ common items` (not in the prototype; only in the audit text).

### Equipment tab: text lines and category subtitles
Words on the plan that are not gear: a **text line** (a `projectLineItems` row of type `TEXT`, `convex/lib/textLine.ts`) and a
**category subtitle** (`projectCategories.subtitle`). How they print on documents is [13-pdfs](./13-pdfs.md#text-lines-and-category-subtitles).

- **Adding a text line.** Three ways, all through the ONE write `lineItemTextWrites.addTextLineNative` (max `TEXT_LINE_MAX`,
  blank refused, checked first in the browser with the server's own `checkTextLineText`):
  - the `+ Add` bar's `Text line` kind chip (type the words, Enter): lands in the bar's category, or uncategorised;
  - a category head's ⋯ `Add a text line…`;
  - a Project Group's ⋯ `Add a text line…` (it becomes a member of the group).
  The toast's Undo is `undoAddTextLineNative` (ids only: the line id and the forward `auditId`).
- **The row** is `LineRowData.kind: "text"` (`textRow` in `equipment-sections.tsx`): the words across the row, quiet, with no
  select box, no cells, no kind tag and no flags. It sits loose in a category, inside a group (one step in, `↳`) or uncategorised,
  and drags like any line. On desktop the words edit in place (`InlineEditableText`, blank refused). On a phone a tap opens the
  edit dialog; a text row never opens the `RowEditorSheet`.
- **Its ⋯** (`buildTextLineActions`, `src/lib/row-actions/text-line.ts`) has only the verbs words have: `Edit text…`,
  `Move to category…`, `Move to group…`, and `Delete` (red, last, confirmed). There is no comment, marker, ROI, optional, price or
  accessory verb. An edit is `editTextLineNative` (a toast with Undo `undoEditTextLineNative` only when something changed); Delete is
  `removeTextLineNative` (Undo `undoRemoveTextLineNative`). The moves are the ordinary line moves.
- **A category subtitle** shows as the category head's muted sub-line. The head's ⋯ offers `Add a subtitle…` or, once there is one,
  `Edit subtitle…`, which opens a one-field dialog (max `CATEGORY_SUBTITLE_MAX`; leaving it blank removes it). The ONE write is
  `projectCategoriesWrites.setCategorySubtitleNative`; its toast's Undo is `undoSetCategorySubtitleNative` (ids only).
- **These verbs exist only for a caller who can manage line items** (the tab's `canDragEquipment`); without it the row has no
  inline editor and an empty ⋯ (absent, never disabled).
- **A text line never counts.** It is left out of:
  - the category head's count, the Uncategorised count, the group's `Group · n` tag, its `n members` sub-line and its ⋯ counts;
  - `summarizeBucket` / `summarizeJob` (lines, unpriced, subtotal: `countsAsLine` in `equipment-summary.ts`);
  - the row model (never `Unpriced`) and the bulk index (`indexSelectableLines`), so it is never ticked or bulk-edited;
  - every Filter word except `All` (Find still matches its words);
  - `countTopLevelLineItemsByProject` (the Jobs list's line count);
  - the new-job wizard's What step, which neither lists nor counts it (`wizard-sections.ts`).
  `mapLineItemDoc` maps it to quantity 0, no price, no total and an empty status, so nothing downstream reads a default price or
  `quantity 1`. The Packing tab already skips it (`isPlannableLine` plans only `EQUIPMENT`).

## Jobs list, run 2 (bulk Assign PM, No dates yet, Export this view)
- **Bulk `Assign PM…`** is ONE write over `projects.projectManagerId`: `projectPmBulkWrites.assignManagerManyNative` (the
  new PM must be a member of this org; none clears it; templates and foreign ids are skipped and NAMED). It records one
  `recordFieldEdit` audit row per changed job (only `projectManagerId`); its Undo, `undoAssignManagerManyNative`, takes
  only `{ id, auditId }` pairs and runs the shared `undoFieldEdit` (author, server window, once, per-field compare-and-set),
  refuses any audit row that touched another field, and keeps (and names) a job whose PM changed since. UI:
  `use-assign-pm.ts` + the generic member picker (`PackerDialog role="PM"`).
- **`No dates yet`** is a server filter, not a window: URL `date=none` becomes `projects.listPage`'s `noDates` arg
  (`matchesJobFilter`: neither a start nor an end date).
- **Page ⋯**: `Templates n`, `Overbookings n` (hard + pencilled over the board's 30-day horizon), Show cancelled, Columns,
  `Export this view (CSV)`. `ActionItem.meta` is the trailing muted figure.
- **`Export this view (CSV)`** (`src/server/list-export.ts`): every row matching the current filters, not the page. The
  server rebuilds the filters from the URL query through `JOBS_SPEC` / `jobsQueryArgs`, walks the list's own
  `projects.listPage` (cap 5,000 rows; `truncated` is said in the toast), runs every cell through `toCsv`, and sits behind
  `project:read`. A job-cost sort key falls back for a caller who cannot see job cost.

- **Kit lines have `Edit accessories` too (kit extras).** The kit add form's Extras section and the kit row's `Edit
  accessories` are the model line's picker over the kit's Default/Optional extras (FEATUREDOCS/48): the row verb appears
  only when the kit has at least one extra (`canEditAccessoryPlan` + `kitsWithAccessories` on the sections input). The
  AddBar adds a kit with the default plan; no prompt.
