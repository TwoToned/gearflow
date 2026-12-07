# Job › Logistics redesign (services and crew) — design

Date: 2026-12-05. Status: direction approved by the owner on the mockup
(`docs/designs/logistics-redesign/mockup.html`, three rounds: plain menu with no
checkboxes, "your own" plus templates kept, then the same popover as adding gear).

## Why

The owner: "the new services system sucks. It looks messy and is hard to understand.
When i try to add a service, it makes me click on one but then also search for it???
And i lost the ability to manage crew on jobs, like sometimes i wanna manually set the
status of the crew or just add crew adhoc etc."

What the live tab showed (Active End Of Year Concert, 5 Dec 2026):
- short facts wrap (When `13:00 – 23:00` over three lines; Role / Service / When in
  Project crew squeezed while Name takes the rest);
- the crew are listed twice (under each service, again in Project crew);
- adding is two controls (type tabs AND a search box under the list);
- `+ Add crew` only exists under a service that is short; nothing adds a person to the
  job without a service; the status menu lives in the table at the bottom;
- the toolbar search is cut, `internal` prints in the figure font, a Rate header shows
  with no figures.

## Goals

1. Adding a service is ONE action, built like adding gear: the red `+ Add` (shortcut
   `A`) opens Equipment's own `AddBarCommand` popover with the default kinds and the
   org's templates listed on open, a typed name offered as "your own" service; picking
   one creates it with the quick-add defaults and opens the service sheet.
2. Crew are managed on the job: shown under their service by default, `+ Add crew` under
   every service, a person can be added to a service or to the whole job, as Pending or
   Confirmed, including someone not yet in the crew list; a call's status is set by hand
   from a menu on every crew row.
3. Rows never wrap short facts; one calm list per view.

## Non-goals

- The facts strip, the dates sheet and the service sheet's sections stay as they are.
- No change to how offers are emailed (`sendCrewOffers`), the crew planner, the call
  sheet or the PDFs.
- No new service types.

## Anti-goals

- No second transition table, no second add-crew write, no client-supplied "restore to".
- No crew pay below the pay line (rates, est. labour, cost lines stay absent, never $0).
- No mail as a side effect of setting a status or adding crew.

## Approaches considered

- **A. Reuse Equipment's add popover (`AddBarCommand`) with a browse-all mode — chosen.**
  Cohesive with adding gear (owner asked), one component, one keyboard model.
  Needs two small additive props on the shared command (browse with no kinds, an
  optional section heading per result).
- B. A bespoke Radix dropdown menu of types. Simpler, but a second "add" idiom next to
  Equipment's; rejected after the owner asked for cohesion.
- C. Keep the AddBar under the list and only fix the chips. Leaves the tab-then-search
  confusion the owner named; rejected.

For crew status: **extend the one table (`canCrewCall`) with a `set` verb** and add ONE
bulk write with an exact `fieldEditUndo` Undo, instead of the current client-side
"replay the old statuses" Undo over `bulkStatusNative` (which has no server Undo).

For adding crew: **extend `createManyNative`** (the Crew list's `Assign n to job…`,
already one transaction with an exact Undo) with an optional service and an initial
status, rather than the Pick crew sheet's loop of single `createNative` calls with no
Undo.

## Design

### Desktop toolbar (Timeline and Crew)
`Timeline · Crew n` words, the derived needs line, then right-aligned: search (`Find a
service or person`, wide enough to read), `Filter ▾` (All / Transport / Site / Labour /
Needs crew: the old lane words), ⋯ (page menu, unchanged), red `+ Add  A`.
In the Timeline `+ Add` adds a service; in Crew it opens Add crew.

