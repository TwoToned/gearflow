# Job › Logistics (UX Phase 5a)

The project detail's **Logistics** tab (`?tab=logistics`; `?tab=services` still resolves). It
replaced `ServicesPanel` + `CrewPanel` ("Labour & logistics"). Spec:
`docs/designs/ux-unification-2026-10.md` §8 (both dated notes). Code:
`src/components/projects/logistics/*`, pure model `src/lib/logistics-model.ts`,
`src/lib/logistics-transport.ts`.

## Shape (direction A, "One card per day", 2026-12)

The owner picked direction A from the redesign mockups (`Logistics-A` desktop, `Logistics-Phone`):
the tab answers one question first (is the run sorted?), then shows every day of the job as one card.
It replaced the facts strip, the view / needs toolbar, the per-day tables with always-open crew rows,
the phone's day chips and the footer totals (DESIGN.md "a surface answers, it never dumps").

On the record-card kit, one size smaller (2026-12-11): the headline is `t-card-headline` (22px, was 28px), each day
is a `flush` `RecordCard` with a 15px day title, rows are 14px with 10px vertical padding, and the cards sit in the
kit's `CardStack` (DESIGN.md "Record cards, one size smaller").

- **Header** (`logistics-header.tsx`): ONE headline, `16 services over 6 days · every crew call
  confirmed`, or, when something needs you, the needs words (`needsLine(totalsOf(services))`, e.g.
  `1 short of crew · 4 to offer`) as a red link that filters to Needs crew (`logisticsHeadline`,
  `day-card-model.ts`; no headline before the job has a service, the empty state speaks). Under it one
  quiet line: `At <venue>, <address> · Directions · $960 on the quote` (the venue named ONCE; the money
  is `logisticsTotalLines`, so with `Show cost` and a server-sent job cost it adds `cost $x · margin $y`,
  absent otherwise, never `$0`). The verbs: `Crew n` (the Crew view; `By day` comes back), the page ⋯
  and the red `+ Add  A` (a service; in the Crew view, crew for the whole job).
- **Search and lanes live in the page ⋯ on every width** (`withFindAndFilter`: `Find…` reveals the
  search field, `Filter ▸` ticks a lane: All · Transport · Site · Labour · Needs crew, day view only).
  While either is on, one muted line says so: `Showing Needs crew · matching "rig" · Show all`. The
  rental / load dates are `Edit dates` and the site contact is `Site contact` (both in ⋯, project
  editors only); a day's load in / out shows as its tag.
- **Day cards** (`day-cards.tsx`): one card per day (date order, `Unscheduled` last). The head is the
  date (display font), an amber tag (`Load in · 07:00`, `Load out`, `Load in and out`, from the job
  window: `dayTag`) and the day's summary (`3 services · 4 crew · 1 sub-hire stop · $160`, the charge
  on the quote via `dayChargeTotal`, never a cost; a red `n needed` when the day is short: `daySummary`).
- **Service rows** (`service-day-row.tsx`): desktop is one line on a fixed grid, `When (mono) ·
  Service · People · Money · Status · ⋯`. Under the name one muted sub-line (`serviceSubLine`): the type
  word unless the title says it, the truck time (`drop 09:00`), `at <address>` ONLY when the service is
  not at the venue (with its own `Directions`), then vehicle / trips or, for a client pick up / drop off,
  who comes and in what. People (`PeopleCell`): `Peter Miller, Jayden Nawotka` / `Hanako Manning · A2`
  (`peopleText` over `crewCellModel`), `No crew` when nobody is needed, a red `n needed` (naming the
  short days of a partly short run) and an amber `n to offer`. Money (`MoneyCell`): the charge, `internal`
  when only a cost exists, blank otherwise (never `$0`); with `Show cost` and a server-sent cost,
  `cost $380 · 37%` under it. The status word is its own menu (`ServiceStatusMenu`). A click on the row
  opens the service sheet. The select box shows on hover or once anything is ticked; the **bulk bar**
  acts on ticks (`Add crew · N short`, `Send N offers`, `Confirm N`, `Set status…`, `Delete`).
