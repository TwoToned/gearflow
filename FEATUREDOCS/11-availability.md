# Availability & Overbooking Engine

> UI naming (UX Phase 0, D7): the `/availability` page and its nav/palette entries are labelled **Schedule**; the route, code and this doc keep "availability". The crew availability-blocks tab keeps its name.

> _Owner: Jayden Nawotka · Last reviewed: 2026-11-26 (review quarterly — POLICY.md R-5.5)_

## The Schedule page (UX Phase 18, `/availability`: Jobs and Gear)
`src/app/(app)/availability/page.tsx` is a thin route over `src/components/schedule/`. The six-week grid, the Agenda
view, the busy-day tint and the 3-lane `+n more` cap are gone (D82, D83); the Gear view (D81) and the bulk Confirm /
Move dates verbs (D84) follow in later slices.
- **State is the URL**, parsed by one Zod schema (`src/lib/schedule-url.ts`) plus the shared list codec: `zoom`
  (`week` default, `month`), `date` (normalised to the week start by the ORG's week start, `useOrgWeekStartsOn`, or the
  1st of the month), `day` (opens the day sheet; on a phone it picks the day chip), `job` (opens the job sheet), the strip
  `seg` (`all · confirmed · pencilled · clashes`), `q`, and the `status`, `pm`, `category`, `model` filters. Junk is
  dropped; the old `?search=` global-search link is rewritten once into `?q=`; `?date=` (⌘K "Schedule at <date>") still lands.
- **Month is the real calendar month** (28–31 slim columns, one row per job), never six weeks. Week and Month are the
  same timeline with a different column count. Days are UTC `YYYY-MM-DD` keys, like the crew planner.
- **A phone is always one week of day chips** and the jobs of ONE day as cards (day mode is the agenda, D82); zoom and
  the grid are hidden. Every job of a week is on at least one day (pinned in `schedule.test.ts`).
- **The bar is the RENTAL window** (as before, `projectMatchesCalendarWindow`); the gear words come from the PROJECT
  window the engine reads. Held = a quiet raised bar; pencilled = dashed, hatched, holds nothing. Colour lives only in
  the status dot-word and the `clash` / `would clash` word.
- **A row's client line** (timeline label, phone card, day sheet) goes through `clientUnderJob` (`src/lib/row-names.ts`,
  shared with the Jobs list): a client whose name only repeats the job's name is not printed twice. The job sheet's labelled
  `Client` fact always prints it.

### Selection, `Confirm n` and `Move dates…` (D84, slice 3)
Always-on checkboxes in the Jobs timeline's label column (header = every job shown, shift-click a range) and on the phone
cards; ticks count only while their job is still SHOWN. The bulk bar (`BulkBar`, replacing the sticky `+ New job` on a
phone) offers `Confirm n` (the ticked QUOTED jobs) and `Move dates n…` (the ticked jobs whose dates are not locked); a verb
that applies to none, or that the caller cannot use (`project:update`), is absent. The same two verbs sit in the row ⋯
(`Confirm…`, `Move dates…`, edit group, absent when they do not apply) and the job sheet. There is NO new write path:
- **Confirm** runs `useConfirmStatusGate` (the Jobs list and job header's own gate), whose ONE `onProceed` is
  `updateStatus(id, "CONFIRMED")` (`updateStatusNative`, with its own server gates). No clash: no UI change. A clash raises
  the existing `ConfirmStatusImpactDialog` for that row: Cancel skips only that row (`kept as Quoted`), `Confirm anyway`
  proceeds. A server refusal skips the row with the server's own message. Undo is `useRestoreJobStatuses`, extracted from
  the Jobs list (`use-restore-job-statuses.ts`, one closure for both): exact rows, live-status guarded, rows left alone are
  NAMED. It restores the STATUS only: the pricing snapshot and `pricingLocked` a Confirm raised stay (same as the Jobs list).
- **Move dates** moves the rental window and a SET job window by the same whole calendar days (UTC), times untouched
  (`src/lib/schedule-move.ts`); services and crew calls keep their dates (the Logistics tab moves them). It runs
  `useDateMoveGate` (now taking an optional per-call target so ONE gate and ONE `onProceed` serve a batch), whose
  `onProceed` is `updateSchedule(id, patch, { lockDates: true })`, the same `updateNative`. The heads-up is the existing
  `DateMoveImpactDialog` (button `Move anyway`). Undo is `undoUpdate` per recorded audit id (`undoUpdateNative`: restores
  exactly the fields that edit changed, refusing if any changed since; a refusal names the job in the toast).
- **The Schedule opts into a server refusal (`lockDates`); other writers can still move deployed dates.** `updateNative`
  takes an opt-in `lockDates` flag, and the Schedule's Move always sends it. With it, a date change on a job whose gear is out
  (`CHECKED_OUT`, `ON_SITE`) or that is finished (`RETURNED`, `COMPLETED`, `INVOICED`, `CANCELLED`) is refused with
  `DATES_LOCKED`, so a hidden or stale menu cannot move one. The rule is one function (`convex/lib/projectDatesLock.ts`),
  imported by the menus only to hide what the server would refuse. It is NOT a lock on the job: the job edit sheet, the
  Logistics tab and the API / MCP / Mira can still move a deployed job's dates (extending a hire is a real need), and
  spec §9o.5 only asks the sheet to SAY the dates are locked (it does, in words). Making it the default is an owner call.
  The flag is recorded on the move's audit row, so its exact Undo honours the same rule: if the job has been deployed since,
  the Undo refuses with `DATES_LOCKED` rather than rewriting a deployed job's dates.
- A bulk verb runs on at most 50 jobs (`MAX_SCHEDULE_BULK`, a clear message past it; the server still gates every row).
- One `announceListWrite` toast per batch, skipped rows NAMED and grouped by their own reason
  (`skipped #2370: Dates are locked while the gear is out; #2337: kept its dates`), ONE Undo closure.
- **Gear selection (§9o.5):** every model row has an always-on checkbox (shift-click range) and a ⋯ (`buildScheduleGearRowActions`:
  Open model, Overbookings, `Sub-hire n…` only while hard-short and with `subHire:create`); the bulk bar's `Sub-hire n short`
  (`buildScheduleGearBulkActions`) opens `SubHireShortDialog`, which lists each ticked short model with the jobs causing it and
  opens that job's Equipment tab. It writes nothing: a cover is written by `coverShortfallNative` there (a cover needs a
  supplier and price, so it cannot be one blind bulk write, FEATUREDOCS/65). The peak shortfall is `peakShort`
  (`src/lib/schedule-gear-short.ts`), derived from the grid's own cells.
