# The scanner run: a whole warehouse run without closing the camera

Status: **PLAN, for owner review** (2026-12-14). No code yet.
Owner ask: "Once we open the scanner the goal is to never need to close it until it's done. No jumping out to change the
container etc. I want to be able to set it to wait on checks, then scan some stuff, then do their checks, then go back
to scanning, without leaving the scanner. The scanner is the beating heart of the mobile warehouse op."

## 1. Where the scanner forces you out today

The smart scanner (FEATUREDOCS/12 "Smart scanner") is a read model: it shows what a scan did, but every decision still
lives on the page. Each item below means closing the camera, or answering a dialog that opens over it while it keeps
decoding underneath.

| # | What | Where it lives today | Effect |
|---|------|----------------------|--------|
| 1 | **Choose / clear / create the active case** | `CaseChips` in the page toolbar (To pick and Prepped only), `New` chip, case head ⋯ `Make active` | Must close the camera. A case-tag scan sets the case on To pick only; on Prepped, Out and Returned it does nothing to the case. The choice is page state (lost on reload) and a scanned tag can activate a SEALED case (the seal check is in the chip UI only). |
| 2 | **Check timing** (`ask` / As I scan / Bulk after) | `ChecksControl` in the toolbar; first check-needing scan opens `ScanCheckModeDialog` | A dialog over the camera, or close it to change it. Session state only, To pick only. |
| 3 | **Doing a check** | `ItemCheckForm` in a right-hand Sheet; batch = a chain of sheets; `Run checks · n` is a page button | The form covers the camera; closing it drops the whole queue. |
| 4 | **Check only** | Page header ⋯ toggle | Close the camera to switch. |
| 5 | **Accessories on a pick scan** | `ScanAccessoryDialog` (without / with N / only accessories, "remember for next n") | Dialog over the camera on every parent with options. |
| 6 | **Deploy gate** (Pack now / Leave + reason; Verified only / All) | `DeployGateDialog`, `AccessoryVerifyDialog` | Dialog; the scan sits in "review" until answered. |
| 7 | **Kit confirm** (Verified / All) | `KitConfirmDialog` | Dialog. |
| 8 | **Not on this job** → `Add & prep` | `AddToJobDialog` (then maybe a check form) | Dialog. |
| 9 | **Borrow from a kit** | `KitBorrowDialog` | Dialog. |
| 10 | **Bulk bin count** on Returned | `BinCountDialog` | Dialog. |
| 11 | **Return condition** for received scans | `ReturnCheckDialog` (`scanDefault`) from a link under the Out list | Close the camera to change it. |
| 12 | **Saved-scan review / retry** | Strip entry → the dialogs above | Off-camera. |
| 13 | **Stage verbs** (Deploy all, Receive all, De-prep all, Seal) | Page buttons | Close the camera. |

Two structural problems sit under the list:
- **Prompts are single slots.** The camera keeps decoding under an open dialog, and a new prompt REPLACES the open one
  (kit confirm alone has a backlog). Fast scanning can silently lose a question.
- **Nothing about the run is remembered.** Case, check timing, accessory choice and return condition are all page
  state with no notion of "this run's settings".

## 2. The shape: the panel becomes the run

The camera stays the ONE `CameraScannerDialog`, and every decode still goes to the page's ONE scan path
(`useWarehouseScan`). What changes is that the panel stops being read-only. It gets four zones, top to bottom
(a phone stacks them under the viewport; a tablet keeps them in the right-hand column):

```
┌ viewport ─────────────────────────────┐
│            (reticle, torch)           │
└───────────────────────────────────────┘
 Picking · #2360 Smith wedding ▾            ← stage chip (exists)
 [Case: LX-04 ▾] [Checks: At the end ▾] [Acc: Ask ▾] ← run bar (new)
 ┌ live card ──────────────────────────┐   ← what the last scan did (exists)
 │ AURA-01 · Packed into LX-04  [Undo] │
 └─────────────────────────────────────┘
 ┌ needs you (1 of 3) ─────────────────┐   ← prompt tray (new)
 │ SPK-02 has 4 accessories: pack?     │
 │ [All 4] [Defaults 3] [None]  Later  │
 └─────────────────────────────────────┘
 4 to check · Do checks ›   12 / 40 picked  ← tray footer + progress (exists)
```

- **Run bar**: the run's settings as three chips, each a small menu in the panel. They are the same values the page
  toolbar shows, so changing one in either place changes both. There is one source, never a second copy.