- **Crew are folded** (`crew-panel.tsx`): the people cell (`aria-expanded`) opens the service's crew
  panel under the row: its note, each call (see "Crew on the job"), then `+ Add crew` (`· n needed`),
  `Send n offers` and `Request availability`. Every service starts folded; `useServiceExpansion`
  records the OPEN set, so the page ⋯'s `Expand all` / `Collapse all` are real state.
- **Phone** (same cards, stacked): a row is name + start time (and its ⋯), then people + status; the
  where-line and `Directions` fold into the crew panel; the day head keeps the money only. No select
  boxes on the day cards (the Crew view keeps its own). A pinned red `Add service` bar (the bulk bar
  takes its dock while anything is ticked). Replaces `/runsheet` (redirects to
  `?tab=logistics&print=1`); `print-runsheet.tsx` keeps the printable view.
- **Add service** (`add-service.tsx`, `use-quick-add.ts`): see "Adding a service" below.
- **Add crew** (`add-crew-sheet.tsx`): see "Crew on the job" below. Ranking is preferred → available
  → pencilled → booked, advisory only; nothing blocks a double booking. Send offers goes through the
  `sendCrewOffers` server action.

## Moving the dates: `shiftScheduleNative`

`convex/projectServicesWrites.ts` — moves N services and their crew calls by whole days in ONE
transaction (move groups). Gate: `useDateMoveGate` (the non-blocking preview shape, fails OPEN);
the dates sheet writes the project window first, then shifts, with one Undo closure shared by the
toast. Delivery / bump in follow load in; bump out / pickup follow load out. Cross-tenant checked
(convex-test covers it). Money is untouched: nothing moves a price.

## Sub-hire transport stops (derived)

A sub-hire order linked to the job shows two read-only rows on its day cards:
`Collect from <supplier> · SH-xxxx` on `hireStart`, `Return to <supplier> · SH-xxxx` on `hireEnd`
(`subHireStops` / `mergeStops`). They are NEVER stored as services and carry no money, no checkbox
and no status (the When column reads `Sub-hire`); the only action is **open order** (the existing
`SubHireOrderDialog`). They are hidden while a search is on, and counted in the day's summary. Cancelled
orders produce none. They ride the All and Transport lanes only; a day holding only a stop is not a
date-move target. Read through `api.subHires.listByProject` (org-filtered on the global
`by_projectId` index) plus `suppliers.list`, both gated on `subHire:read` + `supplier:read` so a role
without them simply sees no stops (`use-subhire-stops.ts`).

## The service sheet (5b)

Row open (and the AddBar's second Enter) opens `service-sheet/service-sheet.tsx`: a Dialog on desktop, a
bottom sheet on the phone, five sections in this order: **When** (date / end date for multi-day
types, start / end, the truck's own time), **Where** (address + `Use venue`, vehicle with the org's recent
vehicles derived from its services, trips), **Crew** (role, needed, the rate table, `Add crew`, `Send
offers`, `Confirm all accepted`), **Money** (charge, discount, cost, live derived margin, charge-rate
override, Xero coding) and **Notes**. It replaced `ServiceDialog`; every field and gate survived: the
pricing lock still wraps charge / discount / cost in `LockedField` (the charge-rate override stays
unwrapped because the server does not gate it), cost and margin are manager-only, conflict badges and the
non-gating clash count stay.

The sheet only EDITS (the AddBar creates the row first). The form is seeded once per open, keyed by
service id, so a live push never overwrites typing. Two write paths, stated in the Crew hint: Add crew,
Remove, Send offers and Confirm act immediately; the rate table's edits save with the service, and Save
always sends every live assignment as the desired crew set (leaving one out would delete it).

## Client pick up / drop off

Two service types, `CLIENT_PICKUP` and `CLIENT_DROPOFF` (one list: `convex/lib/serviceTypes.ts`). The
client moves the gear themselves at OUR counter. They sit in the Transport lane, AddBar chips
`Client pick up` / `Client drop off`, and the sheet swaps Where for **Who collects / Who drops off**:
`clientContactName`, `clientContactPhone`, `clientVehicle` (vehicle and rego, one line), plus `Use the site
contact`. `address` is the counter, snapshotted at create from the org's default location (else the first
WAREHOUSE location with an address, else blank with the hint "Set a warehouse location"), so later
location edits never change a sent document. Quick add defaults: one Warehouse-role person (by name),
no charge (a handling fee can be typed). The truck time becomes `Client collects at` / `Client drops off
at`. Crew phases `HANDOVER` / `RETURN` (new `ProjectPhase` members). Xero account: the MISC default (a
handling fee is not transport). The warehouse TV display reuses the dispatch / return tiles with
`Client collects` / `Client returns` and no vehicle line; the call sheet prints the client line ahead
of the notes; the runsheet's Where line shows counter, client and rego. The three contact fields are PII
(`docs/pii-inventory.md`) and redacted from the API request log.

