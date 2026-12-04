# Job › Logistics (UX Phase 5a)

The project detail's **Logistics** tab (`?tab=logistics`; `?tab=services` still resolves). It
replaced `ServicesPanel` + `CrewPanel` ("Labour & logistics"). Spec:
`docs/designs/ux-unification-2026-10.md` §8 (both dated notes). Code:
`src/components/projects/logistics/*`, pure model `src/lib/logistics-model.ts`,
`src/lib/logistics-transport.ts`.

## Shape

- **Facts strip** (`facts.tsx`): Rental, Load in, Load out, Venue (+ access note), Site contact.
  Dates open the **dates sheet** (`dates-sheet.tsx`).
- **Lanes** (`lane-bar.tsx`): All · Transport · Site · Labour · Needs crew, plus a By person view and
  a derived `needs you` line (`needsLine(totalsOf(services))`). View, lane and day are local state.
- **Timeline** (`timeline.tsx`): one list per day under a day header (counts, no money), one
  `LineRow` per service. The when / crew / on quote / status columns are facts; crew are read-only
  child rows under their service (LineRow children carry no actions, so crew verbs live in By person).
  Row selection is always-on checkboxes; the **bulk bar** acts on ticks (`Pick crew · N short`,
  `Send N offers`, `Confirm N`, `Set status…`, `Delete`). Status is a row ⋯ item (not a pill menu).
- **AddBar** (`add-service-bar.tsx`, `use-quick-add.ts`): by type and template; Call is a Bump in /
  Bump out choice.
- **Phone day mode** (`day-mode.tsx`): day chips, cards, the day's crew; replaces `/runsheet`
  (redirects to `?tab=logistics&print=1`). `print-runsheet.tsx` keeps the printable view.
- **Footer** (`FooterTotals`): `On quote · Cost · Margin` once, derived from the services summary.
- **Pick crew** (`pick-crew-sheet.tsx`): preferred → available → pencilled → booked, advisory only;
  nothing blocks a double booking. Send offers goes through the `sendCrewOffers` server action.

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
vehicles derived from its services, trips), **Crew** (role, needed, the rate table, `Pick crew`, `Send
offers`, `Confirm all accepted`), **Money** (charge, discount, cost, live derived margin, charge-rate
override, Xero coding) and **Notes**. It replaced `ServiceDialog`; every field and gate survived: the
pricing lock still wraps charge / discount / cost in `LockedField` (the charge-rate override stays
unwrapped because the server does not gate it), cost and margin are manager-only, conflict badges and the
non-gating clash count stay.

The sheet only EDITS (the AddBar creates the row first). The form is seeded once per open, keyed by
service id, so a live push never overwrites typing. Two write paths, stated in the Crew hint: Pick crew,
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

## Crew rows, the crew cell and Project crew (UX fidelity pass)

- **Service row crew cell** (`crew-ui.tsx` `CrewCell`, model `crewCellModel`): role tag, avatar stack
  ringed by status (4 then `+n`), `3 of 4`, a red `1 needed` and an amber `3 to offer`. The status
  is a word that opens its own menu (`StatusMenu`); both are desktop `cells` over the unchanged
  `facts`, so the phone and the tests still read the facts. The red `n needed` flag by the title is
  only the fallback when there is no crew cell. The service's note prints after the where-line.
- **Expanded crew rows** (`crew-children.tsx`): each call is a child row with its avatar and window,
  the advisory `Booked: …` / `Pencilled: …` tag, the rate per unit (`rateText`: `$450/day`,
  `/hr`, `flat`; ABSENT below the pay line, never `$0`), a status word that is a menu, and a ⋯ built
  by `crewActions`: Edit assignment, Send / Resend offer (the ONE verb table `canCrewCall`: PENDING
  sends, OFFERED resends), Message, Download .ics, Status ▸, Remove from this job (confirm). Offers
  email the crew, so they confirm first and toast with no Undo. Beneath the rows: `+ Add crew · n
  needed` (the Pick crew sheet) and `Request availability`.
- **Project crew** (`project-crew.tsx`): under the timeline on desktop, a summary line (`6 on the
  job · 3 confirmed · est. labour $x`, labour only when every row carries pay), `Offer all · n`,
  `Message crew`, `Request availability`, `Call sheet`, and a table: Name (★ PM, no email) · Role ·
  Service · When · Availability (the same advisory conflict flags) · Rate (only when pay was sent) ·
  Status menu · ⋯, in phase groups. No checkboxes there: the bulk verbs stay in By person.
- **Day header** adds the day's charge on the quote (`dayChargeTotal`, never a cost). **Toolbar
  search** `Find a service or person` filters services by title, where, note, type, role or crew.
  **Phone day mode** gains the `Tuesday 11 November · n services` heading, a role and rate sub-line
  and a status menu on the day's crew, and a footer (`Offer all · n`, `Call sheet`, `Message crew`).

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
  (`logistics-state.ts`) owns the controlled `RowExpansion` handed to the timeline's `LineRowList`; `use-expand-all.ts` (the DOM-click
  workaround) is gone.
- **Where-line node** (L8, `where-subtitle.tsx`): a pin, the same `whereLine` words and a `Directions` link when the service has
  coordinates, as the row's node `subtitle`.
- **Crew rows** (L1): each call is an `actioned` child: the avatar is the `lead`, its window prints in the When column, it has its
  own select box and its verbs in the row ⋯ (not inside the status cell). A crew call ticked alone takes the crew bulk verbs
  (`buildBulk`); ticked with services, the services win.
- **Project timeline PDF** in the page menu (`/api/documents/timeline/<id>`).
- **Facts strip**: `Thu 12 – Sat 14 Nov` with a `3 days` sub-line; Load in / out carry the weekday.

## Not built (deferred)

- Checkboxes on the crew child rows (`LineRow` only ticks accessory children), a child-row `leading`
  avatar slot, Duplicate service, `Message these crew` for ONE service (the message write is
  project-wide), a `preferred` tag on a call, the pin / truck icons and the directions link in the
  where-line (`LineRowData.subtitle` is a string), the `When`-first column order (`LineRow` always
  renders the title column first), a grouped `+ Add service ▾` menu (spec §5.5 keeps the AddBar chips).

- A freshly quick-added service with a headcount does not auto-open the picker on save.
- Crew rows with checkboxes under a service (see above); bulk verbs stay in By person.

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
  PREFERRED availability block (a derived fact about a day, used to rank the Pick crew sheet).