- **Live card**: unchanged, the `smartScan.lookup` read.
- **Prompt tray**: every question that is a dialog today becomes a card here, rendered in the panel while the camera is
  open and as today's dialog when it is not. The page keeps ONE prompt queue (FIFO), so a scan never overwrites an open
  question. The tray shows the oldest card and `n waiting`; `Later` parks a card in the queue. Nothing writes until it
  is answered, exactly as the dialogs behave now.
- **Footer**: `n to check · Do checks ›` and progress.

### Architecture rule (so this stays one system)

Each dialog's DECISION is lifted into a pure prompt model (`kind`, the facts it shows, the answers it offers, and the
existing handler each answer calls). There are two renderers: the existing Dialog, and a panel card. One decision
model and two looks, the same pattern as `ActionMenu` (dropdown / bottom sheet). No new writes, no second pipeline: an
answer calls exactly the handler the dialog calls today.

## 3. Containers in the scanner

- **Case chip** in the run bar: `Case: LX-04 ▾` / `Loose` / `Planned` (nothing chosen, the PM's plan applies). The menu
  lists the job's cases with packed counts, shows sealed cases locked, and has `+ New case`, an inline name field plus
  "scan its tag" (the next decode becomes the case's tag).
- **Scan a case tag = make it active**, on every stage where it means something:
  - To pick: as today, and it now respects the seal (a sealed case is refused with the server's own wording, naming Unseal).
  - Prepped: makes it the target for **Move to case** (decided, Q1): scanning a Loose unit moves it straight in;
    a unit in another case asks `Move to LX-04?` (pauses decoding); a unit already in it only shows. All through
    `useMoveToCase`'s own write and its exact Undo.
  - Out / Returned: shows the case's contents and offers `Receive the case` / `De-prep the case` (the existing
    whole-case verbs), as an action on the live card.
- **Seal / Unseal** on the case card (the case verdict already shows its rows and what is missing): `Seal LX-04` when
  nothing is missing, through the existing seal write.
- **Sealed case by scan** (decided, Q6): the card offers `Unseal LX-04 and pack` (the existing unseal write, then the
  pack), never a silent unseal. `Cancel` leaves the item unpacked.
- **The active case is NOT remembered** (decided, Q2): it lives for this camera session only, and opens on `Planned`.

## 4. Checks in the scanner

The `ScanCheckMode` already exists (`ask` / `inline` / `batch`, To pick only). It becomes the run bar's **Checks** chip.
Decided (Q3, Q4): there is NO "checks off"; the timings are today's two, and the first check-needing scan still asks.

| Chip | Behaviour |
|------|-----------|
| **Ask** (default) | The first check-needing scan asks `Now` or `At the end` as a tray card; the answer becomes the chip's value. |
| **Now** | A scanned item that needs a check opens its check form IN the panel at once; decoding pauses (see §6a). Pass / fail saves and returns to scanning. |
| **At the end** | Scans prep without stopping; each item that needs a check joins `n to check`. Nothing is lost if the camera closes (the queue is the page's, shown on the page too). |

`Check only` stays its own toggle (record a check, write nothing else), moved from the page ⋯ into the run bar.
The chosen timing is remembered for the user (see §6b).

- **Do checks ›** switches the panel into a **check run**: one item at a time, the form inline (the body of
  `ItemCheckForm`, minus the Sheet), `Pass all remaining`, `Skip for now` (back to the queue), and `Back to scanning`.
  During a check run a scan of a queued item JUMPS to that item's form (scan the unit you are holding). A scan of
  anything else is processed normally and queued if it needs a check, so the camera is never "wrong".
- Leaving the check run never drops the queue (today closing the sheet clears it; that becomes `Back to scanning`).
- Kit checks (`checkMode` KIT_LEVEL / PER_ITEM) use the same inline form.
- The first check-needing scan's question (`ScanCheckModeDialog` today) becomes a tray card while the camera is open.

## 5. Accessories in the scanner

The run bar's **Accessories** chip replaces the per-scan prompt and the in-memory "remember for the next n". Decided
(Q5): the org sets the default (`Ask` unless the office changes it, Settings → Warehouse), and a user can change it from
the chip; the user's choice is remembered for them (§6b) until they change it back.

| Chip | Pick scan of a parent with accessories |
|------|----------------------------------------|
| **Ask** | A prompt-tray card: `All n` · `Defaults` · `Item only` · `Only accessories`. |
| **Defaults** | Packs the DEFAULT accessories, leaves OPTIONAL ones (no question). |
| **All** | Packs every accessory on the plan. |
| **Item only** | Packs the parent alone; its accessories stay to pick. |

- **Deploy gate** (Prepped): the same chip decides it. A DEFAULT left behind still needs a reason; that becomes a card
  with the reason chips (`LEAVE_REASONS`, prefilled from the office note), never a silent skip. Decided (Q8): after a
  reason is picked the card offers its scope: `Just this one` · `Every <model> on this job` · `All left behind`. A wider
  scope writes the same reason through the same `setAccessoryExcludedNative` per accessory (one audit row each, one Undo
  for the batch). `Verified only / All` and kit confirm become cards.
- Skipped accessories still go through `setAccessoryExcludedNative` with its reason and Undo; nothing new is written.

## 6. The other interrupts, as cards

- **Not on this job / Not needed**: no question. The verdict card's own `[Add as internal item] [Leave it off]` adds and
  packs the unit in one tap, with Undo (2026-12-28; it replaced the `Add to job?` card).
- **Borrow from a kit**: card `Take it from kit K-3? [Borrow] [No]`, and the remember-n becomes a run setting.
- **Bulk bin count**: card with a − n + stepper, defaulting to what is outstanding.
- **Return condition**: on Out, the run bar's third chip becomes `Condition: Good ▾` (Good / Damaged / Missing + note),
  replacing the link under the Out list.
- **Saved-scan review**: a saved scan that needs a decision drops its card into the tray when it can be answered.
- **Stage verbs**: the Done card already offers the next stage. Add `Deploy all n` / `Receive all n` there when the
  stage is complete, so finishing a stage never needs the page.

## 6a. Pause smartly (decided, Q7)

The camera never stops (no re-acquire, no black frame). What pauses is DECODING: reads are ignored, the reticle greys
and the viewport shows `Paused · answer below`. It resumes by itself the moment the blocking card is answered or parked.

Decoding pauses only when the next scan's meaning depends on the answer:

| Card | Pauses? | Why |
|------|---------|-----|
| Check form (Now) | Yes | You are holding that item. |
| `Now` / `At the end` question | Yes | It decides what every later scan does. |
| New case, waiting for its tag | No, the next read IS the answer | The next decode becomes the case's tag. |
| `Unseal and pack` | Yes | The pack is on hold until you choose. |
| `Move to LX-04?` (Prepped) | Yes | You are holding that unit. |
| Accessory choice (Ask), borrow from kit, bin count | No | Queued; the item itself is already handled or held. |
| Deploy-gate reason | No | Queued; nothing moves until answered. |

Two more rules:
- **Cap:** at 3 cards waiting, decoding pauses until one is answered (`3 waiting · answer one to keep scanning`), so the
  tray never grows faster than you can read it.
- **Re-scan of a waiting item** brings its card to the front instead of processing it again.

A paused read is dropped, never replayed later (a replay would surprise the packer). The pause beep differs from the
success beep.

## 6b. Remembering the run (decided, Q2 + Q5)

- **Remembered for the user:** check timing (`Now` / `At the end` once chosen; `Ask` until then) and the accessory
  choice. They follow the user across jobs and devices, so they are a stored per-user setting (a small
  `userScanPreferences` row keyed by org + user, written through one mutation with its own audit row), not
  `localStorage`.
- **Org default:** the accessory default lives in the org's warehouse settings (default `Ask`). A user's own choice wins;
  `Use the office default` clears it.
- **Not remembered:** the active case, and `Check only`. Both reset when the camera closes.

## 7. Delivery in phases

Each phase is shippable alone and keeps every existing dialog working when the camera is closed.

1. **Prompt queue + run bar shell** (built). Lift the single-slot prompts into one FIFO queue (fixes the overwrite bug on its
   own). Add the run bar with the Case chip, seal-aware case scans and new-case-by-scan.
   Built: the queue for every To pick question, the cards with `Later`, pause smartly, the Case chip, seal-aware case
   scans, new case by name or tag. Not yet: Prepped re-pack (Q1), below.
1b. **Prepped re-pack** (Q1, the middle option) (built): a case tag on Prepped sets a re-pack target; a Loose unit scanned moves
   in, a unit in another case asks `Move to LX-04?`. Today a Prepped scan deploys, so this needs a tag-to-unit read and
   its own run-bar state (never the toolbar's pick case, so a case left chosen from To pick can't turn deploys into moves).
2. **Checks** (built). The Checks chip, `n to check`, the inline form, the check run with scan-to-jump. As built: the
   chip says the page toolbar's own words (`As I scan` / `Bulk after`, not `Now` / `At the end`) so one setting has one
   vocabulary, and the verb is `Run checks ›`. A run through several held checks keeps reading (a scan of a queued item
   jumps to its form); a single check on the form (As I scan) pauses reading. A check-needing scan while a form is open
   is held, never replaces it. With a camera open, toasts sit at the top on a phone (below the title row), off the
   panel's buttons.
3. **Accessories and the deploy gate** as chip and cards (built). As built: the chip lives on To pick and Prepped (one
   setting). On Prepped, `All` starts each gate row on `Pack now` and still shows the card (packing at load-out is a
   physical act, so it is never silent); the gate settles itself only when every row is an OPTIONAL left behind. The
   Ask card keeps its tick boxes (ticking the DEFAULT ones is `Defaults`). `All left behind` applies a reason to every
   DEFAULT left on the same card; `Every <model> on this job` skips the same accessory on the model's other lines still
   to pick it, once the gate settles.
4. **The rest**: not on job, borrow, bin count, return condition, saved-scan review, stage verbs on the Done card. (built).
   As built: the Out run bar's `Condition ▾` sets the page's one return check; the bin count is a stepper card; the To
   pick Done card offers `Deploy all n` (secondary to `Go to Prepped`, which keeps the scanned load-out the checked
   path). `Receive all n` is NOT on a Done card: the only "complete" moment before Out is "everything is out", where
   receiving it all would undo the load-out; the floor's own `Receive all` stays the way to do that. Not on job, borrow
   and saved-scan review were cards already (the queue in Phase 1, `GateHost` in Phase 3).
5. **Remembering the run** (§6b: the per-user row and the org default), plus the iPad wide panel (§9) (built). As built:
   `userScanPreferences` (one row per org + user, an audit row per change), the org default in Settings → Assets →
   Scanner, `Use the office default` on the Accessories chip; the iPad panel column is 360–420px. The check timing
   uses the toolbar's own words (`Ask` / `As I scan` / `Bulk after`) and has no org default (none was decided).
   FEATUREDOCS/12 + CLAUDE.md are updated in every phase, not only this one.
6. **Compact phone layout** (owner feedback after Phase 5, built). One head row: a short mode pill, the stage's main
   chip (Case / Scans / Condition) and a `⋯` with Checks and Accessories; no title row or footer on a phone (status and
   torch on the picture). The bottom bar's Scan outside a job uses the same pill and card (`ShellScan`).

Testing per phase: jsdom smoke tests that open the camera with the panel and drive each card; a Playwright phone run of a
full To pick → Prepped pass with the camera never closed (a fake decoder feeding tags).

## 8. Decisions (owner, 2026-12-14)

1. **Prepped + active case**: the middle option. A Loose unit moves straight into the active case (Undo); a unit in
   another case asks `Move to LX-04?` and pauses decoding until answered (§3, §6a).
2. Check and accessory settings are remembered; the active case is not (§6b).
3. The first check-needing scan asks (§4).
4. No "checks off": only `Now` or `At the end`, as today (§4).
5. The accessory default is set per org (default `Ask`); a user can change it in the scanner and it is remembered (§5, §6b).
6. A sealed case scan offers `Unseal and pack` (§3).
7. Pause smartly (§6a).
8. The deploy-gate reason can apply to this one, this model, or all (§5).
9. iPad: a wider panel with a narrower viewport is fine (§9).

### Q1 explained: what a case does on Prepped

On Prepped everything is already packed (each unit sits in a case, or is Loose). The question is what a scan should do
when a case is active there.

- **A. Scanning moves.** With `LX-04` active, scanning a packed unit moves it into LX-04 (the same Move-to-case write
  and Undo as dragging a row). On the floor: re-pack by walking a case and scanning what goes in it. Risk: a packer
  who only wanted to look up a unit moves it by accident; the live card says `Moved to LX-04 · Undo`.
- **B. Viewing and sealing only.** Scanning a unit on Prepped shows where it is and does nothing else; the active case
  only lists its contents and offers `Seal`. On the floor: moving still means the page's Move to case, so a re-pack
  means leaving the scanner.
- **Middle option.** Scanning a unit that is in ANOTHER case asks `Move to LX-04?` as a card (pauses decoding);
  a unit already in LX-04 or Loose behaves as in A without asking. Safer than A, still never leaves the scanner.

## 9. Tablet layout

On an iPad the panel widens (about 420px) and the viewport narrows to fit; the run bar and tray stay in the right
column. A phone is unchanged.