Schema: additive only (two union members, three optional fields, two phase members; no backfill).

## Adding a service (the redesign, 2026-12)

ONE action, built like adding gear: `+ Add` (`A` while the tab is on screen; a pinned red `Add
service` bar plus a bottom sheet on a phone) opens Equipment's own `AddBarCommand` in a Popover, in
its browse-all mode (`kinds={[]} browseAll`). On open it lists, with no typing:
- **Services**: Delivery, Pickup, Bump in, Bump out, Labour, Client pick up, Client drop off, Misc, each
  with its type glyph and the day it lands on (`defaultServiceDay`);
- **Templates**: the org's active service templates (type word · day);
- and, once you type a name that is not exactly a kind or a template, `Add "<name>" as your own
  service` (a Misc service with that title).

Typing filters both lists (`serviceAddResults`, pure). Picking one creates it with the quick-add
defaults and opens the service sheet on the new row. No chips, no second Enter. The toast's Undo is
`projectServicesWrites.undoCreateServiceNative` (ids only; `createServiceNative` writes its audit row
with `recordRowOp`; the Undo refuses once the service was edited, got crew or was linked, the same
rule as Duplicate's).

## Crew on the job (the redesign, 2026-12)

- **Service row people cell** (`service-cells.tsx` `PeopleCell`, model `crewCellModel`): names (two,
  then `+n`) and the role, `No crew` when nobody is needed, a red `1 needed`, an amber `3 to offer`. It
  is the button that folds the crew panel open (`aria-expanded`).
- **The crew panel** (`crew-panel.tsx`, under an opened service): each call on one line (avatar, name,
  preferred, the advisory `Booked: …` / `Pencilled: …` tag, no email; then role · window · the rate per
  unit `rateText`, ABSENT below the pay line, never `$0`), its status menu and a ⋯ built by
  `crewActions` (Edit assignment, Send / Resend offer, Message, Download .ics, Remove from this job).
  Under every call list: `+ Add crew` (`· n needed` when short), `Send n offers` when calls are PENDING,
  and `Request availability` (absent for a caller who cannot edit crew). On desktop a crew call is not
  a selectable row; crew bulk verbs live in the Crew view.
- **Manual status**: every crew status word is a menu (`CrewStatusMenu`) of the other statuses, from
  the ONE verb table (`canCrewCall(status, "set")`), with the note "Sets the status. Nobody is emailed."
  It calls `crewAssignmentsWrites.setStatusManyNative`; the toast's Undo is `undoSetStatusManyNative`
  (ids + forward audit ids only; author, window, once, compare-and-set; a call changed since is kept
  and named). `Send offer` stays a separate ⋯ verb that emails, confirms first and has no Undo.
- **Crew view** (`crew-view.tsx`, replaced By person and the Project crew table, so no one is listed
  twice): one `LineRowList` grouped by the day each call starts (`Whole job` last for calls on no
  service; managers first in a group), columns Name (★ PM, preferred, no email) · Role · Service · When ·
  Status · ⋯. Header: `n on the job · n confirmed · est. labour $x` (labour only when every row carries
  pay), `Send n offers`, `Message crew`, red `+ Add`. Request availability and Call sheet stay in ⋯.
- **Add crew** (`add-crew-sheet.tsx`, replaced the Pick crew sheet): `To` (a service of this job, or
  `The whole job, no service`), `Add as` (`Pending — offer later` / `Confirmed — already booked`), a
  role filter, the ranked roster, and `+ New crew member` inline (first, last, phone, email; the People
  crew create with its own exact Undo, then the new person is picked). Save is ONE
  `crewAssignmentsWrites.createManyNative` call (with `serviceId` and `status`); its toast's Undo is
  `undoCreateManyNative`. Nobody is emailed: offers are sent separately.
- **Search** (`Find…` in ⋯) filters services by title, where, note, type, role or crew.
- **Project timeline PDF** in the page menu (`/api/documents/timeline/<id>`).
- `whereLine` (`service-rows.ts`) is now only the printable runsheet's line; the tab's sub-line is
  `serviceSubLine` (`day-card-model.ts`), which drops the venue address when the service is at the venue.

## What the day-card layout dropped (2026-12, direction A)

- The facts strip (Rental · Load in · Load out · Venue · Site contact). The dates are `Edit dates` in ⋯
  and each day's tag; the venue is the headline's sub-line; the site contact is `Site contact` in ⋯.
  The venue's access note is no longer on this tab (it stays on the location and the call sheet).
- The `Timeline` / `Crew` view words, the needs line and the lane `Filter ▾` in the toolbar: the needs
  live in the headline, Find and Filter in ⋯, and `Crew n` / `By day` is the one view switch.
- The type glyph column and the `on quote` micro-label (the type word is in the sub-line).
- The footer totals (`FooterTotals`): the same `logisticsTotalLines` print once in the headline's
  sub-line.
- Crew as selectable child rows, open by default: crew fold into the panel, every service starts
  folded, and crew bulk verbs are the Crew view's.
- The phone's day chips and per-day crew footer (`Offer all` / `Call sheet` / `Message crew` stay in ⋯).

## Not built (deferred)

- `Message these crew` for ONE service from the crew panel's links (it is on the service row ⋯).
- A freshly quick-added service with a headcount does not auto-open Add crew on save.
- Adding a person to SEVERAL services at once (Add crew takes one `To`).

## Backend lane BK-L (2026-12)

- **Message these crew** (service row ⋯): `sendBulkMessage(projectId, message, { serviceId })` in
  `src/server/crew-communication.ts`. Recipients are derived server-side from that service's crew calls (not
  declined / cancelled, one email per person, capped at `MAX_CREW_MAIL_BATCH`); the text is bounded by
  `crewMessageSchema`; one audit row. Crew only, never a client. It confirms first (the dialog says so) and has NO Undo
  (mail cannot be unsent).
- **Duplicate** (service row ⋯): `projectServicesWrites.duplicateServiceNative` copies one service onto the same job and
  version as PLANNED with NO crew calls (a copied call would double-book a person) and no crew-derived cost/charge; the
  typed price copies, a pricing-locked job lands at $0. Exact Undo `undoDuplicateServiceNative` (ids only; refuses once the
  copy was edited, got crew or was linked). The audit row is `recordRowOp`.
- **`preferred`** is an optional boolean on `crewAssignments` ("preferred crew for this job"), set only by
  `crewAssignmentsWrites.setPreferredNative` (false is stored as ABSENT) with an exact Undo. It is NOT the person's
  PREFERRED availability block (a derived fact about a day, used to rank the Add crew sheet).