- **Follow-up (not built):** a `Sub-hire requested` row on the model-day sheet.

### The Gear view (D81, `?view=gear`)
Head words `Jobs  Gear` (links that keep the range and filters and drop the strip and the open sheets). The head has no
sub line: the range is the toolbar's, the counts are the strip's and the body's corner cell (`3 jobs`, `16 models`), so
none is printed twice. `scheduleBoard.grid`
returns, for every model a job holds or pencils in the range, the free count per day. **It is the same read, budget and
claim math as the Jobs view** (`convex/lib/gearGrid.ts` on `loadSchedule`'s inputs), never a second formula and never a
day-granular sum. Rental dates are datetimes, so a day is an INTERVAL: stock 1, A ends 10:00 and B starts 14:00 is not
short. A cell is read off the board's own claims and sweep (`aggregateDemandByModel`, `sweepModelConflicts`: FCFS, hard
before pencilled, `stockBackedQty`, held statuses from `HARD_PROJECT_STATUSES`, stock from `computeStockBreakdown`) over
the day's interval: `held` = the PEAK concurrent held demand inside the day, `free = effective − held`, `short` = the
board's peak hard overage inside the day, `atRisk` = its peak pencilled overage. So "short on D" holds exactly when the
Overbookings board and the Jobs `clash` word have a conflict overlapping D. Pinned in `convex/gearGrid.test.ts`: the
10:00 / 14:00 case, a genuine same-day overlap, and a seeded property test against `computeGearShortageBoard` over 300
random datetime windows (serialised and bulk stock, sub-hire, SALE, cancelled, optional and off-inventory lines).
The row also carries the board's conflict stretches (`shortSegments`, `riskSegments`), so the sheet lists exactly the jobs
that do not fit.
- **Cells.** A plain day prints the number (faint when nothing holds it); a shortfall prints a red `short 2` with
  `held 14` under it; a pencilled risk prints the free number amber with `pencilled −2`; Month shrinks a cell to the
  number (`−2`). A cell the read could not cover prints `—` / `not checked`, never a number: a model whose stock was beyond
  the budget (the whole row), every model on the days an unread job covers, everything when the alive scan was cut.
- **Strip** `All · Short · At risk` (counts of models, following the range and filters). Status and PM narrow the rows to
  models those jobs hold; the numbers stay the whole org's. Rows are grouped by category and list only models with a
  claim inside the days shown (the claim range is wider, so a model only the widening reached has no row).
