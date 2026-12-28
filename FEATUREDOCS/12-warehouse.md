# Warehouse Operations

> _Owner: Jayden Nawotka · Last reviewed: 2026-12-14 (review quarterly — POLICY.md R-5.5)_

> **#1160** — deploying and checking in now advance the PROJECT's status too:
> the last packed line leaving the dock moves the job to `CHECKED_OUT`, the last
> outstanding line coming back moves it to `RETURNED` (the returns station's old
> private auto-advance, generalised and extended to the project-scoped check-in).
> Org-configurable, on by default. See
> [76 — Project Status Automation](./76-project-status-automation.md).


## UI Terminology
- "Check Out" is displayed as **"Deploy"** in the UI
- "Check In" is displayed as **"Return"** in the UI
- `CHECKED_OUT` status displays as **"Out"** (D90, UX Phase 0; the verb **Deploy** stays). Stage words live in `src/lib/vocabulary.ts` (`GEAR_STAGE_LABELS`: To pick · Prepped · Out · Returned · De-prepped · Closed) and their colour intents in the `gearStage` category of `src/lib/status-colors.ts` (D2: neutral · info · primary/solid red · warning · success · neutral outline) — one table, read by the lifecycle stepper, stage chips and landing cards. Gear not in a case reads **Loose**. The Pick/Prep container rail has no active chip until the packer picks one, and prep then follows the PM's planned case; picking Loose packs loose on purpose (omitted `containerId` = plan, `null` = Loose; see FEATUREDOCS/83). The warehouse tab bar reads **To pick / Prepped / Out / Returned / De-prepped** accordingly.
- Internal code (function names, enum values, API params) still uses `checkOut`/`checkIn`/`CHECKED_OUT`

## The job page (UX Phase 3 — the stage row replaces the tabs)

`/warehouse/[projectId]` is ONE card: a stage row (`To pick · Prepped · Out · Returned · De-prepped ·
Close-out`, counts on each), one `ScanDock` + result strip, one `JobTable`. The old Pick/Prep, Deploy,
Return and De-prep **tabs** below are now stages of that card; read the "Tab" headings as the stage of the
same name. `?stage=` selects a stage; the old `?tab=` links (emails, bookmarks) alias onto it
(`stageFromParams`: `pick-prep`→`pick`, `check-out`→`prepped`, `check-in`→`out`, `deprep`→`returned`,
`close-out`→`closeout`). A link with neither (a floor card, Open job) opens on the first stage holding lines
(`openingStage` in `job/use-opening-stage.ts`: To pick → Prepped → Out → Returned → De-prepped, else To pick), applied
once before paint, so an out job opens on Out rather than an empty To pick. The page (`page.tsx`) stays **≤ 800 lines**, a hard test
(`page-size.test.ts`); logic lives in `src/components/warehouse/job/use-*` hooks and dialogs.

- **One scan pipeline.** Every stage's scan goes through `useWarehouseScan`: prep scans via `useScanPrep`
  (offline: saved durably as a `prep` scan, see "Smart scanner" below),
  Prepped/Out writes via the durable intake (`durableScans.capture`, offline-safe, reviewed in the strip),
  and the Returned dock resolves on the SERVER (`lookupDeprepScan`, `src/server/warehouse-deprep-scan.ts`,
  gated by `warehouse:check_out`, refuses anything not RETURNED+PACKED on this job). Each outcome is a
  strip entry with tone and, where a write is reversible, the SAME Undo closure the toast uses
  (`announceWarehouseWrite` → `scanUndo`).
- **A de-prep scan de-preps ONE unit, the scanned one.** A serial tag carries its `assetId` to
  `checkRecordOps.deprepItems` (`op.assetId`), which de-preps THAT unit (not "one by count"); a bulk bin tag
  asks for the count (D8) and matches only genuine bulk lines (units with `bulkAssetId === bin`), never a
  serialised line of the same model; a kit goes whole; an accessory tag goes through the unit-level DEPREP.
- **Scan sheet (D10).** Scanning a parent with unpacked accessories opens `ScanAccessoryDialog`; "Remember
  for the next n units on this job" answers the line's next n scans without it. The memory is **job-scoped
  and in memory** (`src/lib/warehouse-scan-memory.ts`, keyed by `projectId` + line): no `localStorage`, not
  shared across packers (a shared version needs a schema; follow-up).
- **Deploy gate.** `DeployGateDialog` (§9.5): one row per unpacked/skipped accessory, `Pack now` / `Leave`;
  a left DEFAULT asks why (D9 prefill from `accessoryPlan.excludedReasons`). Every row must be decided;
  `Pack now` packs exactly the marked accessories (`includeAccessoryIds`) and compares them with what the
  server says THIS call packed (`checkRecordOps.prepItems` → `packedAccessoryUnits` per parent unit and
  `packedAccessoryLineIds`, never a re-read of line state). A short pack keeps the gate open and deploys
  nothing. A kit line's extras go through the same gate: Pack now is the narrowed kit-extras pack and the
  Leave rows travel to the kit deploy as `leaveAccessoryLineIds` (FEATUREDOCS/48), from a ticked kit and
  from a scanned one alike.
- **Return check.** `ReturnCheckDialog` (condition + notes for the selection; "Received scans save as …"
  for the dock). The old `ReturnConditionBar` is gone.
