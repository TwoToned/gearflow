# Job › Logistics (UX Phase 5a)

The project detail's **Logistics** tab (`?tab=logistics`; `?tab=services` still resolves). It
replaced `ServicesPanel` + `CrewPanel` ("Labour & logistics"). Spec:
`docs/designs/ux-unification-2026-10.md` §8 (both dated notes). Code:
`src/components/projects/logistics/*`, pure model `src/lib/logistics-model.ts`,
`src/lib/logistics-transport.ts`.

## Shape

- **Facts strip** (`facts.tsx`): Rental, Load in, Load out, Venue (+ access note), Site contact.
  Dates open the **dates sheet** (`dates-sheet.tsx`).
- **Toolbar** (`lane-bar.tsx`, the redesign 2026-12): two view WORDS, `Timeline` and `Crew n`, the
  derived needs line (`needsLine(totalsOf(services))`; clicking it filters the timeline to Needs crew),
  then search (`Find a service or person`), `Filter ▾` (`LaneFilter`: All · Transport · Site · Labour ·
  Needs crew, Timeline only), the page ⋯ and the red `+ Add  A`. In the Timeline `+ Add` adds a service;
  in Crew it opens Add crew for the whole job. View, lane and day are local state.
- **Timeline** (`timeline.tsx`): one list per day under a day header (counts, no money), one
  `LineRow` per service with fixed one-line columns (When · Service · Crew · Charge · Status · ⋯; short
  facts never wrap, the title and role chip ellipsise). Crew are child rows under their service, OPEN by
  default (`useServiceExpansion` tracks the closed set). Row selection is always-on checkboxes; the
  **bulk bar** acts on ticks (`Add crew · N short`, `Send N offers`, `Confirm N`, `Set status…`,
  `Delete`).
- **Add service** (`add-service.tsx`, `use-quick-add.ts`): see "Adding a service" below.
- **Phone day mode** (`day-mode.tsx`): day chips, then cards; each card lists its crew (name, role ·
  rate, status menu) and `+ Add crew`. Search and Filter live in the page ⋯ on a phone
  (`withPhoneFindAndFilter`: `Find…` reveals the search field, `Filter ▸` ticks the lane). Replaces
  `/runsheet` (redirects to `?tab=logistics&print=1`). `print-runsheet.tsx` keeps the printable view.
- **Footer** (`FooterTotals`): `On quote · Cost · Margin` once, derived from the services summary.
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

A sub-hire order linked to the job shows two read-only rows on the timeline and day mode:
`Collect from <supplier> · SH-xxxx` on `hireStart`, `Return to <supplier> · SH-xxxx` on `hireEnd`
(`subHireStops` / `mergeStops`). They are NEVER stored as services and carry no money, no checkbox
and no status; the only action is **Open order** (the existing `SubHireOrderDialog`). Cancelled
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

- **Service row crew cell** (`crew-ui.tsx` `CrewCell`, model `crewCellModel`): ONE line: role chip
  (truncates), avatar stack ringed by status, `3 of 4`, a red `1 needed`, an amber `3 to offer`.
- **Crew rows under a service** (`crew-children.tsx`): each call is an `actioned` child (avatar, window
  in the When column, the advisory `Booked: …` / `Pencilled: …` tag, the rate per unit `rateText`,
  ABSENT below the pay line, never `$0`), its status menu and a ⋯ built by `crewActions` (Edit
  assignment, Send / Resend offer, Message, Download .ics, Remove from this job). Under EVERY service:
  `+ Add crew` (`· n needed` when short), `Send n offers` when calls are PENDING, and `Request
  availability`.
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
- **Day header** adds the day's charge on the quote (`dayChargeTotal`, never a cost). **Toolbar
  search** filters services by title, where, note, type, role or crew.

## When and Charge cells, type glyph, Expand all (second fidelity pass)

- **When cell** (`WhenCell`): the window in mono, and the truck's own time as a blue micro-line (`drop
  07:00`, `client collects 10:00`). With the cell present the truck time leaves the where-line
  (`whereLine(s, { truck: false })`); phone cards still read it from the where-line. A client row's
  where-line also prints the contact phone.
- **Charge cell** (`ChargeCell`): the price, an `on quote` micro-label, and with `Show cost` and a
  server-sent cost, `cost $380 · 37%` (margin % of the charge, red when negative) UNDER it. There are
  no Cost / Margin columns any more; the table reads `When` (the list's `leadColumn`, before the title: `logisticsLeadColumn`) then `Crew · Charge · Status`. An unpriced
  service with a cost reads `internal`, never `$0`. Cost is absent below the pay line, so the line is.
- **Type glyph** (`TypeGlyph`, lucide icon per type) through `LineRowList`'s `leading` slot.
- **Expand all / Collapse all** in the page menu (only when some service has crew rows) are real state: `useServiceExpansion`
  (`logistics-state.ts`) owns the controlled `RowExpansion` handed to the timeline's `LineRowList` (every service starts open;
  it records the CLOSED set); `use-expand-all.ts` (the DOM-click workaround) is gone.
- **Where-line node** (L8, `where-subtitle.tsx`): a pin, the same `whereLine` words and a `Directions` link when the service has
  coordinates, as the row's node `subtitle`.
- **Crew rows** (L1): each call is an `actioned` child: the avatar is the `lead`, its window prints in the When column, it has its
  own select box and its verbs in the row ⋯ (not inside the status cell). A crew call ticked alone takes the crew bulk verbs
  (`buildBulk`); ticked with services, the services win.
- **Project timeline PDF** in the page menu (`/api/documents/timeline/<id>`).
- **Facts strip**: `Thu 12 – Sat 14 Nov` with a `3 days` sub-line; Load in / out carry the weekday.

## Not built (deferred)

- `Message these crew` for ONE service from the crew rows' footer (it is on the service row ⋯).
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
