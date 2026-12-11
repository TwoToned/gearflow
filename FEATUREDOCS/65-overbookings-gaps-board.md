# Overbookings & Gaps Board (WS3 #942)

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-27 (review quarterly — POLICY.md R-5.5)_

## The Overbookings list (UX Phase 14, 14a-4, `/overbookings`)
The page is a `ListPage` (`src/components/overbookings/overbookings-list.tsx`, config
`src/lib/list-views/overbookings.ts`). The six stacked tiles and the days `Select` are gone. The server still
answers with ONE reactive bundle (`overbookingBoard.bundle`, one window); the module flattens it into rows
(`flattenBoard`), filters by Kind, sorts and pages in memory. Nothing re-derives what is short: the board's own
computations stand.
- **Fidelity pass:** columns are Model (the kind is an inline red/amber dot-word after the name) · Short by ·
  Jobs (links) · Dates · Sub-hire (`reorder instead` for sale stock, `n/a` for crew; a gear row's `Requested ·
  <supplier>` is not on the board yet). A crew row's `Short by` is words: `1/2` for missing crew, the call's status
  word (`Pending`, `Offered`) for an unconfirmed call, `Unavailable` / `On two jobs` for a clash, never the raw enum.
  The primary `Sub-hire n short` (n = hard gear rows, needs `subHire:create`)
  narrows the list to `Kind: Overbooked`, where each row offers `Sub-hire…`: that dialog opens one job's Equipment
  tab, so there is no batch write and no bulk verb. `This week` prints red when non-zero.
- **Strip = the window**: `This week` (7 days, the default) · `Next 30 days` · `All` (90 days), in the URL (`?seg=`).
  Only the open window is loaded, so only it carries a count. The old `?days=` link is an alias (7 becomes the
  week, 30 the month, longer or odd the All word) rewritten into `?seg=` and dropped; the `overbookings.rangeDays`
  localStorage key and its default constant are removed (D11).
- **Kind** is a filter word: Overbooked, Pencilled, Sale stock, Crew (crew is three sub-kinds, named inline:
  `Crew missing`, `Crew unconfirmed`, `Crew clash`). Hard rows (overbooked gear, missing crew, a hard clash) read
  red, soft ones amber; Severity sort puts hard first. Columns Kind, Short, When, Jobs.
- **A crew row names its person**: `bundle` adds `crewMemberName` (`First Last`, each member org-checked) to every
  unconfirmed and clash row, only for a caller who may read crew (`callerMayRead(…, "crew")`; absent otherwise). An
  unconfirmed row's title is the person (the job is the Jobs column), a clash reads `Sam Lee · Double-booked`;
  without a name they fall back to the job / the reason. Three calls on one job were three identical rows.
- **Row menu** (verbs only navigate or open the existing prefilled dialog, so none has an Undo; the cover itself
  is written on the job's Equipment tab): `Open job` (one per job when there are several), `Open model`,
  `Sub-hire…` (a HARD gear row only: pencilled rows warn and never offer a cover, crew rows never do), `Reorder` (a
  sale-stock row only: Sales stock filtered to the model). A verb the caller cannot use is ABSENT, never disabled,
  gated by `useCanDo` on what its target needs: `Sub-hire…` needs `subHire:create`; `Open model` and `Reorder` need
  `model:read` (the model page and Sales stock both ask for it); `Open job` is always there.
- Deferred: bulk `Sub-hire n short`. `coverShortfallNative` needs a supplier and the per-line price form, which
  only the job's shortfall sheet has; building a second one here would duplicate it (R-3.1).

## What this is

An org-wide, date-ranged risk board (`/overbookings`) that answers "what gear
and crew problems exist across every project right now, not just the one I'm
looking at?" — the per-project overbooking engine (FEATUREDOCS/11) only ever
answers that question for one project's own window; this board rolls it up
org-wide. Six sections, over a user-selected date range (default 30 days):

> **Three questions, three surfaces (#1061).** This board asks "what's broken
> ANYWHERE in the next 30 days". `overbookingBoard.confirmImpact` asks "what
> WOULD break if I confirmed this project" (it simulates the project as
> `CONFIRMED`). `projectReadiness.forProject` (FEATUREDOCS/69) asks "is THIS
> project, as it stands right now, ready?" — real status, not simulated, and
> rows rather than counts so each failing check can carry its own fix. All
> three read the same aggregation core in `convex/lib/overbookingBoard.ts`, and
> the confirm gate and the readiness checklist share one `ownGearModelIds`
> definition, so they can't disagree about which shortages belong to a project.
> A per-project gear shortage is surfaced on that project's Overview tab and
> links here, because a shortage is only ever RESOLVED org-wide (sub-hire, swap,
> or move the dates).

1. **Overbooked gear (hard)** — a model whose HARD demand (see the two-layer
   split, FEATUREDOCS/11) across every project overlapping the range exceeds
   its effective stock. A real, already-committed problem. Red. A row's
   `projects` list is FCFS-allocated (2026-09, `allocateFifo` in
   `overbookingBoard.ts` — see FEATUREDOCS/11's "FCFS attribution" note): every
   hard claim on the model is sorted by its earliest line-item creation time
   and granted against whatever capacity is left after every earlier claim's
   full quantity, so the row lists ONLY the claim(s) that don't fit — e.g. two
   10-unit CONFIRMED bookings against 16 usable stock lists just whichever was
   booked second, not both. **Day-sliced** (2026-09, `sweepModelConflicts` in
   `overbookingBoard.ts` — see "Known limitations" below, formerly listed as a
   limitation): a model can produce more than one row per query range if it has
   multiple, non-adjacent conflict sub-windows — each row carries its own
   `spanStart`/`spanEnd` bounding the ACTUAL overlapping period, not the whole
   query range.
2. **Pencilled collisions** — the ADDITIONAL shortage that would exist if
   every currently-pencilled booking for that model (an optional line, or any
   line on a not-yet-confirmed project) also went hard. A heads-up, not a
   violation of today's rule — "would collide if confirmed." Amber. Hard
   claims always allocate first (a CONFIRMED job never loses stock to a mere
   quote); pencilled claims then compete FCFS among themselves for whatever's
   left. A row's `projects` list is only the pencilled claim(s) that don't
   fit — a CONFIRMED job that already secured its own stock (even if that's
   the entire reason a QUOTED job can't fit) is never listed here, since it
   isn't the one with a shortfall. Day-sliced the same way as the hard section
   above.
3. **Sale stock to procure** (WS11 #950) — models whose `Model.saleStockQuantity`
   (a single per-model sale-stock pool, independent of rental assets/bulk) has
   gone negative — sold below what was ever added as stock. Each row lists the
   contributing NEW_STOCK sale lines (project + qty) that drew the pool down.
   Supersedes the original pre-WS11 stub (a negative `bulkAssets.saleStockQuantity`
   on any bulk row), which nothing ever wrote — see FEATUREDOCS/67. Each model
   name links to `/assets/models/{id}`, and the section header links to
   **Assets → Sales Stock** (2026-08, FEATUREDOCS/67) — the general-purpose
   view + restock action this section's alert points at.
4. **Services missing crew** — a `projectService` in range whose FILLED crew
   (excluding `DECLINED`/`CANCELLED` assignments) is below
   `crewCountRequired` on ANY day of its run. The count is **per day**
   (`crewShortfallByDay`, `convex/lib/crewShortfall.ts` — the ONE rule, also
   read by the planner's Needs crew and the project readiness check): an
   assignment fills only the days it covers, so a Monday-only call on a
   Mon–Wed run leaves Tue and Wed short. The row's `n/m` is the worst day's,
   and a partial run names its short days (`Tue, Wed short`).
   `crewCountRequired` of `null`/`0` is explicitly skipped, never flagged.
5. **Unconfirmed crew** — an assignment that isn't `CONFIRMED` (and isn't
   already settled-no via `DECLINED`/`CANCELLED`) on a project whose window
   STARTS within the range.
6. **Crew double-bookings** — an org-wide rollup of
   `crewAvailability.ts`'s existing per-member severity model: `hard` = an
   `UNAVAILABLE` availability block overlapping an assignment; `soft` = two
   overlapping assignments (different projects) for the same member.

## Architecture

```
convex/lib/overbookingBoard.ts        — pure aggregation (no ctx.db), unit-tested
convex/lib/overbookingConfirmImpact.ts — confirm-time-gate math, reuses the above
convex/lib/overbookingFetch.ts        — shared ctx.db reads (fetchCandidateProjects/
                                         fetchGearData), used by the query layer below
                                         AND by lib files that need the same bounded
                                         reads (overbookingConfirmImpact.ts,
                                         projectReadiness.ts) without an
                                         overbookingBoard.ts <-> lib circular import
convex/lib/crewConflicts.ts           — shared hard/soft severity model
                                         (extracted from crewAvailability.ts)
convex/overbookingBoard.ts            — the query layer: bounded reads + calls
                                         into the pure lib above
src/hooks/use-native-overbooking-board.ts — reactive board subscription
src/hooks/use-confirm-status-gate.ts      — one-shot confirm-impact preview
src/app/(app)/overbookings/page.tsx       — the route
src/components/overbookings/sub-hire-shortfall-dialog.tsx
src/components/projects/confirm-status-impact-dialog.tsx
```

Everything Convex-side that touches `ctx.db` lives in `overbookingBoard.ts`
(the query); everything else is a pure function over plain JS objects, so the
whole aggregation is unit-testable without a Convex test harness (though
`overbookingBoard.test.ts` also has a full `convex-test` integration suite
against the real schema/indexes).

## Read shape — bounded, not org-wide-unbounded (R-9.8)

Mirrors `convex/overbooking.ts`'s scoped-scan idiom (FEATUREDOCS/11):

- **Candidate projects**: TWO range-scans unioned — `by_organizationId_rentalStartDate`
  (unbounded below, catches every `projectStartDate`-unset row since
  `undefined` sorts first) UNION `by_organizationId_projectStartDate`
  (`MIN_TS`-bounded, backfilled rows only) — refined by the pure
  `getProjectWindow` overlap check.
- **Line items / models / assets / bulk-assets**: referenced-only, bounded to
  candidate projects and the models they reference (not a whole-org scan).
- **Sale stock**: ONE org-scoped `bulkAssets` collect — `saleStockQuantity`
  has no index to range-scan on (registered as an R-8.3.3 exception in
  `docs/exceptions.md`, same class as the existing `bulkAssets.ts` entries —
  bounded by distinct-SKU count, not unit quantity).
- **Services / crew assignments**: bounded on BOTH ends by the two new
  indexes this workstream added — `projectServices.by_organizationId_date`
  and `crewAssignments.by_organizationId_startDate`. Neither existed before
  (only project/member-scoped equivalents did); an org-wide date-ranged scan
  of either table wasn't possible without them.

`overbookingBoard.counts` is a second, cheap query — same reads as `bundle`,
different (much smaller) return shape — backing the shell's More-sheet count
(`use-nav-counts.ts`) so it doesn't subscribe to the full board's row-level
payload just to show a number. (Home's overbooking chips went with the widget
board in Home B, FEATUREDOCS/81.)

## Confirm-time gate (non-blocking)

Advancing a project's status to `CONFIRMED` (`updateStatusNative`, untouched)
previews impact FIRST via `overbookingBoard.confirmImpact` (a one-shot query,
not a subscription): "if this project's own demand became hard right now, how
many models would exceed capacity, and how many of its crew assignments
aren't confirmed yet?" `computeConfirmImpactModels` answers the first question
by reusing `computeGearShortageBoard` unchanged — the caller simulates the
project's own status as `CONFIRMED` in the input array (nothing is actually
written) and checks whether any model its own non-optional lines touch would
go hard-overbooked.

If the preview finds nothing, the status change proceeds immediately with no
UI change from before this workstream. If it finds a hard-overbooking or
unconfirmed-crew risk, `ConfirmStatusImpactDialog` shows a warn+confirm
prompt — "Confirm anyway" runs the IDENTICAL mutation the user already
requested. There is no code path where this dialog blocks a confirm, and the
preview fails OPEN (proceeds) if the query itself errors — it's advisory
only, never a gate on the real write.

## Date-move impact preview (#1227, Q3 of the QOL sweep)

`ConfirmStatusImpactDialog` exists because confirming a job turns soft demand
into hard demand and can strand another job's gear — but moving a **confirmed**
job's dates does exactly the same thing, and used to show nothing at all
before the save. `overbookingBoard.dateMoveImpact` is the same shape of
preview: a one-shot query the project edit form runs before the write, non-
blocking.

It reuses `computeDateMoveOverbookingRows`
(`convex/lib/overbookingConfirmImpact.ts`) — the SAME fetch-and-compute core
`makeLiveCore.ts`'s post-promote `deriveDateMoveConflicts` already ran after a
promote rolled the rental window back (design §5.2's "moving the window can
create or clear overbookings on other jobs" rule). Factoring it out means the
post-promote conflict list and this pre-save preview can never disagree about
what a date move did (R-3.1) — there is exactly one place that answers "does
this window move strand someone else's gear."

Two differences from `confirmImpact` are deliberate, not oversights:

- **No CONFIRMED simulation.** `confirmImpact` asks "if I confirmed this job
  right now" and forces that status in its candidate array. `dateMoveImpact`
  asks about a job that already IS what it is — its real current status
  (`CONFIRMED`, `PREPPING`, whatever) flows through unmodified, so a job's own
  demand only counts as hard if it genuinely already is.
- **The caller resolves the window, the query doesn't re-derive it.** The
  client resolves `getProjectWindow` semantics (`projectStartDate ??
  rentalStartDate`) from the FORM's in-progress values and passes plain
  `start`/`end` numbers; the query splices them onto a copy of the project's
  own doc (nulling `projectStartDate`/`projectEndDate` so the splice can't be
  second-guessed by the stale stored value) before handing it to the shared
  core. The query also compares its own stored window against the passed one
  to return `windowMoved` — a second, server-side confirmation of what the
  client already gated on, not the only place that decision is made.

**Client (`src/hooks/use-date-move-gate.ts`, `useDateMoveGate`)** mirrors
`useConfirmStatusGate`'s exact shape (`requestSave`/`checking`/`pending`/
`confirmPending`/`cancelPending`) and failure posture: no-op unless the window
actually moved **and** `isConfirmedOrLater` (`convex/lib/projectLocks.ts`) —
a pre-confirm job's demand isn't hard, so there's nothing to warn about — one-
shot query, fails OPEN on any error. Wired into `project-wizard.tsx`'s submit
handler in **edit mode only** (create has no "before" window to compare
against). `DateMoveImpactDialog` deliberately reads as the same dialog as
`ConfirmStatusImpactDialog` — same warn icon/copy grammar, same "heads-up, not
a block" line, first 5 rows then a "+N more" line, `Dialog` not `AlertDialog`
(CLAUDE.md gotchas) — "Save anyway" always runs the identical save the user
already requested.

Covers gear only, not crew (D7 of `docs/designs/qol-sweep-2026-09.md`) — "does
this window still have gear?" and "are the crew still free?" are different
questions with different data sources; bundling them would make one dialog say
two unrelated things. Crew stays a follow-on.

## Off-inventory units clear shortages

Gear demand on this board is `stockBackedQty(line)` (`quantity − offInventoryQuantity`), so a unit converted with **Prep as custom item** (FEATUREDOCS/12) stops counting against the model's stock and the shortage row disappears — `applyDemandLine` in `convex/lib/overbookingBoard.ts` is the site. The confirm-impact gate and the readiness checklist share the same aggregation and clear with it. Pinned by `convex/offInventoryBoard.test.ts`.

## Known limitations / deferred

- ~~**Whole-range sums, not day-sliced.**~~ **Fixed (2026-09).** Gear
  shortages used to sum ALL demand across every project overlapping the
  selected range and compare against total stock in one pool, so two
  projects with genuinely non-overlapping dates (e.g. Oct 1–15 and Oct
  18–24) that both merely fell inside a wide admin-chosen query range (say,
  the whole of October) were falsely reported as colliding — a real bug
  report ("heaps of overbookings... same with kits") traced back to exactly
  this. `sweepModelConflicts` in `overbookingBoard.ts` now breaks each
  model's query range into contiguous sub-windows at every claim's start/end
  boundary, runs FCFS allocation independently per sub-window, and merges
  adjacent sub-windows with an identical outcome back into one row — so a
  shortage row's `spanStart`/`spanEnd` bounds the genuinely-overlapping
  period, and two non-overlapping projects sharing a query range never
  collide. `computeConfirmImpactModels` counts DISTINCT models (not rows) for
  `modelCount`, since a model can now produce more than one row;
  `computePromoteOverbookingConflicts`'s row shape has no per-row date field,
  so it merges same-model rows into one summary (combined qty, union of
  projects) rather than surfacing an unexplained duplicate.
- **Crew member names aren't resolved** in the "unconfirmed crew" / "crew
  double-bookings" board rows — they show `crewMemberId` and the project(s)
  involved, not a display name. A follow-up can join `crewMembers` for
  display; the aggregation itself doesn't need it.
- **Sale stock section is inert until WS11 lands** — `saleStockQuantity` has
  no writer yet anywhere in the app.

## Missing-crew predicate fix (bug found while building this)

`services-panel.tsx`'s crew avatar stack / "N needed — none assigned" /
"(x/y)" shortfall badge used to read raw `crewAssignments.length`, so a
`DECLINED` (or `CANCELLED`) assignment counted identically to a `CONFIRMED`
one. Fixed via `isFilledAssignmentStatus()` (`src/lib/crew-assignment-status.ts`),
which the board's "services missing crew" section also uses (as
`EXCLUDED_ASSIGNMENT_STATUSES` in `convex/lib/crewConflicts.ts` — same two
literals, Convex-local copy since it can't import `src/lib`).

## Pencilled-only severity bugs (found auditing the 2026-09 day-slicing fix)

Two consumers of `OverbookedInfo` set full hard-error ("Overbooked", red)
severity from a bare `!!info`/non-empty-map check instead of gating on
`isHardOverbooked(info)` (`src/lib/overbooking-core.ts`) — so a project or
line whose ONLY collision was pencilled (`hardOverBy === 0`, i.e. nothing is
actually unavailable today, it would only collide if every not-yet-confirmed
booking for the gear also went hard) rendered identically to a genuine hard
shortage:

- `getProjectIssueFlags` (`src/server/projects.ts`) — drove the project
  list/board's red "Overbooked items" badge (`project-table.tsx`,
  `project-board.tsx`). Fixed by only setting `hasOverbooked` when at least
  one entry in the project's `overbookedMap` is `isHardOverbooked`.
- `PullSheetOverbookedBadge` (warehouse pull-sheet page) — the only
  `OverbookedInfo` consumer that hadn't been ported to the pencil/hard split
  when it landed; unlike `equipment-rows.tsx`'s `OverbookedBadge` (the
  reference implementation) it branched only on `info.inherited`. Fixed to
  compute `isPencilledOnly` the same way and show the same softer amber
  "Pencilled overbook" pill — this was the highest-risk of the two, since a
  pull sheet showing a full red "Overbooked" on gear that's actually fine to
  pull today is the kind of thing that sends warehouse staff second-guessing
  a pull that would have gone fine.

`src/lib/pdfme/build-document-data.ts` already filtered through
`isHardOverbooked` correctly and needed no change — it's what made the
pattern discoverable as "the two outliers," not a guess.

## List run 2: cover, strip counts, batch Sub-hire
- Each HARD gear row carries `cover` (the requested sub-hire items for that model whose window overlaps the row's span:
  `loadSubHireRequests`, the Schedule's own read; only for a caller who may read sub-hire) and `jobShorts` (each job's OWN
  shortfall from the sweep, summing to `qty`). The Sub-hire column prints `Requested · <supplier>`; a covered row is not
  counted by `Sub-hire n short`.
- `overbookingBoard.windowCounts` runs the SAME board computation for 7, 30 and 90 days so every strip word prints a count.
- **`Sub-hire n short`** (primary and bulk) is the Schedule's batch: `subHireShortfallManyWrites.coverShortfallManyNative`,
  the all-or-nothing core in `convex/lib/subHireCoverBatch.ts` (one core, never a second), through the Schedule's
  `SubHireShortDialog`. Per-job quantity is the board's own `jobShorts`. One toast, one exact Undo. Bulk `Open n jobs`
  opens each distinct job in its own tab.

## List run 3: Job filter and page menu
- `Job` is a filter word over the board's own rows (`jobOptions`, `filterByJob`, in-memory like `Kind`). The page ⋯ holds
  `Schedule` (`/availability`), `Crew planner` (`/crew/planner`), `Export this view (CSV)` (the filtered rows through `toCsv`)
  and `Print sheet` (the browser's print). Bulk `Open n jobs` still opens up to n tabs (owner question pending).