- **Receive part of a line (by count).** When the Receive covers exactly ONE line with more than one unit
  still out (a bulk line or a line of identical untagged units; `returnSplitTarget`,
  `src/lib/warehouse-return-split.ts`), the return check asks by COUNT: `Good · Damaged · Missing` steppers,
  Good starting at all of them (all back fine is still one tap) and `Still out n` for whatever is not counted,
  which stays Out for a later Receive (the job stays Out until the last unit is back). It adds no write: it
  fires the existing `checkInItems` once with one item per non-zero condition (`splitReturnItems`; the server
  honours `quantity`), notes on Damaged / Missing only. A selection of several lines, a kit or a single unit
  keeps the one-condition check. The Out row ⋯ has `Receive…` (the action bar's Receive narrowed to that row,
  `onReceive`). A Damaged or Missing count of standalone bulk comes off stock (see "Missing and damaged bulk
  come off stock"); the dialog says so only for such a line (`SplitTarget.offStock`).
- **Phone pack mode (§9.4).** A row tap opens `JobRowSheet` (status + case, tags, count, accessories first
  with their own action, a tick action, the row's menu under ⋯). The stage verbs sit in `StageActionBar`,
  pinned above the bottom nav (`PinnedAboveBottomNav`, shared with `BulkBar`) and ALWAYS present (see "Stage
  verbs row"). Not yet built: `Pack into` case chips and unit chips in the sheet.
- **Stage verbs row, toolbar and strip (UX fidelity, slice B).** Above the table, in order: toolbar row 1
  (`JobToolbar`: `Packing into` `CaseChips` with packed counts + `New` on To pick / Prepped, the `n need you`
  chip and `Find`), then the PERSISTENT verbs row (`StageActionBar`, shown with nothing ticked): To pick
  `Prep ▾` (disabled until lines are ticked, hint `select lines, or scan`), Prepped `Deploy all` +
  `Move to…` + `Move to Pick` (the last two disabled until ticked), Out `Receive all` (the Out verb is
  `Receive`, not `Return`), Returned `De-prep all` (no count on the idle verb: the stage strip's line count is the one number; a relocated accessory's sub-line says only where its parent is, `Aura is in LX-04`). Ticking narrows the forward verb to the selection
  (`Deploy 3`); sideways moves (`Move to Out`, `Move to case…`, `Report issue`) appear only while ticked
  (`StageAction.when`). `… all` runs the SAME handlers and gates over every top-level line of the stage
  (`scopeOf` in `use-job-stages.ts`); it never bypasses the deploy gate. The old dropdown inside the scan
  input is gone: the chips choose the active case (click the active one again to clear it, a sealed case
  can't be active). `n need you` = `needsYouIds` (`src/lib/warehouse-job-needs.ts`): lines with `Short n`
  (To pick), missing accessories or damaged units, derived from the row's own red-chip facts (a failed prep
  check has no data here); `Find` feeds `buildJobSections`' `ctx.query`; both filters are one pair shared by
  every stage and by the header ⋯ `Only what needs me`. The strip (`JobStageStrip`) is icon + mono count +
  word per stage, Close-out last with no count, stages before the active one counted green, and a thin
  progress bar (the share of lines that have left To pick, `stageProgress`). A footer line (`JobFooter`,
  `jobFooterText`): `19 of 30 prepped · accessories: n packed · n to pick` + `Print pull slip · Case labels`.
  Header: back chevron, `#number`, `View job ↗` button, `Job overview ↗` / `Equipment tab ↗` /
  `Only what needs me` in ⋯, `Packing list` in Documents ▾. The truck line, packer name, case kind, shelf
  ordering, skipped count and failed checks come from `warehouseDetail.rowFacts` (see "Derived row facts").
- **The card, the dock, the phone head, Close-out, kit members on To pick (UX fidelity, slice W3).**
  *One card (J16):* the stage row, the dock + result strip, both toolbars, the table and the footer sit in
  `JobCard` (`job/job-card.tsx`): bordered and lit on desktop, borderless on a phone. It is NOT
  `overflow-hidden` (sticky bar, portaled menus). *Dock (J15):* the dock draws no mode words. `Check only`
  (resolve a tag, write nothing; `CHECK_ONLY_MODE`, the page's `dockMode`) is switched from the page ⋯
  (`Check only (scans change nothing)` / `Scan to prep again`, `warehouseHeaderProps({ checkOnly })`) and is
  worn inside the input as a removable chip (`ScanDock` `modeChip`) while on; the chip's ✕ turns it off. One
  state, so the menu and the chip never disagree. *Phone head (J27):* `DetailHeader` `variant="warehouse"` on a
  phone is `WarehousePhoneHead`: one 56px row `‹ title / 2341 · status · truck line`, ONE ⋯ holding the page
  menu plus Documents (View job is `Job overview ↗`). The truck phrase is printed as given by `truckLine`
  (it used to print `Truck Truck …`). *Close-out (J32):* `CloseOutTab` is the prototype's stage body: the five
  stage-count tiles (the strip's own counts, `closeOutTiles`), one notice from the server's `pendingCount`
  (`closeOutNotice`), the damaged / missing lines reported on return (`closeOutReported`, from the summary's
  exceptions, with a link to the job's Finance tab to charge for them) and `Close out job` (a confirmed move,
  no Undo; blocked with a sentence until everything is back). The model is `src/lib/warehouse-close-out.ts`.
  *Kit members on To pick (J8):* `JobRowsCtx.kitVerify` (NOT `verify`) gives To pick the kit's member rows
  with `Verify` circles. It writes the same `verifiedKitItems` set the Prep kit confirm (`Verify first · Prep
  anyway`, `prepKits` / `actKit`) already reads, so the deploy gate checks exactly what it did; accessories
  deliberately keep `verify` off there (still `Pack n with parent`, not selectable).
- **Prepped case heads and drag (J18/J19).** A case head reads `LX-04 · 12 packed` (`containerPacked` from
  the container read's `unitCount`) with `Packing` / `Sealed` and `Active` dot-words; Loose reads `n lines`
  and "drop here to take out of a case". The case ⋯ is `buildWarehouseCaseActions`
  (`src/lib/row-actions/warehouse-case.ts`): Deploy this case · Seal / Unseal · Make active (never on a
  sealed or the active case) · Print label · Unpack everything · Remove case (red, confirmed; the server
  refuses a case with gear in it and says so). Seal / Unseal / Print label / Remove are
  `usePackingCaseWrites` (the Packing tab's closures and Undos). On desktop a Prepped row (grip handle) or an
  expanded accessory row (hold anywhere) drags onto a case head or Loose: `JobDnd` (`job-table-dnd.tsx`)
  plugs dnd-kit into `LineRowList`'s `wrapRow` / `wrapChild` / `wrapSection` / `dragHandle`;
  `dropRowIds` decides what moves (the ticked selection when the dragged row is in it) and
  `useMoveToCase().dropOnCase` runs the SAME `moveUnits` write the `Move to case…` dialog runs (no Undo,
  like the dialog). A phone has no drag: `Move to case…` stays in the row ⋯.
- **The job table's columns and row facts (UX fidelity, slice A).** Desktop columns are select · Item ·
  `Asset tag · case` · Qty · Status · ⋯ (`JOB_COLUMNS`, `job-table.tsx`). Everything per row is DERIVED on
  read in `src/lib/warehouse-job-row-facts.ts`, never stored: the tag cell (`SK-0012 … SK-0017` for 3+, `a · b`
  for 2, then `· LX-04` for packed units), the Status cell (the stage word, replaced by red dot-words `Short n`
  (To pick) / `n missing` (accessory units returned MISSING) / `n damaged` (units returned DAMAGED)), the
  sub-line (`n serialised|bulk · check on prep · n short · accessories n of m packed · Batt in LX-04`, each part
  only when its data exists) and the unit chips under an expanded serialised line (tag · case, tinted by the
  unit's own stage via the `gearStage` intent; a click calls the stage's ONE scan, `useWarehouseScan`).
  `LineRow` gained three additive fields for this (`tagsCell`, `statusFlags`, `chips`); with a `tag` column the
  title no longer prints `tags` inline. On a phone the red chips ride the title line and the kit tag leads the sub-line.
- **Row ⋯ menus.** Every line row and accessory row carries a ⋯ (also the phone sheet's `More…`), built by
  `buildWarehouseLineActions` / `buildWarehouseAccessoryActions` (`src/lib/row-actions/warehouse-*.ts`) over the
  SAME handlers the action bar calls, narrowed to the row (`job/row-menus.ts`): `Prep n + accessories` / `Prep
  parent only` (To pick), `Move to case…`, `Unpack · back to pick` (Prepped; later stages keep `Move to <stage>`),
  accessory `Pack with the parent` / `Pack into <active case>` / `Mark verified` / `Report a fault`, and the
  backend-lane verbs below.
- **Derived row facts and the backend-lane verbs (BK-W).** ONE bounded live read beside the bundle,
  `warehouseDetail.rowFacts` (`ReadBudget`, `truncated`), feeds the row builders through `RowFacts`
  (`src/lib/warehouse-row-facts-view.ts`): `shelf <location>` (the units' assets' `locationId`, `A3-14 +1` for
  several; To pick sorts lines by it), `PO-118 due 14 Nov` (the open sub-hire order covering the short line's model:
  its linked PO's number / expected date, else the sub-hire's own; needs `subHire:read`), `n skipped`, a
  `n failed check` red chip and the ✕ / ✓ / … glyph on a unit chip (the unit's LATEST check run, grouped by the
  records' shared `performedAt`; a unit never checked is `…`, never a pass; it also feeds `n need you`), and the
  header's truck line + packer name. All derived, nothing stored.
  - **`Skip for this job…` / `Pack anyway`** write the parent line's EXISTING `accessoryPlan.excluded` +
    `excludedReasons` through `lineItemWrites.setAccessoryExcludedNative` (needs `project:manage_line_items`, so the item
    is absent for a packer without it; a reason is required; a packed accessory must be unpacked first; an accessory fixed
    to the unit, not from the model's list, is refused). Skipped rows are derived from the plan (`Skipped · reason`, no
    child line exists). Its Undo is `undoSetAccessoryExcludedNative`, ids only, on `fieldEditUndo` (author, window, once,
    compare-and-set on the whole plan, refuses a snapshot that is not an accessory-skip row or that would newly exclude a
    packed accessory).
  - **`Where it has been`** is `activityLog.assetHistory` (the asset's audit rows + the jobs it was on, bounded, money
    redacted like every activity read) in a read-only sheet from the row (a one-asset line) and each unit chip ⋯.
    **`Run the check only`** opens the Scan page's Check mode on the tag (`/scan?mode=check&tag=`, its own exact Undo).
  - **Move to case / a drag now has an exact Undo:** `moveUnitsNative` records each unit's previous case in its audit
    row; `projectContainerPlanWrites.undoMoveUnitsNative` takes ids only and restores only units still where the move
    left them (author, 10-minute server window, once, partial = counted `skipped`).
  - `projectContainers.listForProject` returns `typeLabel` (the model of the asset that is the case: `Road case`).
- **No localStorage pick list.** The online pick list and its tick persistence are deleted; "picked" is the
  `To pick → Prepped` move (the pull sheet document remains under Documents).

## Smart scanner (the camera on the job page)

The dock's camera on `/warehouse/[projectId]` opens the ONE `CameraScannerDialog` with a live panel beside
the viewport (`panel` prop: under it on a phone, a right-hand column from a tablet up), so results show while
the camera keeps scanning. The panel is `src/components/warehouse/job/smart-scan/smart-scan-panel.tsx`, wired by
`use-smart-scanner.tsx`. The page also claims the shell's Scan (the phone bottom bar's centre button) with
`useScanTarget(onScan, { panel: true })` on the four scanning stages, and portals the same panel into the shell
camera's slot (`shellPanel`), so either camera gives the same live card. Rules:

- **It is a READ model, never a second pipeline.** Every decode goes to the page's existing scan path
  (`pick.scan.scan` / `movingScan` / `returnedScan`) unchanged; the panel's buttons only hand a tag back to
  that path (`Swap to AURA-06` is a scan of AURA-06), fire the newest strip entry's own `undo` / `action`
  (`Add as internal item`, below), or move the page's stage.
- **`Add as internal item`** sits beside `Leave it off` when the job has no line left for the scanned unit: a model it
  doesn't ask for (`Not on this job`) or already has all of (`Not needed`). One tap puts THAT unit on the job as its own
  Internal line (`warehouseWrites.quickAddAndCheckOut`: never quoted or billed, the billed line is not touched) and packs
  it like any pick scan: the active case, the run's check timing, the held batch (`useScanPrep.addInternal`). There is no
  second question; Undo (toast, strip and card, one closure) de-preps the unit and removes the line. The write refuses a
  unit booked on another job for these dates (`assertLineAvailable`, as every Internal add does), and the card never
  offers it on a unit that can't go out. One scan adds once: taking the offer spends it, and only a refused add offers
  again, with the reason. The entry carries the scanned `tag` (`ScanStripEntry.tag`), because its words hold only the
  item's name; the card finds its own entry by that tag, even under a saved scan waiting above it. No signal: a tap adds
  nothing and says so; a scan SAVED offline that turns out not to be needed is held with `scan it again to add it as an
  internal item`, never added by the replay. Kits, kit members and accessories are not offered it.
- **The card reads ONE lookup, `smartScan.lookup`** (`convex/smartScan.ts`, `warehouse` read, agent-reachable,
  `danger: low`), a subscription keyed on the last tag (no clock in the args), so it flips to `Packed · into
  LX-02` the moment the pipeline's write lands. It returns: the tag's identity and place; a verdict (`pack` ·
  `already` packed/out/back · `not_on_job` with what the job asks for in the same category and the nearest free
  unit of it · `blocked` with up to 3 same-model swaps · `guard` kit member/accessory · `kit` · `case` with
  its rows and what is still missing · `deploy` / `not_ready` / `return` · `info`); the job's progress
  (`floorCounts`); the pick list and `nextUp` (3 lines still to pick, nearest first), each row carrying its live
  ACCESSORY child lines under it as `accessories` (name + their own done / of; a kit's extras get one `<kit> extras`
  row, since the kit line itself is not a pick row); and `short` for the
  scanned model (`computeModelAvailability`, booked over stock for the job's dates). Bounded by one
  `ReadBudget`; a cut sets `truncated` and leaves a place absent. Every global-index read is org-checked.
- **The rules are pure and shared** (`convex/lib/smartScan.ts`): `assetScanBlock` (status, then test & tag
  FAILED/OVERDUE, then a dated booking elsewhere via `findAssetConflict`) — the SAME rule the offline prep
  replay enforces; `checkoutLineFor` (the job page lookup's candidate rule); `nearestFirst` (same place, then
  a sibling under the same parent, i.e. the next shelf over, then by name; places from `locationId` only, never
  stored); `placeLabel` (`Warehouse A / B2`). A swap candidate is AVAILABLE, not a kit member or accessory, on no
  job at all and not blocked. Words live in `src/lib/smart-scan-card.ts` (pure, one function per verdict).
- **Modes are the page's stages**: Pick = To pick, Load out = Prepped, Returns = Out (the chip menu moves
  the stage). Stocktake, Check / test & tag and Returns from any job are links (`/locations`, `/scan`,
  `/warehouse?mode=returning`). Done (`To pick` with nothing left) offers `Go to Prepped`; it never marks
  anything itself.
- **Offline in every mode.** Prepped/Out already save durably; **To pick now does too**: with no signal
  `useWarehouseScan`'s `saveOffline` captures a `prep` scan (`useDurableScans.capturePrepScan`, with the case
  that was active, absent = planned case, `null` = loose) instead of "not saved — needs signal". Replay commits
  through `scanIntake.commit` op `prep` → nested `checkRecordWrites.completeCheckAndPack` (no checks), after
  `assetScanBlock` and a check that the case is on the captured version. A kit, a borrow or a line with
  accessories to choose is kept for review on the job list, never guessed. The fingerprint binds the case for
  `prep` only, so deploy/return receipts written before it still match. Check only never queues a write. The
  To pick strip shows saved prep scans above the live entries; the panel's banner counts them.
- **The run: questions never mean closing the camera** (`docs/designs/scanner-run-mode.md`, Phase 1). Every
  question a To pick scan raises (accessories, check timing, borrow from a kit, unseal a case) goes
  into the page's ONE prompt queue (`useScanPrompts`, pure rules in `src/lib/scan-prompt-queue.ts`), oldest first,
  so a fast second scan never replaces an open question (the old single slots did). The head renders through ONE
  body and two frames (`PromptFrame`): a dialog with the camera closed, a card in the panel with it open
  (`ScanPromptHost`; `n waiting` and `Later` on the card). Every answer calls the handler the dialog always called;
  nothing new is written. **Pause smartly:** a blocking head (check timing, unseal) or 3 questions
  waiting drops reads (never replayed) with a different sound, and the panel says `Paused · answer below`; the
  camera itself stays on. A re-asked unit brings its card to the front instead of a second card.
- **Run bar: the Case chip** (To pick). The panel's `Case ▾` is the toolbar's own choice (`Planned` / `Loose` / a
  case with its packed count; sealed ones locked). A scanned case tag, or choosing a sealed case, never packs into a
  sealed case silently: it asks `Unseal and pack` (`useCaseScan`, the existing `unsealNative`). `+ New case` takes a
  name, or the next scan of a case's tag (`useNewCaseByScan`, which takes that read before the pipeline), through the
  same `projectContainersWrites.createNative` and schema as the New container sheet; the new case becomes active.
- **Run bar: re-pack on Prepped** (`useRepack`, the plan's Phase 1b). The Prepped panel's `Scans ▾` chip is re-pack's
  OWN switch, never the To pick case (so a case left chosen there can't turn load-out scans into moves). `Load out` (the
  default) keeps a scan sending gear out. A re-pack choice (a case, `Loose`, or `Scan a case`: the next case tag scanned)
  makes a scan MOVE the gear instead: `planRepackScan` (`src/lib/warehouse-repack-scan.ts`, pure, over the page's own
  live lines) decides what one tag moves (a serial unit with the accessories travelling with it, never a relocated one;
  a kit whole, a member's own tag refuses; a bulk bin's prepped units; a scan matches either UPC form) and the write is
  the existing `moveUnits` with its exact Undo (`announceUnitMove`, ONE closure for the toast and the panel's card).
  Loose gear moves straight in; gear packed in ANOTHER case asks `Move to LX-04?` (a blocking prompt, so reading
  pauses); a sealed target asks `Unseal and pack` and then becomes the re-pack target. Check only describes, never
  moves; no signal says not moved. Leaving Prepped switches re-pack off; it is never remembered.
- **Run bar: checks** (the plan's Phase 2). On To pick the panel's `Checks ▾` chip is the toolbar's own check timing
  (`Ask` until the first check-needing scan is answered, then `As I scan` / `Bulk after`; never off) plus `Check only`.
  Held scans show as `n to check · n to pack` with `Run checks ›`. With the camera open the check form (`ItemCheckForm`
  `inline`, the same body as the Sheet) renders IN the panel: `Skip for now` sends the item to the back, a scan of an
  item still to check jumps to its form (the one in your hand), and `Back to scanning` hands every check still to do
  back to the held list (the Sheet's Cancel dropped them). The run's reorderings are pure (`src/lib/check-run.ts`); kit,
  de-prep and return checks keep Cancel (one flow). A check-needing scan while a form is open is held, never replaces it.
  A single check on the form pauses reading; a run through several keeps reading. The form names the unit by the
  scanned tag (`act` plans carry `tag`). With any camera open, a phone's toasts sit at the top, below the title row
  (`src/lib/camera-open-store.ts`, read by the Toaster), so they never cover the panel's buttons.
- **Run bar: accessories** (the plan's Phase 3). `Accessories ▾` (To pick AND Prepped, one setting: `Ask` · `Defaults`
  · `All` · `Item only`) answers a pick scan of a parent with no card (`Defaults` packs the DEFAULT accessories, `Item
  only` the parent alone; `Ask` keeps the card and D10's "remember for the next n"); a parent already packed still asks.
  On Prepped it pre-decides the deploy gate's rows (`All` → Pack now, `Defaults` → DEFAULT Pack now / OPTIONAL Leave,
  `Item only` → Leave); the gate settles itself only when every row is an OPTIONAL left behind, otherwise its card shows
  with the rows pre-set and a DEFAULT left behind still needs its reason. The one rule is `src/lib/scan-accessory-choice.ts`.
  With a camera open the deploy gate, `Deploy Verified Only` and the kit confirm are cards in the panel (`GateHost`,
  one body each on `PromptFrame`), dialogs with it closed. A reason's scope (decision Q8): `Just this one`, `All left
  behind` (the same reason on every DEFAULT left on the card) and `Every <model> on this job` (with
  `project:manage_line_items`: once the gate settles, the same accessory is skipped with that reason on every other line
  of the model still to pick it, through `setAccessoryExcludedNative` per line, ONE toast whose Undo reverses exactly
  those writes; `src/lib/warehouse-leave-scope.ts` decides which lines, `use-leave-scope.ts` writes).
- **Run bar: the rest** (the plan's Phase 4). On Out, `Condition ▾` (Good / Damaged / Missing, a note under a bad one) is
  the SAME `returnCheck` the Out list's `Received scans save as` link sets, so a bad return never closes the camera.
  The bulk bin count (De-prep) is a card with a − n + stepper while the camera is open (`BinCountDialog` `variant`).
  The To pick Done card adds `Deploy all n` beside `Go to Prepped`: the Prepped stage's own `Deploy all` (the accessory
  gate, as cards, included), nothing new behind it. Borrow from a kit and the deploy gate's saved-scan
  review were already cards (Phases 1 and 3).
- **Remembering the run** (the plan's Phase 5). The Checks chip and the Accessories chip are remembered per member per org
  in `userScanPreferences` (one row, ids from the verified token; `convex/userScanPreferences.ts`, `get` / `setNative`,
  one audit row per change with before / after), never `localStorage`. Which value a chip starts on is ONE pure rule,
  `src/lib/scan-run-settings.ts`: check timing = the member's own, else `Ask`; Accessories = the member's own, else the
  org's `scanAccessoryDefault` (Settings → Assets → Scanner, absent = `Ask`), and the chip's `Use the office default`
  clears the member's own. A change shows at once and saves in the background (`useScanRunSettings`); a failed save
  only means it isn't remembered. The active case and `Check only` are deliberately not remembered. On an iPad (the
  side-by-side camera layout, from 800px) the panel column is 360–420px.
- **A compact phone layout** (owner 2026-12-14: "the scanning window is so small"). The panel's head is ONE row:
  the short mode pill (`Picking · #261203`, `ScanModeMenu` in `src/components/scanner/scan-mode-menu.tsx`, the job's
  name only in its accessible name and menu), the stage's main chip (`Case ▾` on To pick, `Scans ▾` on Prepped,
  `Condition ▾` on Out) and a `⋯` (`More settings: …`) holding the rest: `Checks` (with `Check only`) and
  `Accessories` (with `Use the office default`), each group marking its current choice. `Check only` on shows a line
  under the row with `Turn off`. On a phone with a panel the camera dialog has no title row and no footer
  (`dialogLayout`'s `compact`): the status line and torch sit on the picture and the close ✕ floats over it.

## Lifecycle Flow

Gear flows **left to right** through five stages. The primary button in each tab advances
gear one step; a secondary **"Move to …"** button reverses one step (see *Move-back* below)
for correcting a misclick — the derivation itself still keys off the item's real
status/prepStatus, so a reversed item is simply re-derived at its new stage:

```
Pick/prep → Prepped → Deployed → Returned → De-prepped   (→ forward buttons)
Pick/prep ← Prepped ← Deployed ← Returned ← De-prepped   (← Move-to back buttons)
```

The project warehouse page header renders a **lifecycle stepper** (`WarehouseLifecycle`,
fed by `summarizeWarehouseStages` from `warehouse-stages.ts`) showing a live count of gear
at each stage as a distribution — so returned gear sits in its own node and is never folded
back into Prep or Deploy. The stage model is a single pure function, `deriveItemStage`,
unit-tested in `warehouse-stages.test.ts`.

**The cardinal rule: `status === "RETURNED"` always wins.** A returned piece of gear reads
as *Returned* (still `prepStatus=PACKED`, awaiting de-prep) or *De-prepped* (`prepStatus`
reset off PACKED), and can never be re-derived as "needs prepping". This fixes two confusing
bugs where the flow appeared to run in reverse:
- An early-returned item used to reappear in **Pick/Prep**, looking like it had never gone out.
- A returned item used to show in the **Deploy** tab (because the de-prep action lived there),
  so returning gear "went back to Deploy".

**The tabs are named after the stage the gear is IN, not the action** — so the tab bar reads
exactly like the lifecycle: **To pick → Prepped → Out → Returned → De-prepped** (then
**Close-out** as a trailing utility). The primary button inside each tab
performs the action that advances gear to the next stage:

| Tab (stage gear is in) | Shows | Button → next stage |
| --- | --- | --- |
| Pick | `pickPrepItems` (not yet PACKED) | Prep → Prepped · (first stage, no back) |
| Prepped | `preppedItems` (PACKED, not out) | Deploy → Deployed · **Move to Pick → Pick** (deprep) |
| Deployed | `checkedOutItems` (CHECKED_OUT) | Return → Returned · **Move to Prepped → Prepped** (un-deploy) |
| Returned | `returnedItems` (RETURNED + PACKED) | Deprep → De-prepped · **Move to Deployed → Deployed** (un-return) |
| De-prepped | `deprepedItems` (RETURNED, prepStatus off PACKED) | **Move to Returned → Returned** (un-deprep, per row) |

### Move-back (reverse a stage)
Every stage's primary button advances gear one step; each stage past Pick also has a
**secondary "Move to …" button** that reverses one step, so an operator can correct a
misclick without a workaround. The reverses mirror their forward mutation exactly —
flipping unit + asset status (and kit/standalone bulk-availability, opposite sign) back:

| Reverse | Server action → Convex mutation | Effect |
| --- | --- | --- |
| Prepped → Pick | `deprepItem` / `deprepKit` | remove packed units, `prepStatus` → PENDING |
| Deployed → Prepped | `undeployItems` / `undeployKit` → `warehouseOps.undeployItems`/`.undeployKit` | units CHECKED_OUT → prepped, assets → AVAILABLE @ default location, bulk availability +1 (kit AND standalone) |
| Returned → Deployed | `unreturnItems` / `unreturnKit` → `.unreturnItems`/`.unreturnKit` | units RETURNED → CHECKED_OUT, assets → CHECKED_OUT @ project location, bulk availability −1 (kit AND standalone) |
| De-prepped → Returned | `undeprepLine` → `.undeprepLine` | line `prepStatus` → PACKED (status stays RETURNED) |

Selection is parsed by the shared `moveBackSelection` helper (same bulk `id:idx` / line-id /
kit-parent parsing as the forward handlers), routing kit parents to the kit reverse and the
rest to the item reverse. **Reverses flip whole units** — they do not sub-split a tagged bulk
pool's quantity (matches how bulk deploy/return create whole unit rows). Legacy unit-less
lines (deployed via `checkOutDeployWholeLine`) restore their line counters directly and skip
the unit rollup (which would otherwise zero them).

#### Undo (#1222) — a second, faster path to the same reverses
The Move-back buttons above are a deliberate, menu-driven correction. **Undo** is
the same reverses (`undeployItems`/`undeployKitsBatch` for a deploy,
`unreturnItems`/`unreturnKitsBatch` for a return), offered from the toast the
moment a deploy/return happens — no menu, no navigating to find the row. Added
once in `src/hooks/use-warehouse-writes.ts` (D2 of
`docs/designs/qol-sweep-2026-09.md`: reversibility is a property of the
mutation, not of the button), so every one of the six browser-direct warehouse
writes (`checkOutItems`, `checkOutKit`, `checkOutKitsBatch`, `checkInItems`,
`checkInKit`, `checkInKitsBatch`) now shows a `toast.success("Deployed 12
items", { action: { label: "Undo", … } })`-style toast, 10 seconds, with the
action **omitted** (not disabled) when the operator lacks the REVERSE
permission — a `check_out`-only role can deploy but is never offered Undo on
it, since undoing a deploy needs `check_in` (and the mirror for returns).

The one behavioural difference from a plain Move-back click: **Undo also
reverts the auto-advance** (#1160) the forward call made, via
`revertAutoAdvanceAuditId` — see
[76 — Project Status Automation](./76-project-status-automation.md#reverting).
A manual Move-back click still never touches status.

**Footgun (fixed, gearflow#797): a RETURNED unit's `prepStatus` is stale history, never
"live" state.** Returning a unit (`returnLineUnits`) flips its `status` to `RETURNED` but
deliberately leaves `prepStatus` untouched (still `PACKED` from prep) — that field is kept
as a record of what was packed, not a live flag. `deprepItemInner` (the "no check items
configured on this model" direct-deprep path — see `warehouse-check-policy.ts`) resets the
*line's* `prepStatus` to `PENDING` and then calls `syncLineItemRollup`, which re-derives
`prepStatus` from the unit rows via `deriveOrderLinePrepStatus`. That helper used to promote
the line back to `PACKED` the instant **any** unit had `prepStatus === "PACKED"` — including
the just-returned unit whose `PACKED` was stale — silently reverting the deprep in the same
mutation call (toast says "removed from prep"; the item never leaves the Returned tab).
Fixed by excluding `RETURNED`/`CANCELLED` units from that check in both copies of the helper
(`convex/lib/lineItemUnits.ts`, `src/lib/line-item-units.ts`). Reproduced 100% of the time
for any returned item whose model has zero check items configured (models with check items
route through `completeCheckAndDeprepLineCore` instead, which never calls the rollup).

**Second half of the same footgun: a RETURNED line's direct deprep must cascade to its
accessories.** `isInReturnedStage` keeps an accessory parent on the Returned tab while *any*
accessory child is `RETURNED` + `PACKED`. `deprepItemInner` used to reset only the parent,
so a returned item with accessories toasted "Removed 1 from prep", stayed put, and every
retry was a no-op (nothing prepped left to remove) — worst on a multi-quantity line of one
model (de-prep 1 of 2). A `RETURNED` line now takes the same reset as the check path:
`resetReturnedLinePrep` (`convex/checkRecordOps.ts`) is the one body behind both
`deprepItemInner` and `completeCheckAndDeprepLineCore`, so a retry also heals rows already
stranded this way. Regression: `convex/deprepReturnedAccessories.test.ts`.

**A line of N units is de-prepped unit by unit.** Two USB DIs on one line used to move to
De-prepped together because deprep reset the *line*. `deprepReturnedLine`
(`convex/checkRecordOps.ts`) now resets `count` RETURNED + PACKED units (the scanned asset
first, then highest ordinal) and only the accessories of those units; the line stays
`PACKED` — and on the Returned tab — until its last packed unit goes, which is the whole-line
reset. The check path (`completeCheckAndDeprepLineCore`) de-preps one unit per call, matching
the page's one-queue-entry-per-unit. The tabs count from the unit rows
(`returnedPackedUnits` / `deprepedQuantity` in `warehouse-types.ts`; `groupItems(…,
"returned")`), and a line with both packed and de-prepped units appears on both tabs, like a
partially prepped bulk line across Pick and Prepped. "Move to Returned" (`undeprepLine`)
re-packs the line's returned units with it. Accessories follow their own parent unit: a
serialised accessory resets with its parent asset, and a *shared* accessory line (one battery
line serving every handheld) only leaves the Returned tab once no parent unit still has its
accessory packed; the Returned tab lists only accessories still packed
(`accessoryChildrenForStage(…, "returned")`). Not split: a bulk-pool row carrying quantity > 1
(one unit row), and rows de-prepped before this change (line `PENDING`, stale `PACKED`
units) — both de-prep as a whole line, as before.

(Internal `TabsTrigger`/`TabsContent` values are unchanged — `pick-prep`, `check-out`,
`check-in`, `deprep`, `deprepped` — only the visible labels are the stage names.) Items are
**prepped** (packed) before being **deployed** (checked out), and **de-prepped** (return checks
run, back into inventory) after being **returned**.

### Pick/Prep Tab
- Scan or select items to prep
- Container dropdown next to scan input — select a case asset or type a custom container name
- Container assets (from configured case category) auto-added to project on first prep
- `prepItemDirect()` sets `prepStatus=PACKED` and `prepContainer` without deploying (status stays `CONFIRMED`)
- **Per-unit fulfillment model (no line splitting)**: prep never splits the line or decrements its
  `quantity`. A multi-qty line stays one row; each prepped item is a `projectLineItemUnit` row
  (`prepStatus=PACKED`) carrying its own `assetId` (serialized), `bulkAssetId` (tagged bulk), or
  neither (untagged bulk — see "Partial prep of untagged bulk lines" below). The line's
  `packedQuantity`/`checkedOutQuantity`/`returnedQuantity` counters and coarse `status`/`prepStatus`
  are **rolled up** from its units by `syncLineItemRollup`. Which stage a bulk line's units belong
  to is derived from those unit rows (see quantity-aware staging below), so a partial prep leaves the
  remaining units in Pick instead of moving the whole line.
- Items with no check items assigned are prepped directly; items with checks go through the check queue
- **Sub-hire items skip the asset picker**: When `handlePrepSelected()` processes selected items, it checks `!li.isSubhire` before routing a serialized item (no `assetId`, no `bulkAssetId`, SERIALIZED model) to the asset picker. Sub-hire items are third-party gear with no internal asset record, so they are prepped directly without asset assignment.
- **Serialised routing is `assetType !== "BULK"`, NOT `=== "SERIALIZED"`.** `handlePrepSelected()` decides whether a non-bulk-asset line needs the asset picker. The Convex model mirror stores `assetType` as OPTIONAL, so a model whose mirror doc omitted it reads back `undefined`. Testing `=== "SERIALIZED"` then failed and the line fell through to the bulk/generic prep path. Prisma defaults `assetType` to `SERIALIZED`, so "not BULK" is the mirror-gap-proof reading for a line with no `bulkAssetId`. Genuine BULK lines are routed to the bulk path (below). Per-asset prep is regression-tested in `warehouse-prep.int.test.ts`.

#### Partial prep of untagged bulk lines (quantity-aware staging)
A genuine BULK line with **no bulk asset tag assigned** (no per-unit identity) used to be
prepped/deployed **whole-line**: `prepUnit`'s no-asset/no-bulk branch flipped the entire line to
`prepStatus=PACKED`, so ticking *1 of 10* moved **all 10** into Prepped ("they don't have asset
tags" and all jump over). Now these lines track prep **per unit**, exactly like tagged bulk:
- `prepUnit` (in `convex/lib/fulfillment.ts`) creates one **generic** qty-1 `projectLineItemUnit`
  (no `assetId`, no `bulkAssetId`, `prepStatus=PACKED`) per packed item, capped at the line's
  ordered `quantity`. The single-unit / legacy (`quantity <= 1`) case keeps the whole-line flip.
- Deploy: `checkoutItems`' no-asset/no-bulk branch calls `checkOutGenericUnits` (in
  `convex/warehouseOps.ts`), flipping up to `want` prepped generic units to `CHECKED_OUT`. Only
  lines that were never unit-prepped fall back to `checkOutDeployWholeLine`.
- Deprep + return already handled generic units (`deprepItem` deletes packed units LIFO by count;
  `returnLineUnits` §3 flips checked-out units up to `quantity`).
- **UI staging is unit-derived** (not the binary line `prepStatus`). `bulkUnpackedRemaining` /
  `bulkPackedWaiting` (in `warehouse-types.ts`, unit-tested in `bulk-unit-counts.test.ts`) split a
  bulk line's units across stages: the Pick tab shows/counts units still to pick, the Prepped tab
  shows/counts units packed-and-waiting — so one line can appear in **both** Pick and Prepped
  during a partial prep. The `pickPrepItems`/`preppedItems` filters and `groupItems`' bulk
  `unitCount` (via the `countStage` arg) all read these helpers. This uniformly fixes tagged bulk
  and serialized-unassigned multi-qty lines too. Regression-tested in `warehouse-prep.int.test.ts`
  ("untagged bulk: …").
- Bulk items display as expandable groups with individual unit rows (Unit 1, Unit 2, etc.) — each unit gets its own check dialog
- `deprepItem()` reverses prep: clears `prepStatus` to PENDING (split items stay as independent line items)

#### ⚠️ Tagged-bulk quantity — the ONE unit carries the packed count (don't overwrite it)
A **tagged** bulk line (`bulkAssetId` set) keeps exactly ONE `projectLineItemUnit`
per `(line, bulkAsset)` whose `quantity` is the total packed/checked-out count; the
line's `checkedOutQuantity`/`packedQuantity`/`returnedQuantity` rollups are *derived*
from it by `syncLineItemRollup` → `computeRollupCounters`. Bug history (issue #8):
`prepUnit`'s bulk branch OVERWROTE that unit's `quantity` to `args.quantity` on every
call, and the client expanded a bulk prep into N `{quantity: 1}` entries — so a
16-unit prep collapsed the unit to `quantity: 1` ("16 on the job, shows qty 1").
That cascaded: deploy → `checkedOutQuantity: 1`, and the return path decremented 1 at
a time (return had to be clicked 16×). Fixes:
- `prepUnit` bulk branch **accumulates** (`existing.quantity + addQty`), capped at the
  line's ordered `quantity` — correct whether the caller sends one aggregate entry or
  N per-unit entries, and for incremental prep. The warehouse page now sends ONE
  aggregate entry per bulk line.
- `warehouseOps.checkoutKit` deploys each line at its **own** `quantity`, not a
  hardcoded `1` (a bulk kit member of qty 16 was rolling up as 1).
- `returnLineUnits`' bulk branch defaults `quantity` to the **full remaining**
  checked-out quantity (was `?? 1`), so one return action brings back all 16; an
  explicit `quantity` is still honoured for partial returns.

#### ⚠️ Standalone bulk checkout/checkin now maintains `bulkAssets.availableQuantity` (gearflow#801)
`bulkAssets.availableQuantity` — the registry's "Available" column
(`asset-table.tsx`) — was only ever adjusted by kit checkout/checkin
(`collectKitBulkAdjustments`) and DEDICATED-mode accessory attach/detach
(`assetAccessoriesWrites.ts`). A bulk asset added **directly** to a project line
(not inside a kit) went through `checkOutBulkItem` (`warehouseOps.ts`) and
`returnLineUnits` (`convex/lib/fulfillment.ts`), neither of which touched
`availableQuantity` — so for any bulk stock only ever deployed standalone, the
registry's live "Available" number just sat wherever creation/kit activity last
left it, permanently drifting from real usage.

Fixed by having both the forward path and its move-back reverse call
`adjustBulkAvailability` (`convex/lib/inventory.ts`) for **standalone** (top-level,
non-kit-child) bulk lines:
- **Checkout** (`checkOutBulkItem`) deducts the DELTA over what the line already
  had checked out — so a repeat/idempotent checkout call for the same total
  quantity doesn't double-consume stock.
- **Checkin** (`returnLineUnits`' bulk branch) restores the actually-returned
  quantity, unconditionally regardless of `returnCondition` — a bulk asset has no
  per-unit condition bucket to route DAMAGED/MISSING into (unlike serialized
  assets going to `IN_MAINTENANCE`/`LOST`), matching kit checkin's existing
  unconditional restore.
- **Move-back** (`undeployItems` / `unreturnItems`) mirrors the forward
  adjustment in the opposite direction via `flipLineUnits`' new `bulkFlips`
  report + the shared `applyBulkFlipAvailability` helper, so a misclick
  correction doesn't leak or double-consume shelf stock.

The gate is `!lineItem.isKitChild` — kit members are the kit's own responsibility
(`collectKitBulkAdjustments` off `kitBulkItems`, a different table entirely, never
touched by these code paths), and accessory children also set `isKitChild: true`
so they're out of scope here too (see [FEATUREDOCS/48](./48-child-assets-accessories.md)'s
SHIPS_WITH/DEDICATED split — SHIPS_WITH accessory bulk children still have this
same gap, tracked as a follow-up, not fixed by this change). Regression:
`convex/bulk-fulfillment-quantity.test.ts`.
- Regression: `convex/bulk-fulfillment-quantity.test.ts` drives prep → return through
  the real `prepUnit`/`returnLineUnits` with a `convex-test` harness.

### Deploy Tab
- Shows items with `prepStatus=PACKED` and `quantity > 0` (prepped but not yet deployed)
- **Move to Pick (deprep) button** — a secondary `variant="line"` button next to Deploy that
  sends the selected prepped units *back* to the Pick stage. It reuses `handleDeprep(selectedOut)`
  (the same callback the De-prep tab uses): prepped-but-never-deployed items have no RETURN check,
  so they route straight through `deprepItem`/`deprepKit`, which removes the packed unit rows and
  resets the line's `prepStatus` to `PENDING`. Partial selections are honoured (deprep N of M).
  This is the "move stuff back a stage, not just forward" affordance — every stage's primary
  button advances gear; the Prepped stage additionally offers a reverse.
- **Excludes `status === "RETURNED"`** (leaf, kit-child and grandchild filters) — returned gear belongs in the De-prep tab, not here
- Split items (qty=1) flow through the serialized deploy path regardless of whether they have a `bulkAssetId`
- Items grouped by `prepContainer` with section headers (Package icon + container name)
- X button on container headers to clear container assignment
- Container line items auto-deploy when all contents are deployed (`syncContainerStatus`)
- Permanent accessories (`childKind === "ACCESSORY"`) cascade with their parent automatically (they're permanently attached). `checkOutItems` is always called with `includeAccessories: true`, so accessories deploy/return by default whenever their parent does. **The effective accessory set is the line's stored `accessoryPlan`** (issue #794 — defaults minus what the PM deselected at add-time, plus any optionals opted into), resolved by one shared function (`resolveLineAccessoryPlan`) that prep, checkout, and the office add form all consult — a deselected default can no longer be silently re-expanded at checkout. Accessory children get the same grouping/verification-circle treatment kits do (`"accessory-group"` `GroupEntry`) and a Deploy-time gate blocks/asks-why on missing accessories — see [Child Assets / Accessories](./48-child-assets-accessories.md). `checkOutItems`'s per-item `includeAccessoryIds` allow-list is now driven from the warehouse UI too: a partially click-to-verified accessory parent gets a `kitConfirm`-style **"Deploy Verified Only" / "Deploy All"** choice (issue #794's remaining acceptance criterion) — picking "Verified Only" deploys the parent with just the verified accessories via `includeAccessoryIds`, leaving the rest sitting PACKED-but-not-deployed to be caught up on a later, separate deploy of the same line.

### Return Tab
- Shows items with `status === "CHECKED_OUT"` only
- Split bulk items (qty=1 with bulkAssetId) use the serialized return path
- Items grouped by `prepContainer` with section headers (same as Deploy tab)
- Container line items auto-return when all contents are returned (`syncContainerStatus`)
- Permanent accessories cascade back with their parent automatically on return — no separate rows or toggle; return-side partial cascade is unchanged/out of scope for issue #794 (deploy-side only). See [Child Assets / Accessories](./48-child-assets-accessories.md).

### De-prep Tab
- Shows gear at the **Returned** stage: `status === "RETURNED"` and `prepStatus === "PACKED"` (`returnedItems` filter; kit parents surface if any child/grandchild matches). Once de-prepped, `prepStatus` resets off PACKED and the item leaves this tab.
- Renders by **reusing `DeployTab` with `mode="deprep"`** — identical grouping (`groupItems(returnedItems, "deploy")`), container sectioning (`deprepContainerGroups`) and selection keys (`allDeprepKeys` / `selectedDeprep`), so `handleDeprep` parses them exactly as before. Only the chrome differs: no deploy scanner, no accessories toggle, a single primary **Deprep** button, and the "remove container" action is hidden.
- The **Deprep action moved here from the Deploy tab.** `handleDeprep` (lifted to a named callback in the page) runs RETURN checks where the model has check items (`fromDeprep: true` check queue), otherwise deprep straight back into inventory via `deprepItem`/`deprepKit`. Kits route through `startKitCheckFlow(..., "RETURN", "GOOD", true)`.

### Bulk Check-In Tab — REMOVED
The project-wide accessory-totals check-in tab was **removed from the warehouse UI**
(accessories are no longer surfaced as a separate warehouse concern — they cascade
silently with their parent). `src/server/bulk-checkin.ts`, its int test, and the
`bulk-checkin-tab.tsx` component are gone. The engine survives as Convex-native
code (`convex/lib/bulkCheckin.ts` → `warehouseOps.checkInBulkTotals`) with a live
caller as of issue #944 — the returns station's bulk-tag scan
(`returnsWrites.returnBulkNative`, see [Returns Station](#returns-station) below).
See [Bulk Check-In Totals](./52-bulk-checkin.md) for the full engine writeup.

### Scan Flow
- `quickAddAndCheckOut()` adds items to project and **preps** them (sets `status: "CONFIRMED"`, `prepStatus: "PACKED"`) — does NOT deploy directly
- `lookupAssetForScan()` treats scanned serialized assets as serialized (not bulk) even if the matching line item has qty > 1

#### Scan-to-assign in the "Assign assets" dialog

Prepping a multi-quantity serialised line opens a dialog with one dropdown per
unit — eleven headsets means eleven dropdowns. A packer holding the gear already
knows which unit they picked up, so the dialog carries its own scan field
(`AssetTagInput`, `continuous`) that fills the next slot the tag can go in.

Resolution is a pure function, `resolvePickerScan`
(`src/lib/asset-picker-scan.ts`), with four outcomes — the component only
applies the result and plays the matching `useScanFeedback` tone:

| Outcome | When | Feedback |
|---|---|---|
| `assigned` | first empty slot whose pool contains the tag | `success` |
| `already-assigned` | the tag is already sitting in a slot | `exception` + which slot |
| `no-slot` | the tag's model is in the dialog but every slot is full | `exception` |
| `unknown` | not an available asset for anything here | `error` |

Two ordering rules that look arbitrary and aren't:

1. **`already-assigned` is checked BEFORE searching for an empty slot.** Without
   it, re-scanning a unit you already logged would duplicate it into the next
   empty slot. Head-down through eleven identical headsets, "did that one
   register?" is the question actually being asked, so it answers with the slot
   number instead of silently doing nothing.
2. **`no-slot` is distinct from `unknown`.** "You've already got enough of
   those" and "that tag is wrong" send the operator to different places.

Matching is case-insensitive (printed labels and HID wedges disagree about case
often enough that a case-sensitive miss reads as a broken scanner), and the tag
passes `normaliseScannedValue` first, so a decode outside the tag grammar is
dropped rather than reported as an unknown asset.

**The scan field is `sticky`** — `DialogContent` is the scroll container, and
eleven slots would scroll it out of view exactly when it's being used every few
seconds.

**⚠️ Scan resolution reads `assetPickerItemsRef`, never the `assetPickerItems`
state directly.** Continuous scanning delivers hits from a decode callback, so
the handler React invokes is the one captured at the last COMMITTED render. Two
units scanned before that commit lands would both resolve against the same rows,
pick the same empty slot, and the second would silently overwrite the first —
eleven headsets scanned, ten assigned, no error anywhere. The ref is written
synchronously *before* the `setState`, so each scan sees the previous one
regardless of render timing.

Every picker write (dialog open, scan, dropdown) goes through
`applyAssetPickerItems`, which updates the ref and the state together;
`setAssetPickerItems` is called in exactly one place. Don't add a second write
site, and don't "simplify" the resolver's input back to the state value — a
test in `asset-picker-scan.test.ts` deliberately asserts that resolving two
scans against stale rows DOES collide, so the reason for the ref stays visible.

**⚠️ This nests a Radix modal Dialog (the camera) inside a Radix modal Dialog
(the picker).** That is supported and covered by
`src/components/scanner/__tests__/nested-in-dialog.smoke.test.tsx`, which pins
the behaviour that matters: the host stays mounted, the host is inert while the
camera is on top, the host is INTERACTIVE again once the camera closes (the
`pointer-events: none` leak CLAUDE.md warns about), and the camera is released
both on scanner close and on host teardown. Don't swap the camera for a Base UI
popup here — see the composition rule in CLAUDE.md.

#### Scan Feedback (Audio + Haptics)
The three scan mutations on `warehouse/[projectId]/page.tsx` — `scanMutation` (Pick/Prep),
`deployScanMutation` (Deploy tab), `returnScanMutation` (Return tab) — play an audio tone
**and** a vibration pattern on every resolve result via the shared **`useScanFeedback`**
hook (`@/hooks/use-scan-feedback`, backed by `src/lib/scan-feedback.ts`; see FEATUREDOCS/14
§"Audio / Scan Feedback" for the underlying implementation and the legacy `playBeep` defects
it replaced). One toggle controls audio and haptics for every scanner at once — one
toggle, not two (#1220, D5 of `docs/designs/qol-sweep-2026-09.md`); it is a page-menu item
(`Scan sounds: On/Off`, same `rvlt.scanAudio` key) on the surfaces that use it. (The old
`<ScanFeedbackToggle>` icon button was deleted in Phase 16 with its last consumer.)

Each resolve branch maps to one of the 4 tone kinds (`SCAN_FEEDBACK_TONES`), each mirrored
one-for-one by a vibration pattern (`SCAN_FEEDBACK_HAPTICS`, `navigator.vibrate` shape — a
single short tick for `success`, two firm buzzes for `error`, a double tick for `exception`,
barely-there for `info`; a table test pins the two maps to the same key set):
- **`success`** — every `toast.success(...)` branch: kit/item prepped, deployed, returned,
  or a kit-member scan verified.
- **`error`** — hard failures that block the scan outright: not on project, already
  deployed, not prepped yet, TT-blocked, asset unavailable, wrong-kit member scans, etc.
- **`exception`** — resolved but needs the operator's attention rather than a clean
  success or a hard stop. Three specific branches, shared across all three mutations:
  1. `reason === "already_returned"` (all units are already back — nothing to do, but
     it's not an error).
  2. The final `else` fallback when `lookupAssetForScan` doesn't recognise the tag at all
     ("Asset not found" — unknown tag).
  3. `result.type === "asset_child"` (scanned an accessory instead of its parent — the
     UI redirects with "scan the parent"; disambiguation, not failure).
  The Pick/Prep mutation's "asset found but not on this project, want to add it?" prompt
  (`setAddPromptData` / `setAddPromptOpen`) also plays `exception` for the same reason —
  it's a decision point, not a verdict.
- **`info`** — not currently wired to a warehouse call site; reserved for neutral
  heads-up moments (see FEATUREDOCS/14). Available to future consumers of the hook, e.g.
  the WS5 returns station.

A mutation's own `onError` (the server call itself failing — network, permission, etc.,
distinct from a resolved-but-rejected scan result) always plays `error`.

**iOS Safari does not implement `navigator.vibrate`** — `playScanHaptic` feature-detects and
silently no-ops there (accepted outcome, not a bug; see `src/lib/scan-feedback.ts`). Android
handhelds buzz distinctly per verdict; the toggle silences both audio and haptics together.

#### Scan History Strip (#1223)

`useScanFeedback().play(kind, entry?)` takes an optional second argument —

```ts
interface ScanHistoryEntry {
  label: string;   // what was scanned, as the operator would say it — "SM58 · A-1042"
  outcome: string;  // the verdict in words — "Prepped", "Already deployed"
  undo?: { label: string; run: () => void | Promise<void> };
}
```

— and the hook keeps the last **five** `{ ...entry, kind, at }` records in memory, newest
first (`entries`). The `<ScanHistoryStrip>` that rendered them is **deleted** (Phase 16):
every scan surface now renders its own entries through the `ScanStrip` primitive
(`src/components/ui/scan-strip.tsx`) — the warehouse job page's dock, the floor, and the
Scan page's Last scans (FEATUREDOCS/37 and 14), each handing the strip the write's own
undo closure. A `play(kind)` call with no second argument still beeps and buzzes.

State is **in-memory and per-mount, deliberately not persisted** (D6 of
`docs/designs/qol-sweep-2026-09.md`) — a strip that survived a refresh would read as a log,
and it isn't one (the activity log is the log). It collapses to nothing when empty, and
caps its mobile footprint at two visible rows plus a "Show all" expander (five rows would
push the scan input itself off a phone's fold).

**Undo, when present, is always someone else's guarded trigger — never a second one.** A
`ScanHistoryEntry.undo` on the six-write family is literally `AnnouncedWrite.scanUndo`
(`src/lib/warehouse-undo-toast.ts`) — the exact double-tap-guarded closure the write's own
toast Undo button calls — so the strip and the toast can never fire two independent
reverses for the same write, or disagree about whether one already fired. Of the ~44 scan
verdict call sites, only the small handful that resolve through `checkOutItems` /
`checkOutKit` / `checkInItems` / `checkInKit` carry an `undo`; every validation/lookup/error
verdict (the large majority) omits it — there is nothing to reverse. Only the single
**newest** entry that carries an `undo` ever renders the button, and only inside a 10-second
window matching the toast's own duration (`exposeNewestUndoOnly` in
`src/hooks/use-scan-feedback.ts`) — a strip full of Undo buttons invites undoing the wrong
one.

### Kit/Prep-Kit Flows
- Kit checkout: `checkOutKit()` — atomic transaction updating kit + all member assets + grandchildren
- Kit checkin: `checkInKit()` — same pattern, handles grandchildren and prep-kit assets
- For prep-kit: same `checkOutKit` flow via `ProjectLineItem.assetId` (not `KitSerializedItem`)

## Return Flow (Check In)
1. User selects items to return, specifies condition per item
2. `checkInItems` based on condition:
   - GOOD → asset status `AVAILABLE`, disconnects `assetId` from line item
   - DAMAGED → asset status `IN_MAINTENANCE`, disconnects
   - MISSING → asset status `LOST`, disconnects
   - MISSING on a standalone bulk line → the count comes OFF stock (below)
3. For kit/prep-kit: `checkInKit` atomically reverses deployment

**Partial return of identical units.** A single order line of N identical serialised units (e.g. "SM58 x4") has no line-level `assetId` and no `bulkAssetId` — the assets live on the per-unit `ProjectLineItemUnit` rows. Ticking some-but-not-all units in the return tab sends `{ lineItemId, quantity: K }` with no `assetId`, which lands in `returnLineUnits`' whole-line branch. That branch honours `quantity`: it flips exactly K still-out units (lowest ordinal first) and leaves the rest deployed; omitting `quantity` flips every still-out unit ("return whole line"). Bug history: the branch used to ignore `quantity` and flip all N units, so ticking one of four returned all four (fixed + regression-tested in `line-item-fulfillment.int.test.ts`). The checkout side already honoured the count via `expandPrepUnitAssignments`.

4. Returning a parent asset cascades the return to its permanent accessories via `checkinAccessoryChildren` (`line-item-fulfillment.ts`) — shared, so both `checkInItems` AND the **check-and-store** flow (`completeCheckAndStore`) release the accessories; de-prep also clears them from the deploy-staging board. On a multi-quantity model line, the cascade is **scoped to the returned unit** (`returnedAssetId`): serialised accessories return only with their own host asset, and the shared bulk accessory clears one unit's share per return, fully releasing once every host unit is back. The cascade only fires when the parent return actually flipped a unit (`unitsFlipped > 0`), so re-scanning an already-returned unit can't double-return the shared accessory. See [Child Assets / Accessories](./48-child-assets-accessories.md).

## The floor (UX Phase 4) — `/warehouse`

`/warehouse` is **the floor** (spec §9c, `src/components/warehouse/floor/`):
a head (`The floor n`, the list pages' `t-page-title` and `HeadCount`; date · next out · overdue), the scope strip
(`Today · This week · Mine · All` as the list pages' `ListSegments`, ink underline, never `StageFilter`'s red; then `Returning n out`, n = units still out, not jobs, counting the jobs Returning mode
lists: the pipeline's cards PLUS `warehouseList.bundle`'s `closedOut`, units still out on completed / invoiced / cancelled
jobs the pipeline no longer reads, discovered from CHECKED_OUT lines like `warehouseFloor.returning`; `returningOutWord`,
`at least n out` when that read is capped, no number until both have loaded) with the filter words
`Client ▾ · Flags ▾ · Packer ▾` (6b's `FilterWord`), the ONE scan dock, and
five **derived** columns `To pick · Prepping · Ready · Out · Returning`.
On desktop an empty column keeps room for its head and a smaller share of the
width (`floorColumnTemplate`, `floor-board.tsx`), so the columns holding jobs
have room for a job's name.

- **The column is derived, never stored or dragged (D27).** `warehouseStage()`
  in `convex/lib/warehouseStage.ts` reads the job's unit counts
  (`floorCounts`); `warehouseList.bundle` returns `stage` + `counts`. A
  half-returned job is in Returning (the live page used to read it as Out).
- **State lives in the URL (D11)**, parsed by one Zod schema
  (`src/lib/warehouse-floor.ts`): `mode`, `scope`, `stage` (phone only), `q`,
  `client`, `flags`, `packer`, and Returning's `outcome`, `job`, `show`.
  Defaults are omitted; switching mode pushes history, a filter replaces it.
- **Mine = I am the PM or the packer.** `projects.packerUserId` (owner-approved,
  hand-added to the schema) is server-owned: only
  `projectWrites.setPackerNative` writes it (org + member checked, one activity
  row per changed job, bounded by `assertBulkSizeOk`). It returns the previous
  packers, so `Assign packer…` (card ⋯ and bulk) toasts an Undo that replays
  them through the same mutation.
- **Card** (`floor-card.tsx`): the whole card opens the warehouse job; number,
  client · window, progress line + 4 px bar, dispatch (`Truck Tue 06:30 · Van 2`
  from `convex/lib/outboundTruck.ts`, else `Out <job start>`), packer (initials
  + name, or `no packer`), flags (overdue · awaiting payment · damaged ·
  missing). ⋯ = Open job, Job overview, Assign packer…, Pull sheet, documents,
  Close out, Admin · ignores item state (`adminOverrides`, shared with the job
  header, D6). Close out and the overrides confirm and have no Undo (no reverse
  mutation — a prototype deviation).
- **Dock** (`Look up` / `Receive`): typing filters by number, name and client;
  Enter on a job number rings its card; a tag goes through `scanLookup.resolve`
  once. `Receive` switches to Returning mode.
- **Phone** (D28): stage strip, sticky dock, 64 px rows, portaled BulkBar. The
  6a raised Scan delivers its decoded value to whichever mode is open (each
  mode claims it with `useLiveScanPanel`, `src/components/scanner/`).
- **Live camera panel.** Both modes' camera (the dock's and the raised Scan's)
  keeps scanning and shows the mode's own strip (`Look up` / `Receive` entries)
  under the viewport through `LiveScanList`: the same entries, never a second
  result model.

## Returning mode — `/warehouse?mode=returning`

The returns desk is a **mode of the floor** (D26), replacing the returns
station page; `/warehouse/returns` is a server redirect that keeps its query
string, and the sidebar's Returns link points at the mode.

### Board query — `convex/warehouseFloor.ts`
- `returning(orgId)` is a **live** subscription held only while the mode is
  open. Every read is capped, and `truncated` says so when a cap bites (no
  R-9.8 exception): CHECKED_OUT lines org-wide (`by_organizationId_status`,
  2000) to discover jobs (including COMPLETED/INVOICED ones), RETURNED jobs
  (100), at most 150 jobs (org-checked, no templates), each job's live-version
  lines, models/kits org-checked, and units only for lines that can be
  late-back (300 lines × 500 units).
- Rows are top-level lines that have been out. ACCESSORY children nest under
  their parent and cascade with it; kit members roll up under the kit (a kit
  returns whole). Sub-hire and custom lines are listed, not scannable
  (`no serials`). A custom line is still RETURNABLE by hand
  (`returnableLines`, `src/lib/returning.ts`): it can be ticked, takes the
  row's Return / Return as damaged, and is in the job's `Return everything
  still out`, through the same `checkInItems` the job page's `Receive all`
  uses. Its `Mark missing` reads `Write off` (it is not stock, so a lost one
  is written off: the same MISSING return, same Undo). A sub-hire line gets no
  return verb: that gear goes back to its supplier through the order.
- While the board loads the head prints `Returning` alone and the outcome strip has no counts (`StageFilter`'s
  `count` is optional): never a `0 out` that the data contradicts a moment later.
- **Late (D29)**: late-back is counted on the server; late-still-out needs a
  clock, so the client derives it with the same `isLate`.
- `lineUnits(orgId, lineItemId)` (live while a row is expanded) lists every
  unit with its outcome for the unit chips.
- `convex/warehouseReturns.ts` (the old one-shot board) is no longer used by
  the UI; it stays agent-reachable until its removal is decided (removing it
  lowers the API reachability floor).

### The mode's UI
- **Outcome strip** `Out · Returned · Damaged · Missing · Late` (counts,
  clearable, `?outcome=`), then the dock in `Receive` and the one result strip.
- **Rows grouped by job** (`#n name · due back · n out · nd overdue`, job ⋯ =
  Return everything still out, Open job). A row reads
  `item · n out · m of t back · outcome words · ⋯`; `Show units` expands unit
  chips, each with its own menu (Return / Return as damaged / Mark missing while
  out; Mark good / damaged / missing and Raise repair once back).
- **Bulk**: `Return n · Mark damaged n · Raise repair n · Mark missing n`
  (Missing last, red, confirmed). A selection across jobs is one write per job.
- **Which job?** — a tag out on several jobs is never auto-picked; a bulk tag
  gets a quantity per job.
- **Offline is online-only in v1**: a neutral `offline · not saved, scan again`
  entry (a deviation; `scanIntake` is project-scoped).

### Undo on every return path (one closure per write)
| Path | Write | Undo |
|---|---|---|
| Asset scan / unit chip / row Return | `warehouseWrites.checkInItems` | `unreturnItems` (+ auto-advance revert) |
| Kit | `checkInKit` / `checkInKitsBatch` | `unreturnKitsBatch` |
| Bulk tag | `returnsWrites.returnBulkNative` | `unreturnBulkNative` with the call's `returnedUnitIds` — only exact; absent for a partial bulk return |
| Outcome correction | `correctReturnConditionNative` | the same mutation, restoring the previous condition |
| Raise repair | `maintenanceWrites.createNative` | `deleteNative`, absent without `maintenance:delete` |

The strip's Undo IS the toast's closure (`AnnouncedWrite.scanUndo`), and only
the latest entry keeps it.

## The pull sheet (dialog) — `?doc=pull-sheet`

`/warehouse/[id]/pull-sheet` redirects to `/warehouse/[id]?doc=pull-sheet`,
which opens `PullSheetDialog` (`src/components/warehouse/pull-sheet-dialog.tsx`).
It opens from the job's `Documents ▾ › Pull sheet`, the floor card ⋯, and the
floor's bulk `Print pull sheets n` (sheets stack). `Print` prints the sheets
only; `Save PDF` opens the pull-slip PDF.

**One list (R-3.1).** The sheet and the PDF read the SAME rows:
`projectDocumentData(…, "packing-list")` (generatePdf's own builder call),
grouped by the same `filterAndGroupItems` under `PULL_LIST_TABLE_CONFIG`
(`src/lib/pdfme/pull-list.ts`), which the pull-slip PDF spreads too. Rows are
in packer-walk (shelf) order; overbooked lines print `short`; a sign-off line
closes the sheet. Never give the sheet its own builder again.

### Scan resolution — `convex/returnsLookup.ts`
`resolve({orgId, value})` (SAFE_TAG pattern, same shape as `convex/scanLookup.ts`)
resolves a scanned tag: asset/bulk/kit tag lookup → the org-wide
`projectLineItemUnits.by_organizationId_assetId_status` /
`by_organizationId_bulkAssetId_status` indexes → CHECKED_OUT unit(s) → line →
project. This is the project-less twin of `src/server/warehouse.ts`'s
`lookupAssetForScan` (which is hard-wired to one `projectId` — the returns
station has no project to wire it to). Guards, matching `lookupAssetForScan`'s:

| Scan result | Response `kind` | UI behaviour |
|---|---|---|
| Kit member asset | `guard_kit_member` | "Part of a kit — scan the kit instead" |
| Permanent accessory child | `guard_accessory_child` | "Returns with its parent" |
| Retired asset/bulk/kit | `exception` (`retired`) | Logged to the session exceptions list, never blocks |
| No active deployment anywhere | `exception` (`no_active_deployment`) | Same — logged, not blocking |
| Unknown tag | `not_found` | Same — logged, not blocking |
| Asset checked out on exactly 1 project | `asset` | Returns immediately, condition GOOD |
| Asset checked out on >1 project | `asset_multi` | Disambiguation dialog — **never auto-picks** |
| Bulk tag out on exactly 1 project | `bulk` | Returns the full outstanding quantity immediately |
| Bulk tag out on >1 project | `bulk_multi` | Per-project quantity prompt |
| Kit tag, exactly 1 CHECKED_OUT parent line | `kit` | Whole-kit return via `checkInKit` |

**Exceptions never block the dock.** Every non-return outcome above becomes a
strip entry (decided once by `planReceive`, `src/lib/floor-receive.ts`) and the
operator keeps scanning. `projectLabel`, model names and kit reads are
org-checked (they were by_cuid reads without one before Phase 4).

### Mutations — `convex/returnsWrites.ts`
- **`returnScanNative`** — single scan-and-return for a known `lineItemId`
  (+ optional `assetId`). Derives `projectId` from the line **server-side**
  (`loadLineInOrg`, org-checked by_cuid) — there is no `projectId` argument
  anywhere in this mutation for a client to spoof. Delegates the actual state
  transition to `warehouseOps.checkinItemsCore` (the same core
  `warehouseWrites.checkInItems` uses), so behaviour (condition routing, scan
  log, accessory cascade, rollup) is identical to the per-project Return Tab.
- **`returnBulkNative`** — bulk-tag scan resolved to one project. See
  [Bulk Check-In Totals](./52-bulk-checkin.md) for the distribution engine.
  Additively returns `allocations`, `autoStatus`/`autoStatusAuditId`,
  `returnedUnitIds` (the exact units it flipped, parent AND accessory cascade,
  from a before/after snapshot) and `exactUndo` (false for a partial return).
- **`unreturnBulkNative`** — the exact Undo of one bulk return: moves ONLY those
  `unitIds` back to Deployed (`warehouseOps.unreturnUnitsCore`), refusing with
  "changed since" if any is no longer RETURNED, and reverts the auto-advance.
  Needs `warehouse:check_out` like every reverse of a return. Never widen it to
  "everything returned on the line": that would also undo another scan's or
  another packer's returns.
- **`returnBatchNative`** — multi-select batch return, cap 100 (server-enforced,
  not just a client UI limit), per-item try/catch with labelled
  `{lineItemId, success, error?}` results — one bad item never fails the rest
  of the batch, matching the "exceptions never block the dock" principle at
  the write layer too. One batch-summary audit row when ≥1 item succeeds.
- **`correctReturnConditionNative`** — the post-hoc "mark damaged / missing"
  action on an already-returned session row. Condition defaults to GOOD at
  scan time and is **never prompted mid-scan** (spec decision — speed over
  per-item friction). By the time an operator marks a row damaged, the unit is
  already RETURNED (not CHECKED_OUT), so re-running `checkinItemsCore` would be
  a silent no-op (`returnLineUnits` only flips units that are still
  CHECKED_OUT) — this mutation instead patches the already-returned
  unit/line's `returnCondition`/`returnNotes` directly and re-derives the
  asset's status from the corrected condition.
- **Auto-advance side effect.** When a project's LAST outstanding CHECKED_OUT
  line just returned, the project auto-advances to `RETURNED` (existing
  status-mutation semantics — feeds batch close-out same as today). Patches
  the project directly inside the same `warehouse:check_in`-authorized
  transaction rather than calling `projectWrites.updateStatusNative` (which
  separately gates on `project:update` — the dedicated `warehouse` role has
  `check_in` but only `project:read`, so routing through that mutation would
  make the auto-advance silently fail for exactly the role this station is
  built for). No new webhook event for v1.

### Raise repair
Damaged gear gets a **"Raise repair"** action — the strip's `Outcome ▾`, a
returned unit chip, a row ⋯ and the bulk bar (one record per line, linking its
damaged units) — gated on `maintenance:create` (the dedicated `warehouse` role
does NOT have it, only `maintenance:read`, so it is absent for that role); its
Undo deletes the record and is absent without `maintenance:delete`. It calls the
existing `maintenanceWrites.createNative` mutation (extended with an optional
`projectId` arg for this — org-checked via `assertProjectInOrg`) with
`{type: REPAIR, status: SCHEDULED, projectId, title: "Damaged on return —
{model} {tag}", description: returnNotes}` + an asset link. Explicit operator
action, never automatic.

### "Still out" is ONE rule: `lineOutQuantity`
A line's stored `checkedOutQuantity` is the NET count still out (`computeRollupCounters`: a CHECKED_OUT unit's
`quantity − returnedQuantity`), never the gross count deployed. So how many of a line are still out is
`lineOutQuantity(line)` (`convex/lib/lineItemUnits.ts`: 0 unless the line is CHECKED_OUT), never
`checkedOutQuantity − returnedQuantity`: that subtracted the returned count twice, so 7 of 8 mic pouches back read
`1 − 7` and the last one vanished from the job page's Out stage and the floor's Returning list while it was still out.
A unit-less line (sub-hire, custom) keeps the same shape: a partial bulk check-in takes its `checkedOutQuantity` down
by what came back, and a whole-line return adds what was still out to `returnedQuantity`
(`wholeLineReturnedQuantity`). The job page (`isInCheckedOutStage`, `groupCheckinItems`, `stageQuantity`), the
floor's returns board, bulk check-in and `warehouseStage` / `projectAutoStatus` all read it this way.

### Missing and damaged bulk come off stock (owner ruling 2026-12-13)
A MISSING or DAMAGED return of a standalone (non-kit-child) bulk line, from the job page or Returning mode,
takes the count OFF `bulkAssets.totalQuantity` (availability reads the total) and never releases it to
`availableQuantity`: a missing unit never came back, a damaged one is not fit to go out. `bulkAssets.missingQuantity`
/ `damagedQuantity` and the job's bulk unit fields of the same names record it (absent = 0, no backfill). ONE
writer, `convex/lib/bulkOffStock.ts` (`takeBulkOffStock` / `restoreBulkOffStock`, bucket `missing | damaged`,
`offStockBucketFor` maps the return condition): the bulk branch of `returnLineUnits` calls it, and every reverse
that wipes a bulk unit's return record (`flipLineUnits` → `applyBulkFlipAvailability`: Move to Out, Move to
Prepped, the floor's exact bulk Undo) puts exactly those counts back: on the job for an un-return (only what came
back GOOD is re-consumed from the shelf), on the shelf for an un-deploy. Found or fixed later is `Mark found…` /
`Mark repaired…` on the model page's bulk row (FEATUREDOCS/08). Kit members and accessories keep the old
behaviour (their bulk goes back to the shelf whatever the condition).

### Correcting a bulk return's condition moves the stock
`returnsWrites.correctReturnConditionNative` (the floor's "correct the outcome") on a returned standalone bulk unit
moves its WHOLE returned count to the new condition through the same writer (`rebucketReturnedBulkUnit` in
`convex/lib/bulkOffStock.ts`): GOOD → DAMAGED / MISSING takes it off the shelf and the total, back to GOOD restores
it, DAMAGED ↔ MISSING moves it between the buckets. Moving the whole count is what keeps the floor's Undo (the same
mutation back to the previous condition) exact. A unit received as a mixed count (9 good + 1 missing,
`uniformReturnCondition` = null) has no single outcome and is refused (`RETURN_SPLIT_BY_COUNT`, changing nothing):
Move to Out and Receive again with the right counts. Kit members keep the old behaviour (condition only).

### Nav
Sidebar: the "Returns" sub-item under Warehouse opens `/warehouse?mode=returning`
(`src/lib/nav.ts`). On the floor: the strip's `Returning n out` word, page ⋯
`Returning mode`, and the dock's `Receive` word. `/warehouse/returns` is in
`NOT_IN_NAV` as a redirect.

### Audio feedback
`src/lib/scan-feedback.ts` — a minimal local Web Audio API beep helper
(success/error/exception tones), built inline per the issue's own instruction
because the sibling quick-wins tracking issue (#937, "QW-1 shared beep") hadn't
landed a shared `useScanFeedback` helper yet when this was built. Follows the
one existing precedent in the codebase (`playBeep()` in the since-deleted
quick-test wizard page), extended from binary
success/fail to the three outcomes the returns station has. **Consolidation
TODO:** once #937 lands, replace this file's usage with the shared helper and
delete it — don't let two beep helpers coexist long-term.

## Kit Verification
Before deploying or returning a kit (or prep-kit) with unverified items:
- Confirmation dialog shows "X/Y items verified — deploy/return anyway?"
- Verification circles are **clickable** for manual toggle on all children and grandchildren
- `verifiedKitItems` Set tracks confirmed line item IDs
- Checked on all 4 code paths: checkbox deploy, checkbox return, scan deploy, scan return
- `collectAllVerifiableIds(children, mode)` filters by mode: deploy counts non-CHECKED_OUT items, return counts CHECKED_OUT items — so the X/Y badge reflects only relevant items

## Kit Groups in Deploy/Return Tabs
Kits and prep-kits appear as expandable groups in the Deploy and Return tabs. Uses `kit-group` GroupEntry variant. Parent line item has `kitId` set, children have `isKitChild: true`. Checkbox selection routes to `kitCheckOutMutation`/`kitCheckInMutation`.

**Accessory parents get the same treatment (shipped, issue #794 follow-up).**
`isAccessoryParent`/`accessoryChildrenOf` (`warehouse-types.ts`) detect a
top-level, no-`kitId` line with an `ACCESSORY` child, and `groupItems`/
`groupCheckinItems` emit a fifth `GroupEntry` kind, `"accessory-group"` —
checked in the same slot as `kit-group` (before `isBulkItem`), across all four
tabs (Pick/Prep, Deploy, Return, De-prep — De-prep reuses `DeployTab` with
`mode="deprep"`, same grouping). Rendering reuses `KitChildRows`/
`MobileKitChildCards` unchanged (an "Accessories" badge instead of "Kit", the
parent's own asset tag instead of a kit tag) — same expand/collapse, same
`collectAllVerifiableIds`-driven "X/Y verified" badge, same clickable verify
circles.

**Stage membership: own state OR child state, NOT children-only.** A kit
parent line is a synthetic rollup with no prep/deploy state of its own — the
five equipment-stage filters (`isInPickPrepStage`/`isInPreppedStage`/
`isInReturnedStage`/`isInDeprepedStage`/`isInCheckedOutStage` in
`warehouse-types.ts`) gate a kit parent purely on its children, unchanged. An
accessory parent is different: it's a real, independently-fulfilled asset that
also happens to carry accessory children, so its membership is "the asset's
own status/prepStatus OR any accessory child's" — treating it exactly like a
kit (children-only) was a shipped **production bug** (fixed same follow-up):
the parent vanished from Pick/Prep or Deploy whenever its own state and its
accessory's state diverged, which is the common case once prep/deploy start
moving independently. The accessory-parent branches also do NOT early-return
on the parent's own `CHECKED_OUT`/`RETURNED` status the way every other branch
does — see the next paragraph for why.

**"Deploy Verified Only" / "Deploy All" — shipped (issue #794's remaining
acceptance criterion).** A `kitConfirm`-style dialog now exists for the
accessory parent's own `handleCheckOutSelected` path (not the kit-prep-only
`kitConfirm` dialog, which is about PREP despite its `action: "deploy"` label
— see the "Kit Verification" section above): if an accessory parent's PACKED
accessories are only partially click-to-verified, deploying it opens a choice
— "Deploy Verified Only (N)" calls `checkOutItems` with `includeAccessoryIds`
narrowed to just the verified accessories' own asset/bulkAsset identities (NOT
their line-item ids — `verifiedKitItems` tracks line-item ids, the mutation's
allow-list wants asset identity, translated in
`findPartiallyVerifiedAccessoryParent`), or "Deploy All (N)" cascades
everything as before. Picking "Verified Only" deploys the parent asset while
the un-verified accessory stays PACKED-but-not-`CHECKED_OUT` — exactly the
"leave it behind, pick it up separately later" behaviour the issue asked for.
That's also why the stage filters don't early-return on the parent's own
terminal status: once the parent is `CHECKED_OUT` but a sibling accessory
isn't, the line must keep showing in the Deploy tab so the operator can
re-select the (already-deployed) parent and deploy again — `checkOutItems` is
idempotent for an already-deployed asset (no-ops the asset move, cascades
whatever accessories are still outstanding).
See [FEATUREDOCS/48](./48-child-assets-accessories.md) for the checkout gate
that pairs with this (blocks Deploy when a parent's DEFAULT accessories aren't
packed, asks for a reason on missing OPTIONALs) and for the Online Pick List /
Pull Sheet rendering that shipped in the first pass.

### Nested Kit Rendering (`KitChildRows`)
Children of a kit/prep-kit that are themselves kits render with:
- Chevron expand/collapse toggle
- Container icon + Kit badge
- Their own indented children (grandchildren) at deeper indent level
- Clickable verification circles on all levels

### Asset Tag Display
- Regular kits: show their asset tag
- Prep-kits with case asset: show the case asset tag
- Auto-generated `PREP-*` tags: hidden (display `—`)

## Prep Containers
Superseded: cases are first-class `projectContainers` (membership on the unit) with case chips and case
section heads on the job page. See [83 — Packing containers](./83-packing-containers.md) (which absorbed the
retired doc 32).

## Partial Deploy/Return
Kits and prep-kits support partial deployment:
- When not all children are verified, confirmation dialog offers "Deploy Verified Only" or "Deploy All"
- "Deploy Verified" uses `checkOutItems` (individual line items) instead of `checkOutKit` (atomic)
- Partially deployed kits appear in BOTH deploy and return tabs with filtered children per tab
- `KitChildRows` accepts `mode` prop (`"deploy"` or `"return"`) to filter grandchildren per tab
- Parent line item is included in partial deploy only if not already `CHECKED_OUT`
- Nested kit parent line items are automatically included when any of their grandchildren are being deployed verified
- All 4 filter layers (checkOutItemsList, checkedOutItems, groupItems, groupCheckinItems) are grandchild-aware
- `checkOutItems` skips already-deployed line items (status `CHECKED_OUT`) during partial re-deploy instead of throwing

## Availability Checks
When adding assets/kits to projects:
- **Serialized assets**: Only `RETIRED` and `LOST` statuses are blocked. `CHECKED_OUT` assets can still be added.
- **Kits**: Only `IN_MAINTENANCE` and `INCOMPLETE` statuses are blocked. `CHECKED_OUT` kits can still be added.
- This allows planning future projects while equipment is deployed on current ones.

## Conflict Detection
`lookupAssetForScan` checks both line item status AND physical asset status. If asset is `CHECKED_OUT` on another project, returns error with project name/number.

## Checkout Safety Invariants
Two invariants `checkOutItems` enforces (see `warehouse-tenant-tt-safety.int.test.ts`):

- **Org-scoped asset writes.** The asset id used for a serialised checkout can come from the untrusted scan payload (`item.assetId`), so it is re-scoped to the caller's org with `findFirst({ id, organizationId })` before any write; a miss throws "Asset not found in this organization". The status/location mutation is an org-scoped `updateMany` (defense-in-depth), as is the accessory-cascade asset write in `checkoutAccessoryChildren`. Without this a caller could flip another tenant's asset status/location by scanning its id onto their own line.
- **Accessories are T&T-gated.** The top-level T&T preflight (`assertTestTagAllowsCheckout`) only sees the scanned parent lines + their units. Accessory children are **separate line items** with their own ids/units (materialised at prep time on different line ids, or at scan time *after* the preflight runs), so they never reach the top-level gate. `checkoutAccessoryChildren` therefore runs its own `assertTestTagAllowsCheckout` over the accessory children's asset/bulk ids before flipping them — a failed/overdue accessory throws `TestTagBlockError` and rolls back the whole batch. The gate is scoped to children that are **not already `CHECKED_OUT`** (mirroring the cascade's skip-already-out guards) so an already-shipped sibling accessory whose T&T lapsed doesn't block a later partial deploy of the same multi-quantity parent line. (A not-yet-deployed sibling accessory is still gated, since the line-scoped cascade would flip it — true per-unit scoping is the deferred "snapshot per-unit accessory contributions" follow-up.) See [Child Assets / Accessories](./48-child-assets-accessories.md).

## Cross-Navigation
- **Warehouse → Project**: "View Project" button in warehouse header links to `/projects/[id]`
- **Project → Warehouse**: "Warehouse" button in project header links to `/warehouse/[id]`

## Custom Items in Warehouse

Custom line items (`isCustomItem: true`) appear in all three warehouse tabs with a muted "Custom" badge. They have no asset tag and cannot be scanned — operators check them out/in via the existing button/checkbox mechanism.

**Pick/Prep:** Custom items appear in the pick/prep list. They can be manually marked as Packed (same checkbox as bulk items). No scanning required.

**Deploy:** Custom items appear in the deploy list. Since `isBulk` check (`!lineItem.assetId && lineItem.quantity > 1`) routes them to the bulk checkout path, all units deploy at once via button press.

**Free-text / custom lines cannot carry asset tags (intended).** A line with no catalog model (`modelId: null`, including `isCustomItem` lines) deploys generically: `lookupAssetForScan` binds a scanned asset to a line by matching `modelId`, so a model-less line can never have a physical asset assigned, and `checkOutItems` falls through to the "deploy whole line" branch (flips status, no unit, no asset). Consequence: such a line shows **no per-unit asset tags on the delivery docket** — only its name + quantity — even with `showPerUnitCheckboxes` on. This is by design: free-text lines are for ad-hoc/consumable items (cables, gaffer). Serialised gear that needs asset-tag tracking must be entered as a **catalog model**, not typed by name. (Product decision 2026-05-30: keep free-text non-tracked rather than override the scan match or add a line→model link flow.)

**Return:** Custom items appear in the return list. They are returned via the return button; no asset tag scan possible.

**Checkout server path:** `checkOutItems()` handles custom items without changes — null `assetId` + qty=1 takes the serialized path (skips asset status checks), qty>1 takes the bulk path (deploys full quantity).

**Scan conflict:** Custom items have no barcode. If an operator scans a barcode that doesn't match any asset, the existing "not found" error is returned — no conflict with custom items.

## Prep as Custom Item (off-inventory units)

A job books 3× a serialised model but only 2 are free. At the bench you can turn the leftover unit into a **custom unit**: it stays on the line (still "3× 4099" on the quote, invoice and PDFs, same price, same group/category), but no serial backs it and it **holds no stock**, so the overbook clears. Meant as a temporary stop-gap (sourced elsewhere / hand-built), reversible in one click.

- **Where.** Warehouse Pick/Prep tab: a **"Short on stock?"** panel (`custom-unit-panel.tsx`) above the table lists overbooked lines with a free unit — **Prep as custom item** (counts as the first prep for the `PREP_STARTED` status auto-advance) — and, for a line with a custom unit not yet deployed, **Convert back**. The Equipment tab's line kebab offers **Convert 1 to custom item** (no status auto-advance — planning never moves the job) and **Convert 1 back to inventory** via `custom-unit-context.tsx`. One offer rule for both: `src/lib/off-inventory.ts` (`canConvertToCustomUnit` / `canConvertBackToInventory`); the server is the authority.
- **Data.** One field, `projectLineItems.offInventoryQuantity` (absent = 0) — the single source of truth for stock demand (FEATUREDOCS/11 invariant 6) and the "N custom" badge. No per-unit flag: the fulfilment side is just a **generic unit** (a `projectLineItemUnits` row with no asset/bulk, qty 1 — the shape `prepUnit` already creates for untagged multi-quantity lines).
- **Mutations.** `warehouseOps.convertUnitToOffInventoryCore` / `convertUnitBackToInventoryCore` (counter ± 1 and the generic unit, in one transaction, then `syncLineItemRollup`), wrapped browser-direct by `warehouseWrites.convertUnitToOffInventory` (`startPrep`: true at the bench = counts as the first prep, false when planning) / `convertUnitBackToInventory` (`warehouse:check_out`, org-checked, audit row; `agentOps` danger `medium`). **A custom unit is born prepped** (nothing physical to pick), so there is no half-prepped custom state. Preconditions: plain `EQUIPMENT` model line (not a kit/kit child/accessory/container/custom item/sub-hire/sale/cancelled, not pinned to a specific asset via `line.assetId`), serialised (not bulk), on the project's LIVE version, project not COMPLETED/INVOICED/CANCELLED, and a free unit (`quantity − Σ non-cancelled unit qty ≥ 1`). Convert-back removes the highest-ordinal custom unit that isn't deployed/returned.
- **Accessories stay with a custom unit.** A custom unit ships with the MODEL's bulk accessories (`modelBulkAccessories`: DEFAULTs minus the line's `accessoryPlan.excluded`, plus OPTIONALs it opted into — `customUnitAccessoryShare`); permanent per-asset accessories can't apply (no asset). Its share is a set of packed per-parent rows on the existing accessory child lines, scoped by a synthetic key `parentUnitAssetId = custom:<unitId>` where a serial uses its asset id (`ensureCustomUnitAccessories` / `removeCustomUnitAccessories`), so every scoped cascade works unchanged: deploying the custom unit deploys exactly its clips (`checkOutGenericUnits` returns the flipped ids → `finalizeCheckoutItem`'s `accessoryScopes`), returning it brings them back (`returnLineUnits` reports `genericUnitIds` → `checkinAccessoryChildren`), and convert back / de-prep removes them. `expandAccessoriesForAsset` adds `offInventoryQuantity × per-parent` to the accessory demand — before this, preparing a serial after a conversion silently shrank the accessory line and dropped the custom unit's share. Plain untagged lines (no custom units) keep their unscoped cascades. Limitation: editing the line's accessory plan after converting doesn't add the new accessories to the custom unit — convert back and re-convert to refresh.
- **Scanning.** A generic unit counts toward `assignedQuantity`, so `lookupAssetForScan`'s spare-capacity test (`assignedQuantity < quantity`) no longer offers a filled slot — no scan change needed.
- **Keeping the counter and the unit rows in step.** De-prepping a line (`deprepItemInner`) that removes a generic unit decrements `offInventoryQuantity` with it — "Remove from prep" on a custom unit puts the slot back on inventory. The counter is *reality*, not plan: `copyPlanGraph` does not clone it, and make-live (`carryRealityByLineage`) sets the target line's counter from the outgoing line as it moves the generic units. `patchNative` refuses edits that would desync it: changing a line's model/type, clearing the model, pinning an asset, or lowering the quantity below (custom + serial units).
- **Prep / deploy / return.** A whole-line deploy (`expandPrepUnitAssignments`) now includes prepped generic units on a line that also has serialised units — before this it expanded only asset/bulk units and would have stranded the custom one. Return uses the existing whole-line path (generic units already flip). A returned custom unit is history and can't be converted back.

## Force Return
When assets or kits are stuck in `CHECKED_OUT` status (e.g., project deleted while items deployed, data inconsistency), "Force Return" buttons allow resetting them to `AVAILABLE`:

### Server Actions (`src/server/warehouse.ts`)
- **`forceReturnAsset(assetId)`** — Finds all CHECKED_OUT line items for the asset across all projects, sets them to RETURNED, resets asset status to AVAILABLE, restores default location (or null). Also dissolves any prep-kits using this asset as a case.
- **`forceReturnKit(kitId)`** — For regular kits: resets kit + all children (including nested kits and grandchildren) to AVAILABLE, sets all related line items to RETURNED, always resets location (even to null). For prep-kits: dissolves entirely (un-parents children, deletes Kit record, returns `{ deleted: true }`).
- **`bulkForceReturnAssets(assetIds)`** — Batch force return for multiple assets in one transaction.

### UI Locations
- **Asset detail page** (`/assets/registry/[id]`): Force Return button in header, visible when `status === "CHECKED_OUT"`
- **Kit detail page** (`/kits/[id]`): Force Return button in header, visible when `status === "CHECKED_OUT"`. Redirects to `/kits` if prep-kit was dissolved.
- **Model detail page** (`/assets/models/[id]`): Per-row Force Return icon button in serialized assets table for each `CHECKED_OUT` asset
- **Asset list page**: Bulk Force Return button in selection bar
- **Kit list page**: Bulk Force Return button in selection bar
- All use `confirm()` pattern, amber text color, `RotateCcw` icon
- Permission: `warehouse.check_in`

## Documents
The warehouse page has a "Documents" dropdown with access to all project PDFs (Pull Slip, Delivery Docket, Return Sheet, Quote, Invoice) — same documents available on the project detail page.

### Deployment-Aware Filtering
- **Delivery Docket**: Only shows deployed items. Kit/prep-kit children are filtered to CHECKED_OUT only. Nested kit grandchildren are also filtered to CHECKED_OUT.
- **Return Sheet**: Only shows deployed/returned items. Kit children filtered to CHECKED_OUT or RETURNED. Nested grandchildren similarly filtered.
- **Pull Slip**: Shows all non-cancelled items. Already-deployed items display with a filled checkbox (tick) instead of an empty one. Bulk per-unit rows tick the first N units matching `checkedOutQuantity`. Kit children and nested grandchildren also show ticked/unticked based on their deployment status.
- **Quote / Invoice**: Show all items regardless of deployment status (for pricing).

### Total Item Counts
- **Pull Slip** and **Delivery Docket** display a "Total Items" count in the header info section.
- Kit/prep-kit parents are NOT counted as 1 — instead, all individual children and nested kit grandchildren are counted.
- Delivery docket counts only deployed children (`CHECKED_OUT`). Pull slip counts all children.

## Online Pick List — REMOVED (Phase 3)
The online pick list dialog and its `localStorage` ticks are deleted (see "The job page" above); the notes below describe the printable pull sheet rows, which still render accessories as before.

Dialog with full item list showing deployment status per line item. Mobile full-screen with safe area padding. Kit and prep-kit groups show as expandable sections with children. Permanent accessories render indented under their parent asset line, badged "Accessory", and count toward pick progress (`pick-list-progress.ts`) — the same rows appear on the printable pull sheet (`pull-sheet/page.tsx`). (Issue #794 current-state audit found `pickListProgress` counted these rows but neither `online-pick-list.tsx` nor `pull-sheet/page.tsx` actually rendered them, making the progress bar un-completable on any project with accessories — both now render `getAccessoryChildren(item)` as independent, indented, individually-checkable rows.) On mobile the pull sheet uses **`StickyTable`** (frozen checkbox + Item columns, the rest scroll sideways with smart wrapping so nothing overlaps; empty cells render blank, no "—" noise). All sticky/scroll enhancements reset under `@media print`, so the physical printed sheet is unchanged. See `FEATUREDOCS/25-datatable.md` → Mobile data-table primitives. See [Child Assets / Accessories](./48-child-assets-accessories.md).

## Warehouse Dashboard Display (TV Screen)

### Overview
A public, token-authenticated dashboard page designed for wall-mounted TVs/monitors in the warehouse. Shows today's dispatch, returns, prep status, and upcoming schedule. Dark background, large text readable from 3+ metres, auto-refreshes every 60 seconds, no interactive elements.

### Data Model
`WarehouseDashboardToken` — stores access tokens scoped to an organization and optional location. Fields: `name`, `token` (raw hex token for URL display), `tokenHash` (SHA-256, unique, for lookup), `locationId` (optional location scope), `layout` ("standard", "compact", "dispatch-only"), `isActive`, `createdById`, `lastAccessedAt`.

### Access
- URL pattern: `/warehouse/display/{token}` (64-char hex token)
- Token is generated in Settings > Displays
- URL is viewable any time via the edit dialog (raw token stored in DB)
- No login required — added to middleware public routes
- API endpoint: `GET /api/warehouse/display/{token}` returns JSON data

### Settings UI
`/settings/displays` — create, list, edit, and revoke display tokens. Each token has a name, optional warehouse location scope, and layout selection.
- **Create**: Shows URL on creation with copy button
- **Edit** (pencil icon): Change name, location, and layout. Shows current display URL with copy button. Regenerate URL button (invalidates old URL, generates new one).
- **Revoke** (trash icon): Deletes the token permanently

### Display Layouts
| Layout | Description |
|--------|-------------|
| **standard** | Full dashboard: dispatch, returns, prep status, 7-day upcoming, alerts |
| **compact** | Dispatch + returns only, larger text |
| **dispatch-only** | Today's dispatch with large prep status cards |

### Dashboard Sections
- **Today's Dispatch**: Projects with delivery services or loadIn/rentalStart today. Shows delivery time, destination, vehicle, pack progress (green/amber/red).
- **Returns Due Today**: Projects with pickup services or loadOut/rentalEnd today. Shows due time and expected item count.
- **Prep Status**: Compact cards for projects being prepped (CONFIRMED/PREPPING). Shows packed/total items with progress bar.
- **Upcoming (7 days)**: Day grid showing dispatch and return counts per day.
- **Alerts**: Unprepped dispatches, partially packed dispatches, overdue returns.

### Server Actions (`src/server/warehouse-display.ts`)
- `getDisplayTokens()` — list tokens for the org (includes raw token for URL display)
- `createDisplayToken({ name, locationId?, layout? })` — generates token, stores raw + hash, returns raw token + record
- `updateDisplayToken(id, { name?, locationId?, layout? })` — update display settings
- `regenerateDisplayToken(id)` — generates new token (invalidates old URL), returns new raw token
- `revokeDisplayToken(id)` — deletes the token
- `getWarehouseDisplayData(orgId, locationId?)` — assembles all dashboard data
- `validateDisplayToken(rawToken)` — hash-validates, updates lastAccessedAt

### Integration Points
- Services: Delivery/pickup services drive dispatch/return sections, falls back to project dates
- Location scoping: Tokens with `locationId` filter to projects at that location
- Activity log: Token creation/revocation logged
- Middleware: `/warehouse/display/` and `/api/warehouse/display/` are public routes

## Scanning a kit unit onto a loose line (kit borrow)

A serialised kit member scanned on **To pick** whose kit is not on the job is decided by ONE pure function,
`kitMemberScan` (`src/lib/kit-member-scan.ts`), called by `lookupAssetForScan` and `lookupDeprepScan`: kit on this job
verifies (unless the unit is borrowed onto another job: `{tag} is on job #n`); a unit already on a loose line of this
job is a normal unit at every stage (Prepped, Out, Returned); at pick a loose, non-child line of the same model with
room (`quantity` above `assignedQuantity`) offers a **borrow**; anything else keeps `This asset is in a kit (K) not on
this job.` The borrow shows `Take from kit K?` (`Take it` / `Cancel`, `KitBorrowDialog`) and only then sends
`borrowFromKit: true` through `prepItemsBatch`; `Remember for the next n` uses the existing scan memory
(`rememberBorrow`). The decision is UX; the server guards stay the authority and their refusal text is shown as-is.
A borrowed unit's Undo de-preps exactly that unit (`assetId`). A model with prep checks takes the borrow through the check form: `borrowFromKit` rides `CheckQueueItem` into `completeCheckAndPack` / the batch prep. The borrow is offered only after the normal status and Test & Tag gates, and a unit already borrowed onto another job refuses up front.

The server side of a borrow (guard, refusal codes, deploy refusal, return location) is in FEATUREDOCS/09 "Borrowing a unit from a kit"; only `prepItems` and `completeCheckAndPack` can start one, and a borrowed unit scans as a normal unit at every later stage, de-prep included.

## Internal gear on the job page (`+ Add internal`)

To pick has a `+ Add internal` verb beside `Prep` (shown to `warehouse:check_out` or `project:manage_line_items`, the write's own OR gate). It opens `AddInternalDialog` (a bottom sheet on a phone): a model or kit from the Equipment tab's own catalogue reads (`search.models` / `search.kits`), or a free-text custom item, a quantity (a kit is 1) and, when the job has any, a select of its **Internal categories only** (`warehouseDetail.bundle.internalCategories`; the default is the server's first Internal category). The one write is `warehouseInternalWrites.addInternalNative` through `use-add-internal.ts`; its toast is `announceWarehouseWrite` and its Undo is the exact `undoAddInternalNative` (ids only). A serial or bin cannot be chosen here yet (the search returns models and kits only). A refusal shows the server's message (`INTERNAL_SECTION_MIXED`, `ASSET_DOUBLE_BOOKED`, `INSUFFICIENT_STOCK`...).

An Internal row is DERIVED, never stored on the warehouse side: the bundle's `internalLineIds` is `buildInternalIndex` over the live version's lines, groups and categories (own flag, group, category, kit parent); the page stamps `LineItem.internal` from it and prints a muted `Internal` word in the tag column (the phone's sub-line and row sheet too). The row ⋯ of an Internal top-level row offers `Remove from job…` (red, confirmed, **no Undo**: `removeInternalNative`, refused once anything is picked, prepped or out). A scan of gear the job has no line left for offers `Add as internal item` (see "Smart scanner"). A case brought on to pack into (picked, scanned or typed) is Internal from the start too (FEATUREDOCS/83).