### Add service popover
`AddBarCommand` in a Popover (desktop) / BottomSheet with the pinned red `+ Add service`
(phone), as Equipment does. On open, no query: section `Services` (Delivery, Pickup,
Bump in, Bump out, Labour, Client pick up, Client drop off, Other), section `Templates`
(the org's active service templates). Typing filters both; a typed name that matches no
default exactly adds a last row `Add "<name>" as your own service` (type MISC, that
title). Enter / click: create via the existing quick-add defaults, close the popover,
open the service sheet on the new row. Toast: `Added <title> · <day>` with an exact
server Undo (`undoCreateServiceNative`, ids only, refuses once edited / crewed /
linked — the same rule as Duplicate's Undo, one shared helper).

### Timeline rows
Day head as a band (the list's section-head look). Columns, fixed and one line each:
When (mono `08:00–14:00`, truck time underneath), Service (glyph, title, type word,
where-line; ellipsises), Crew (role chip truncates, avatars, `n of m`, `n needed`),
Charge (`$500` + `on quote`; `internal` in the body font), Status (menu), ⋯.
Crew children are OPEN by default; each: avatar, name, role, the call's window in the
When column, rate (pay line only), status menu (manual set), ⋯. Under every service a
`+ Add crew` link (`· n needed` when short, `· Send n offers` when there are pending).
The Project crew table under the timeline is removed (it is the Crew view).

### Crew view
Replaces By person and Project crew: one `LineRowList` grouped by day of the call
(`Whole job` for calls with no service), columns Name (avatar, ★ PM, `no email`) · Role ·
Service · When · Status · ⋯, every cell one line. Header line: `n on the job · n
confirmed · est. labour $x` (labour only when pay was sent for every row), buttons `Send
n offers`, `Message crew`, red `+ Add`. Request availability and Call sheet stay in ⋯.
Checkboxes and the crew bulk bar as today.

### Add crew sheet
The Pick crew sheet, grown: `To` (a service of this job, or `The whole job`), `Add as`
(`Pending — offer later` / `Confirmed — already booked`), role filter, ranked roster
(unchanged ranking and advisory conflict badges), `+ New crew member` inline (first,
last, phone, email; the existing People crew create with its own exact Undo; the new
person is then picked). Save = ONE `createManyNative` call; its toast's Undo is
`undoCreateManyNative`.

### Manual status
Every crew status word is a menu of the other statuses (Pending, Offered, Accepted,
Confirmed, Declined, Cancelled, Completed) with the note "Sets the status. Nobody is
emailed." It calls `setStatusManyNative`; the toast's Undo calls
`undoSetStatusManyNative` (ids + forward audit ids only). `Send offer` stays a separate
⋯ verb (emails, confirms first, no Undo).

### Phone
Day chips, then cards: time on one line + status, title, where, crew lines with status
menus, `+ Add crew`. Search and the filter move into ⋯. Pinned red `+ Add service`
opens the same command as a bottom sheet.

## Server

1. `convex/lib/crewCallTransitions.ts`: verb `set` (manual override) — FROM every
   status; `canCrewCall(status, "set")`. Menus and the write read it.
2. `crewAssignmentsWrites.setStatusManyNative({ orgId, ids, status, now, actor,
   auditId })` → `{ changed: {id, auditId}[], skipped: string[] }`: per call, skip when
   not this org's / same status / `!canCrewCall(_, "set")`; patch `status` (+
   `confirmedAt/confirmedById` stamped when moving to CONFIRMED with none);
   `recordFieldEdit` per call (fields `status`, `confirmedAt`, `confirmedById`), audit id
   `${auditId}:${id}`. The offer link needs no clearing: `/api/crew/respond/[token]`
   answers only an OFFERED call. No recalc: `recalcServiceCostFromCrew` sums
   `estimatedCost` whatever the status, exactly as `bulkStatusNative` assumes.
   `danger: "medium"`.
3. `undoSetStatusManyNative({ orgId, items: {id, auditId}[], now, actor })` →
   `{ restored, kept }` per call through `undoFieldEdit` (author, window, once,
   compare-and-set). `danger: "medium"`.
4. `createManyNative` gains optional `serviceId` and `status: "PENDING" | "CONFIRMED"`.
   With a service the server reads the service (org-checked, same project) and takes
   its dates, crew times (`deriveCrewTimes`), phase (`serviceTypeToPhase`) and role
   (item role wins), skips a member already holding a live call ON THAT SERVICE (not
   the job), and recalcs the service's cost/charge. CONFIRMED stamps
   `confirmedAt/confirmedById`. The forward audit details record `createdStatus`.
   `undoCreateManyNative`'s `whyCallStays` compares to `createdStatus` and allows a
   service call (recalcing that service after delete).
5. `projectServicesWrites.createServiceNative` writes its audit row with `recordRowOp`
   (op add); new `undoCreateServiceNative` shares the duplicate Undo's helper.
6. Registry / docs / MCP regenerated (`api:registry`, `api:docs`, `api:mcp`).

## Tests

- convex-test: `set` verb table; setStatusMany + its Undo (author, once, changed-since,
  cross-org); createMany with service + CONFIRMED + Undo; createService
  Undo refusals.
- jsdom smoke: the add popover opens, lists defaults and templates, a typed name offers
  "your own", picking calls create and opens the sheet; a crew status menu opens and
  sets; the Add crew sheet renders with To / Add as / New crew member; the Crew view
  renders grouped rows; phone day mode renders crew lines.

## Docs

FEATUREDOCS/84 (shape, add, crew view, manual status), FEATUREDOCS/31 (manual status,
add crew to a service / job, the `set` verb), DESIGN.md (Logistics row columns),
CLAUDE.md crew-planner paragraph (the `set` row), the API skill if a curated tool's
args change (they don't: createManyNative is not curated — verify).

## Left to the builder

Exact pixel widths, copy of hints, icon choices per type (lucide: Truck, Building2,
ArrowDownToLine, ArrowUpFromLine, HardHat, Wrench, Bookmark, Plus).