- **Model-day sheet** (`?cell=modelId:day`): Serviceable, Held, Free; `Held by` and `Pencilled, holds nothing` rows (each
  opens the job sheet; the Jobs read runs only while a `?job=` is open); `would be short 2 if #2350 confirms`;
  `Sub-hire n…` (a hard shortfall, `subHire:create`) opens the Overbookings board's own prefilled
  `SubHireShortfallDialog` (the cover itself is written on the job's Equipment tab, `coverShortfallNative`);
  `Overbookings ›`; `Open model ›` (`model:read`). A verb the caller cannot use is absent.
- **Phone**: day chips (`Wed 12 · 1 short` red) and the models of ONE day as cards (`short 2` or `9 free`).
- **Follow-up (not built):** a `Sub-hire requested` row on the sheet (the board still shows the shortfall until the gear arrives).
- A model whose doc the budget could not read is a row named `Model not loaded` with every cell unknown; a cut read with no rows says it could not check, never that nothing is booked.
- **A status-less job is alive** to the board (`candidateBoardProjects` reads it as pencilled), so the alive scan also reads
  `status: undefined` (its own index value) from the same budget: its demand is never missed.

### `scheduleBoard.jobs` — one definition of clash, one budget
`convex/scheduleBoard.ts` returns the jobs whose rental window overlaps a range (at most 62 days) with each job's derived
state. It is NOT a second availability formula: `convex/lib/scheduleBoard.ts` runs the Overbookings board's own
`aggregateDemandByModel` → `sweepModelConflicts` (FCFS, hard before pencilled, `stockBackedQty` demand,
`effectiveStockForModel` stock). The ONE rule for the words:
- `clash` — a job that HOLDS its gear (`HARD_PROJECT_STATUSES`) has a claim that does not fit on some day;
- `would clash` — a job that does NOT hold its gear (pencilled) has a claim that would not fit if it were confirmed;
  a held job's own optional line never prints either word;
- `unknown` ("not checked") — the check could not run for this job. It is never shown as "no clash".
Each clash row carries the model, the job's own shortfall, the run and the other jobs on it (the job sheet prints them).

**Bounded by ONE `ReadBudget`** (`convex/lib/scheduleFetch.ts`, 14,000 documents, no whole-set read, no new
`r9.8-ok`): projects, live lines, models, their units and client names all draw from it.
- **Gear claims never depend on history.** Every ALIVE job (enquiry through on site) is read through the existing
  `by_organizationId_status` index, so a hire that started years ago still counts. Only the display of FINISHED jobs
  reads by start date: jobs that start inside the window first (complete), then older ones nearest-first under their own
  allowance.
- **A job's word does not depend on the view.** The claim range is the view widened to the whole project window of every
  alive job drawn in it, so the same job reads the same in Week, Month and a deep link.
- **Never a confident `none` from an incomplete read.** `unknown` ("not checked") is returned for a job whose lines
  exceeded the per-job cap or the budget (the exact-spend case included), on a model whose stock the budget could not
  cover, and for EVERY alive job when the alive scan itself was cut (`claimsComplete: false`).
- **The legend** under the board (`Solid bar holds gear · …` / `Free = …`) shows only when the board has something on it: an
  empty week has nothing to explain.
- **`truncated`** is true whenever any part of the read was incomplete (a finished older job missing, any job's lines or
  model's stock unread, the alive scan cut); the page prints a note.
Pinned in `convex/scheduleBoard.test.ts` (each guard mutation-proven). The query is read-only, `danger: "low"`,
`requireOrgReadFor` + `callerMayRead("project")`.

## The Two-Window Date Model (WS2 #941)

Locked decision: a project carries exactly two windows, both optional and both
nullable-per-side:

- **Rental** (`rentalStartDate`/`rentalEndDate`) — the chargeable window.
  **Pricing reads this directly** and is untouched by WS2 (a separate
  workstream, #943).
- **Project** (`projectStartDate`/`projectStartTime`/`projectEndDate`/
  `projectEndTime`) — the gear-committed window (when equipment actually
  leaves/returns the warehouse — the old load-in/load-out role). **Blank by
  default** on most projects; when unset it falls back to the rental window.

**`getProjectWindow(p) → {start, end}`** (`src/lib/project-window.ts` +
byte-for-byte duplicate `convex/lib/projectWindow.ts`, pinned by a cross-import
parity test) is the ONE authoritative resolver: `projectStartDate ??
rentalStartDate`, `projectEndDate ?? rentalEndDate` — each side independently.
**Availability and conflict detection read this window, never the rental
window directly.** The old `loadInDate`/`loadOutDate`/`eventStartDate`/
`eventEndDate` fields are **deprecated** (kept, unwritten, for one rollout
cycle — narrowing is a follow-up once every consumer + the backfill are
confirmed complete). A one-time paginated backfill
(`convex/backfillProjectWindow.ts`, driver
`scripts/convex-backfill-project-window.ts`) copies `projectStartDate ⇐
loadInDate` / `projectEndDate ⇐ loadOutDate` (times carried) for existing
projects; `eventStartDate`/`eventEndDate` are dropped, not migrated — there is
no field for them in the two-window model, so a project whose only date was an
event date resolves via the rental fallback like any other undated project.

### The six parity-pinned overlap sites (all flipped together, #941)
The "does project A's window overlap project B's window" comparison is
duplicated in exactly six places (Convex can't import `src/lib/*`, so pure
math is byte-copied into `convex/lib/`) — all six now call `getProjectWindow`
on the CANDIDATE/other-project side instead of reading `rentalStartDate`/
`rentalEndDate` directly:

1. `src/lib/overbooking-core.ts` `projectMatchesWindow` (org-wide overbooking)
2. `convex/lib/availabilityBookings.ts` `projectMatchesWindow` (model/kit/asset
   booking reads) — its sibling `projectMatchesCalendarWindow` is **UNCHANGED
   by design**: the calendar keeps drawing rental (pricing) bars, see below.
3. `convex/lib/availabilityCore.ts` — `computeModelAvailability`'s candidate
   filter + `findAssetConflict` + `findKitConflict`
4. `convex/lib/reservationConflicts.ts` `overlappingProjectIds`
5. `convex/projectLineItems.ts` `swapLineItemAsset`'s double-booking guard
6. `src/server/line-items.ts` `checkAvailability`

The QUERY window each site is fed (i.e. what represents "this project's own
dates" for the comparison) is left as `rentalStartDate`/`rentalEndDate` at
every call site for this PR — most projects have no divergent project window,
so the common case is unaffected; retargeting the callers' own window source
to `getProjectWindow` too is a scoped follow-up.

`convex/overbooking.ts`'s scoped `bundle` candidate range-scan (see below) is
a SEPARATE, perf-only concern from the six sites above — it decides which
projects' line items even get FETCHED into the bundle before the six sites'
math runs on them, and had to be re-keyed too (see the dedicated subsection).

## How It Works (`src/lib/availability.ts`)
1. For each line item's model, query all other projects with an overlapping PROJECT window (`getProjectWindow`)
2. Exclude finished statuses: `CANCELLED, RETURNED, COMPLETED, INVOICED`
3. Exclude templates: `isTemplate: false`
4. Calculate `effectiveStock = totalStock - unavailableAssets` (IN_MAINTENANCE, LOST, RETIRED,
   and — WS11 #950 — SOLD: a unit disposed of via a `FROM_RENTAL_STOCK` sale is terminal
   stock, same treatment as RETIRED/LOST, in `computeStockBreakdown`)
5. Calculate `totalBooked` across all overlapping projects
6. `isOverbooked = totalBooked > effectiveStock`
7. `isReducedStock = unavailableAssets > 0 && totalBooked > effectiveStock - unavailableAssets`

### `overbooking.bundle` read scoping (perf, 2026-07)
`convex/overbooking.ts` `bundle` reads the org's line items/assets/bulk-assets/projects/models
for a set of model ids in one backend-local round trip. It takes optional `thisProjectId` /
`rentalStartDate` / `rentalEndDate`: when supplied, the line-item read is scoped to projects
whose window overlaps that range instead of an unbounded all-time `by_modelId` scan across
every project that has ever booked the model. All three callers
(`src/lib/availability.ts`, `use-native-project-equipment.ts`, `use-native-equipment-tab.ts`)
pass these args. The args are optional so a caller on a stale app build still gets a correct
(just unscoped) result — don't remove that fallback without confirming the rollout is complete.
See docs/designs/perf-convex-efficiency-2026-06.md Finding #0 for the measured impact
(this query was 77% of the org's monthly Convex Database I/O before scoping) and
`convex/overbooking.test.ts` for the scoped/unscoped parity test.

**WS2 (#941) re-key:** the candidate scan is now TWO range-scans, unioned:
1. `projects.by_organizationId_rentalStartDate` (unchanged from the perf fix
   above) — its unbounded-below range also sweeps in every row whose
   `projectStartDate` is undefined (undefined sorts before all numbers in a
   Convex index — the `dashboardStats.ts` `MIN_TS` idiom), which covers every
   project whose window falls back to rental.
2. `projects.by_organizationId_projectStartDate` (new index), `MIN_TS`-bounded
   below so it only visits **backfilled** rows — without that bound it would
   sweep in the same undefined-`projectStartDate` majority as scan 1 and
   degrade back into an org-wide read, defeating the whole scoping fix. This
   is the "rental-index fallback while `projectStartDate` is unbackfilled" the
   design calls for: it exists specifically to catch a project whose PROJECT
   window overlaps the query range even though its RENTAL window doesn't
   (e.g. an early load-in scheduled well before the confirmed rental dates) —
   scan 1 alone would silently miss it, so its line items would never even
   reach `bundle.lineItems` for the six sites' math to filter correctly.

Both scans' candidates run through the SAME `getProjectWindow`-based JS overlap
check before being added to the fetch set.

## Two-Layer Hard/Pencilled Availability (WS3 #942)

Locked decision: every booking is classified into exactly one of two layers —
**pencilled** = an `isOptional` line, OR any line on a not-yet-confirmed
project (`ENQUIRY`/`QUOTING`/`QUOTED`); **hard** = everything else (a
non-optional line on `CONFIRMED..ON_SITE`). Pencilled always **warns, never
blocks** — it never disables a write, it only surfaces as a heads-up.

- `PENCILLED_PROJECT_STATUSES` / `HARD_PROJECT_STATUSES` / `isConfirmedOrLater()`
  — `src/lib/overbooking-core.ts`, duplicated byte-for-byte in
  `convex/lib/availabilityCore.ts` (Convex can't import `src/lib`), pinned by
  a cross-import equality test in `convex/availabilityCore.test.ts` — same
  pattern as `getProjectWindow`.
- `OverbookLineItem` gained `isOptional?: boolean` (defaults `false` — no
  behaviour change for a caller that doesn't pass it). `OverbookedInfo` gained
  `hardOverBy` (the hard-layer overage alone) and `pencilledOverBy` (the
  additional overage if every currently-pencilled booking for that model also
  went hard); `overBy` is the COMBINED figure, `hardOverBy + pencilledOverBy`.
- **Superseded (2026-09):** the badge originally gated on hard-only sums — a
  purely-pencilled overage raised no flag anywhere, matching the add/edit-time
  warning's asymmetry (that gate has no hard/pencilled distinction at all — see
  `computeModelAvailability` in `convex/lib/availabilityCore.ts`) but confusing
  in practice: a user got the "this will overbook, confirm?" prompt with no
  badge to match. Per explicit product request, `reconstructOverbookedStatus`
  (`src/lib/overbooking-core.ts`) now fires whenever `combinedOverBy > 0` —
  ANY overage, hard or pencilled-only, raises the map entry — for the
  **interactive UI** (equipment tab, project list/board, warehouse pull-sheet):
  `hardOverBy`/`pencilledOverBy` are always both populated (including on the
  kit-parent inherited aggregate) so a consumer can still tell the two apart.
  `equipment-rows.tsx`'s `OverbookedBadge` uses this to show a softer amber
  "Pencilled overbook" pill (`hardOverBy === 0`) instead of the red "Overbooked"
  one — a genuine hard conflict still reads as more urgent.
  **The PDF pipeline is the deliberate exception**: `build-document-data.ts`
  filters every `isOverbooked` flag (top-level AND kit children) through
  `isHardOverbooked()` (`overbooking-core.ts`), so a rendered/exported document
  — a client-facing quote/invoice is literally STORED BYTES, see CLAUDE.md —
  never prints a warning for a collision that's purely speculative and may
  resolve before anyone reads the document. Warehouse pull-sheet
  (`getProjectPullSheet`) is a live-rendered internal page, not a stored
  artifact, so it stays combined like the rest of the UI.
- **The Overbookings & Gaps board** (`convex/overbookingBoard.ts` +
  `convex/lib/overbookingBoard.ts`) is the org-wide, date-ranged rollup of this
  same two-layer split — a SEPARATE aggregation from the per-project engine
  above (different math shape: whole-range sums across every candidate
  project, not one project's own window), reusing the same
  `isConfirmedOrLater`/`isOptional` vocabulary. Full architecture, the six
  board sections, and the confirm-time gate: see
  [FEATUREDOCS/65](./65-overbookings-gaps-board.md).

## Dateless Stock Checks
When a project has **no rental dates**, availability is still calculated:
- `computeOverbookedStatus` compares this project's line item quantities against total stock (no cross-project overlap)
- `checkAvailability` returns stock info with `dateless: true` flag — UI shows "in stock" instead of "available"
- `addLineItem` validates quantity against stock even without dates
- This catches cases like "2× SM58 on a job but only 1 exists" regardless of dates

## `computeOverbookedStatus(organizationId, lineItems, startDate, endDate, projectId)`
- Batches all queries for efficiency (single pass over all line items)
- Returns `Map<lineItemId, { overBy, totalStock, effectiveStock, totalBooked, reducedOnly, inherited }>`
- Kit parents inherit overbooking from children (`hasOverbookedChildren`, `hasReducedChildren`)
## UI Indicators
- **Red badge**: "OVERBOOKED" — shown on project list (AlertTriangle), project detail, and the 5 PDFs (PDFs only ever show this for a genuine HARD overage — see "Superseded" above)
- **Amber badge**: "Pencilled overbook" — equipment-tab/project-detail only, when the overage is purely from still-quoted/optional demand elsewhere (`hardOverBy === 0`); never shown on PDFs
- Overbooking allowed with explicit checkbox confirmation in add/edit dialogs

**`reducedOnly` never softens the badge (2026-09 fix).** A separate purple/blue
"REDUCED STOCK" (info-level) badge used to replace the Red/Amber one whenever
`unavailable > 0` and the overage would vanish with full stock — even when
today's real, CONFIRMED demand genuinely exceeds today's usable stock (e.g. 19
booked, 23 total, 17 usable after 5 in maintenance + 1 retired: a real hard
overbooking, badged as a soft "info" pill instead of an alarm). `reducedOnly`
is still computed and still explains *why* stock is short (folded into the
badge tooltip — "…, N in maintenance or lost"), but it no longer decides
severity: severity is `hardOverBy`/`pencilledOverBy` only, exactly like any
other cause of overage. Same fix applied to the pull-sheet badge
(`src/app/(app)/warehouse/[projectId]/pull-sheet/page.tsx`) and the project
list/board issue flags (`getProjectIssueFlags` in `src/server/projects.ts`,
which used to set `hasReducedStock` INSTEAD OF `hasOverbooked` — now sets both
when applicable, so the red "Overbooked items" alert fires either way). The
kit-parent rollup (`hasOverbookedChildren` in `reconstructOverbookedStatus`)
was fixed the same way: a kit parent whose only overbooked child is
`reducedOnly` now still counts as genuinely overbooked, not silently dropped.

**FCFS attribution, not "everyone sharing the pool is flagged" (2026-09,
supersedes the symmetric WS3 rule below).** The above fix made MORE overages
alarm (maintenance-caused ones no longer soften), and that combined with the
original WS3 rule — every project whose OWN demand exceeded `effectiveStock -
everyone else's demand` got flagged, so two projects competing for the same
units could BOTH show "Overbooked" — produced noticeably noisier badges,
especially multiplied across kit children. Per explicit product decision, a
model's stock is now allocated **first-come-first-served**: `allocateFifo`
(`src/lib/overbooking-core.ts`, duplicated in `convex/lib/overbookingBoard.ts`
for the org board — same reason `isConfirmedOrLater` is duplicated, no `@/`
alias between `convex/lib/` and `src/lib/`) sorts every project's claim on a
model ascending by `claimedAt` (the EARLIEST line-item creation time for that
project+model+layer — `createdAt` falling back to Convex's own
`_creationTime`, see `mapLineItemDoc`), then grants each claim against
whatever capacity remains after every EARLIER claim's full quantity is
deducted. Only the claim(s) that don't fit are "over" — a project that got its
gear first is never flagged just because someone booked the same model later.
Hard claims always allocate before pencilled ones (a CONFIRMED job never loses
stock to a mere quote, regardless of which was created first); pencilled
claims then compete FCFS among themselves for whatever's left. This also
resolved (superseded) the "pencilled row should list the hard-holding project
too" fix from the same week: a project that already secured its stock via
hard demand is no longer part of ANY collision row, pencilled or hard — the
collision belongs solely to whichever claim doesn't fit.

## Invariants (don't break these)

1. **`effectiveStock` is the only enforcement baseline.** Both client and server availability checks compare `quantity` against `effectiveStock - booked`, never raw `totalStock`. In-maintenance / lost / retired assets must not be counted as bookable. The pure math (`resolveModelAssetType`, `computeStockBreakdown`) actually lives in `src/lib/overbooking-core.ts` and is re-exported from `src/lib/availability.ts` for back-compat — `checkAvailability` (`src/server/line-items.ts`) and `computeOverbookedStatus` (`src/lib/availability.ts`) import it from there. The browser-direct line-item mutations (`addNative`/`patchNative` in `convex/lineItemWrites.ts`, replacing the old `addLineItem`/`updateLineItem` server actions) can't resolve the `@/` alias, so `convex/lib/availabilityCore.ts` carries a byte-for-byte copy of the same two functions, pinned against the originals by a cross-import equality test in `convex/availabilityCore.test.ts` — treat the two as one source of truth, but know they're physically two files.

2. **Edit-dialog "available" formula.** The edit dialog in `equipment-tab.tsx` computes the pool the user can edit into as:
   ```
   editAvailableForEdit = availability.available + editingItem.quantity
   ```
   This adds back the item's own quantity (since `availability.available` already subtracts all overlapping bookings, including this one). It matches both the add dialog and the overbook badge semantics.

3. **Cache invalidation is now a no-op.** Line items, availability and overbooking are all native Convex queries — the `projectDetail` subscription pushes every change live over the WebSocket, so there's no query-key cache to invalidate. The `invalidate()` helper in `equipment-tab.tsx` still exists (called after every tab mutation) but now just calls `refreshProjectDetail(projectId)` (`src/hooks/use-project-detail.ts`), which is documented as a deliberate no-op kept only so call sites didn't need touching. The old React Query `["availability"]` / `["project-overbooked", projectId]` invalidation this section used to describe no longer exists.

4. **Every date-window overlap/conflict/availability check must resolve `getProjectWindow`/`getProjectWindowDates` (`src/lib/project-window.ts`) first — never read a project's raw `rentalStartDate`/`rentalEndDate` for this purpose.** This applies to BOTH sides of an overlap check: the "anchor"/subject project whose window defines the range being checked, AND every candidate/other project being scanned for a conflict against that range. A project's gear-committed window (`projectStartDate`/`projectEndDate`, WS2 #941) can diverge from — or exist when — its rental window doesn't. Reading the raw rental pair for the anchor project silently drops into the "Dateless Stock Checks" branch above (only-this-project's-own-demand) whenever `rentalStartDate`/`rentalEndDate` are unset, even though a real committed window exists — UNDERCOUNTING cross-project overlap and hiding a real overbooked badge, or (worse) letting a write-time enforcement gate (`computeModelAvailability`/`findAssetConflict`/`findKitConflict` in `convex/lib/availabilityCore.ts`) skip its check entirely so a genuine double-booking gets WRITTEN, not just mis-displayed. Reading it for a CANDIDATE project has the mirror failure: the candidate's committed window might overlap the range being checked even though its rental window doesn't, so the conflict goes undetected and an asset/kit gets reported "available" when it's actually already committed elsewhere.

   Found as a live bug (2026-09) in two rounds. Round 1 (read/display paths, all fixed): `getProject`/`getProjectIssueFlags` (`src/server/projects.ts`), `enrichProjectDetailOverbooked` (`src/lib/project-detail-reconstruct.ts`), the `overbooking.bundle` query args (`src/hooks/use-native-project-equipment.ts`), the project detail page's `rentalStart`/`rentalEnd` fed into `EquipmentTabSlot` (`src/app/(app)/projects/[id]/page.tsx`). Round 2 (a full sweep of every booking/overbooking/stock-control code path, prompted by round 1 — also all fixed): the WRITE-TIME enforcement gates in `convex/lineItemWrites.ts` (`patchNative`, `addNative`, `addKitNative`/kit-add path, `addLineItemSmartNative`, and their sale-stock warning calls) and `convex/projectLineItems.ts` (`swapLineItemAsset`'s own anchor window — its candidate-side scan was already correct); the conflict-detection queries in `convex/reservationConflicts.ts` (`projectConflicts`, `swapCandidates`) that silently returned `[]`/hid the Conflicts banner and swap candidates; `convex/projectVersionsWrites.ts`'s post-promote `deriveDateMoveConflicts`; the equipment tab's OTHER native hook `src/hooks/use-native-equipment-tab.ts` (a sibling of the already-fixed one); the warehouse pull-sheet (`src/server/warehouse.ts` `getProjectPullSheet`, backing both the printable pull sheet and the Online Pick List); all 5 project PDFs (`src/lib/pdfme/build-document-data.ts`); the CANDIDATE-side misses in `src/server/line-items.ts`'s `lookupAssetByTag` and `checkKitAvailability` (its sibling `checkAvailability` in the same file was already correct); and the bulk group-template kit conflict pre-check (`convex/groupTemplatesWrites.ts`).

   **Billing is the one deliberate exception** — `FinanceTabSlot`/`inclusiveCalendarDays`/`computeGroupSuggestedPrice` call sites keep reading raw rental dates, because pricing runs on the chargeable window, never the gear-committed one (see `project-dates.ts`). Regression tests: `src/lib/project-detail-reconstruct.test.ts` ("uses the gear-committed project window, not raw rental dates…") and the existing per-file Convex test suites (`convex/lineItemWrites.test.ts`, `convex/reservationConflicts.test.ts`, `convex/projectVersionsWrites.test.ts`, `convex/groupTemplatesWrites.test.ts`, `convex/projectLineItems.test.ts`), which all continued passing unchanged — this class of fix corrects which window is checked, not the pass/fail math those tests already cover with dateless/rental-only fixtures.

6. **A `type: "SALE"` line is never rental demand.** Found as a live bug (2026-09):
   every "booked" / "demand" sum across the availability + overbooking stack summed
   ALL non-cancelled, non-sub-hire line items for a model — including `SALE` lines —
   so adding a `NEW_STOCK` sale line (which only decrements `Model.saleStockQuantity`,
   a wholly separate pool per WS11 #950) inflated demand against the model's *rental*
   assets/bulk stock and could pencil a phantom overbooking that had nothing to do with
   rental availability. A `FROM_RENTAL_STOCK` sale line has the mirror problem: the unit
   is already removed from the rental pool at sale time (asset → `SOLD` / `bulkAsset`
   `totalQuantity` decremented, `convex/lib/saleStock.ts`), which `effectiveStock`
   already reflects — counting the line as booked too would double-subtract it.
   Every "booked"/demand computation now explicitly excludes `li.type === "SALE"`
   lines, alongside the existing `CANCELLED`/sub-hire exclusions:
   `src/lib/overbooking-core.ts` (`sumBookingsByModel`, `relevantOverbookModelIds`,
   `reconstructOverbookedStatus`'s `relevantItems`), `src/lib/availability.ts`
   (`computeOverbookedStatus`'s `relevantItems`), `convex/lib/availabilityCore.ts`
   (`computeModelAvailability`'s write-time enforcement), `src/server/line-items.ts`
   (`checkAvailability`'s add-form pre-check), and `convex/lib/overbookingBoard.ts`
   (`isRelevantDemandLine`, feeding the Overbookings & Gaps board's gear-shortage
   sections — see FEATUREDOCS/65). The "Sale stock to procure" board section
   (`computeSaleStockToProcure`) is unaffected — it already keyed off `saleMode`
   specifically and is the correct place `NEW_STOCK` shortfalls surface.

5. **`patchNative` (the ordinary edit-line-item mutation) must validate a client-supplied FK the same way every other browser-direct line-item mutation does.** Found alongside the above (2026-09): `patchNative` had NO `assertRefInOrg` calls at all — unlike `addNative`/`addLineItemSmartNative`, which org-validate `modelId`/`assetId`/`bulkAssetId`/`groupId`/`categoryId`/`supplierId` before writing them (`by_cuid` is a GLOBAL index, so an unchecked FK can point at another org's row). It also had no kit-membership/status/double-booking check when `assetId` was being reassigned to a genuinely different asset — unlike the dedicated `swapLineItemAsset` mutation, which exists specifically to run those checks. Both are now fixed directly in `patchNative`: the same `assertRefInOrg` block as `addNative`, plus an unconditional (no `allowOverbook` escape — these are hard invariants on which physical asset a line references, not soft stock-count warnings) reassignment check mirroring `swapLineItemAsset`, that only runs when the effective new `assetId` actually differs from the line's current one.

6. **Stock demand is `stockBackedQty(line)`, never raw `quantity` (off-inventory units, 2026-10).** `projectLineItems.offInventoryQuantity` counts the units of a line sourced *outside the fleet* ("Prep as custom item", FEATUREDOCS/12): they stay on the line — same price, same document row — but no serial backs them, so they hold no stock. `stockBackedQty` (`convex/lib/stockBackedQty.ts`; `src/` imports it from there) is `max(0, quantity − offInventoryQuantity)` and is the ONLY thing a stock-demand sum may read. Sites: `convex/lib/availabilityCore.ts` (`computeModelAvailability`), `convex/availability.ts` (booking rows; a fully off-inventory line is not a booking), `convex/lib/overbookingBoard.ts` (`applyDemandLine`), `src/lib/overbooking-core.ts` (`sumBookingsByModel`), `src/server/line-items.ts` (`checkAvailability`). `convex/stockBackedQtyGuard.test.ts` fails if one of them stops using it — a new demand site belongs on that list. **Deliberately NOT converted:** `convex/lib/projectAutoStatus.ts` (ordered quantity for the warehouse "everything deployed" test — a custom unit still has to be prepped/deployed), billing/PDF/ROI/allocation (price stays on the full quantity). The badge, the Overbookings board, the confirm-impact gate and the readiness checklist all clear on their own once demand drops; `patchNative` refuses a quantity below `offInventoryQuantity`, and the counter is in `LINE_IMMUTABLE_ON_PATCH` (server-owned).

## Fidelity pass 2 (2026-12)
The job sheet's When line carries weekdays and a day count; its clash rows are buttons that open the model-day sheet (`?cell=`, clamped to the range) and pencilled rows are their own `Would clash if confirmed` section; Equipment ›/Logistics › sit before Confirm…/Move dates…. The model-day sheet heads with the category, `short n · run` or `n free`, and counts each section; the day sheet lists every short model. The Gear read also runs for `?cell=` / `?day=`. A Week bar prints the date range, not the name.

## Backend pass (BK-S, 2026-12)
- **Bulk `Sub-hire n short` is ONE write.** The Gear dialog takes a supplier, unit cost, pricing type and duration per ticked short model and calls `subHireShortfallManyWrites.coverShortfallManyNative`: a thin mutation over the shared all-or-nothing core `convex/lib/subHireCoverBatch.ts` (`coverShortfallBatch` / `undoShortfallBatch`), which is itself only nested `coverShortfallNative` / `undoShortfallNative` sub-transactions. Per job the server resolves the model's stock line, the supplier's DRAFT order on that job (a second model for the same supplier joins it) and the charge (the line's own price, never a client figure); a line is trimmed only while units remain. At most 20 job covers per call (rate-limit budget). The Undo takes only the order + item ids each cover returned, reverses newest first, and refuses as a whole once anything moved on. **Any later batch sub-hire (Overbookings) calls the same lib core; never re-implement it.**
- **Job sheet facts** (`scheduleBoard.jobSheetFacts`, a point read for the OPENED job, not a per-row field of the bounded `jobs` sweep): Truck (the vehicle on a Delivery / Pickup service), Client · contact (the job's named contact, else the client's primary) and Value (the quoted total; ABSENT, never zero, below the job-cost line `canSeeJobCost`).
- **`Sub-hire requested` rows** on the model-day sheet come from `scheduleBoard.subHireRequests` (order still DRAFT or CONFIRMED, window overlapping the URL range, no money, own `ReadBudget`, role-checked on `subHire`). The shortfall stays on the board until the gear arrives.

### Date moves see a kit borrow (`projectConflicts`)

`reservationConflicts.projectConflicts` (the one-shot double-booking read) also reports a kit borrow: a job that has a
kit unit borrowed onto it conflicts with the kit's own booking when the windows overlap, and a job that books a kit
conflicts with a job that has one of its units borrowed (hold window, overdue holds run to today, dateless always
overlaps). Either direction names the kit job / borrowing job and the asset. The rule is not a second formula:
`convex/lib/kitBorrowConflicts.ts` asks `liveKitBookings` and `loadBorrowedMembers` / `loadBorrowsForAsset`
(`convex/lib/availabilityCore.ts`, `convex/lib/kitBorrow.ts`) from the job's side; pinned by
`convex/reservationConflictsBorrow.test.ts`.

### One kit clash, and the hold window (`findKitConflict`)
A kit clashes with another job in time through ONE function, `availabilityCore.findKitConflict` (`kitsList.kitClash`,
`addKitNative` and the group-template apply all call it): `via: "booking"` (the kit is a live parent line on another
job over the dates), `via: "borrow"` (a member unit is held by another job; the clash names that job and the unit's tag)
or `via: "unknown"` (the borrow read was cut: refused, never treated as free). `addKitNative` refuses `KIT_DOUBLE_BOOKED`; the group-template apply (`groupTemplatesWrites.ts`) instead pushes a `kitWarnings` entry and skips that kit.
"Is the kit booked on another job" is one rule too: `liveKitBookings` / `kitBookedOnAnotherJob`, shared with the borrow
guard. A borrow holds its unit over `[start, max(end, now)]` while it is not returned (`kitBorrow.ts`), so an overdue
unit still blocks today; a dateless job always overlaps. The booking gate (`loadKitBookingGate`) is about state and
ignores borrows. The date-move read above uses the same helpers; when its read is cut it throws
`KIT_BORROW_CHECK_INCOMPLETE` (a coded `ConvexError`), which the UI shows as "not checked" (never as no clash).
Note the timing: the pre-save date-move gate (`useDateMoveGate`) reads `overbookingBoard.dateMoveImpact`, which does not
see borrows, so a date move is not warned before it saves. The borrow clash appears afterwards in Overview readiness
(`projectConflicts`), and deploying the kit is blocked (`KIT_MEMBER_BORROWED`) while the unit is on the other job. Nested kit-in-kit borrows are not
flagged on a date move (known limitation).

### Internal gear is ordinary demand (by design)
An Internal line (`convex/lib/internalLine.ts`, FEATUREDOCS/10) is HARD demand exactly like any other line: availability,
the Overbookings board, `stockBackedQty`, the Schedule's `clash` words and the Gear grid never learn the predicate, so
unbilled gear still holds stock and can overbook. The only availability-adjacent write is the warehouse add
(`warehouseInternalWrites.addInternalNative`), which runs the same `assertLineAvailable` as `addNative` with no
overbook override (FEATUREDOCS/12). Do not add an `internal` skip to a stock reader.
