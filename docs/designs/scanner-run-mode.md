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
 [Case: LX-04 ▾] [Checks: Hold ▾] [Acc: Defaults ▾]   ← run bar (new)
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
  - Prepped: makes it the target for **Move to case** (proposal: while a case is active on Prepped, scanning a packed
    item moves it into that case, using `useMoveToCase`'s own write and its exact Undo).
  - Out / Returned: shows the case's contents and offers `Receive the case` / `De-prep the case` (the existing
    whole-case verbs), as an action on the live card.
- **Seal / Unseal** on the case card (the case verdict already shows its rows and what is missing): `Seal LX-04` when
  nothing is missing, through the existing seal write.
- **Remember the active case** for the job on this device for the length of the run (see Q2).

## 4. Checks in the scanner

The `ScanCheckMode` already exists (`ask` / `inline` / `batch`, To pick only). It becomes the run bar's **Checks** chip
with four words:

| Chip | Behaviour |
|------|-----------|
| **As I scan** | A scanned item that needs a check opens its check form IN the panel at once; the camera stays live behind it. Pass / fail saves and returns to scanning. |
| **Hold** | Scans prep without stopping; each item that needs a check joins `n to check`. Nothing is lost if the camera closes (the queue is the page's, shown on the page too). |
| **Check only** | Scans record a check and write nothing else (today's page ⋯ toggle, moved into the chip). |
| **Off for this run** | Proposal only, see Q4: needs an owner ruling and a server-side rule, never a client-only skip. |

- **Do checks ›** switches the panel into a **check run**: one item at a time, the form inline (the body of
  `ItemCheckForm`, minus the Sheet), `Pass all remaining`, `Skip for now` (back to the queue), and `Back to scanning`.
  During a check run a scan of a queued item JUMPS to that item's form (scan the unit you are holding). A scan of
  anything else is processed normally and queued if it needs a check, so the camera is never "wrong".
- Leaving the check run never drops the queue (today closing the sheet clears it; that becomes `Back to scanning`).
- Kit checks (`checkMode` KIT_LEVEL / PER_ITEM) use the same inline form.
- The first check-needing scan no longer opens `ScanCheckModeDialog`: the chip has a default (see Q3).

## 5. Accessories in the scanner

The run bar's **Accessories** chip replaces the per-scan prompt and the in-memory "remember for the next n":

| Chip | Pick scan of a parent with accessories |
|------|----------------------------------------|
| **Ask** | A prompt-tray card: `All n` · `Defaults` · `Item only` · `Only accessories`. |
| **Defaults** | Packs the DEFAULT accessories, leaves OPTIONAL ones (no question). |
| **All** | Packs every accessory on the plan. |
| **Item only** | Packs the parent alone; its accessories stay to pick. |

- **Deploy gate** (Prepped): the same chip decides it. A DEFAULT left behind still needs a reason; that becomes a card
  with the reason chips (`LEAVE_REASONS`, prefilled from the office note), never a silent skip. `Verified only / All`
  and kit confirm become cards.
- Skipped accessories still go through `setAccessoryExcludedNative` with its reason and Undo; nothing new is written.

## 6. The other interrupts, as cards

- **Not on this job**: card `Add SPK-09 to this job? [Add & prep] [Leave it off]` (today's `Add as extra`).
- **Borrow from a kit**: card `Take it from kit K-3? [Borrow] [No]`, and the remember-n becomes a run setting.
- **Bulk bin count**: card with a − n + stepper, defaulting to what is outstanding.
- **Return condition**: on Out, the run bar's third chip becomes `Condition: Good ▾` (Good / Damaged / Missing + note),
  replacing the link under the Out list.
- **Saved-scan review**: a saved scan that needs a decision drops its card into the tray when it can be answered.
- **Stage verbs**: the Done card already offers the next stage. Add `Deploy all n` / `Receive all n` there when the
  stage is complete, so finishing a stage never needs the page.

## 7. Delivery in phases

Each phase is shippable alone and keeps every existing dialog working when the camera is closed.

1. **Prompt queue + run bar shell.** Lift the single-slot prompts into one FIFO queue (fixes the overwrite bug on its
   own). Add the run bar with the Case chip, seal-aware case scans and new-case-by-scan.
2. **Checks.** The Checks chip, `n to check`, the inline form, the check run with scan-to-jump.
3. **Accessories and the deploy gate** as chip and cards.
4. **The rest**: not on job, borrow, bin count, return condition, saved-scan review, stage verbs on the Done card.
5. **Remembering the run** (per Q2 / Q3) and FEATUREDOCS/12 + CLAUDE.md updates in each phase.

Testing per phase: jsdom smoke tests that open the camera with the panel and drive each card; a Playwright phone run of a
full To pick → Prepped pass with the camera never closed (a fake decoder feeding tags).

## 8. Open questions for the owner

1. **Prepped + active case**: should scanning a packed item while a case is active MOVE it into that case? Or should
   cases on Prepped only be for viewing and sealing?
2. **Remembering the run**: should the case, check and accessory choices last for this camera session only? For this
   job on this device until you change them? Or for you, across jobs? Today nothing is remembered, and CLAUDE.md bars a
   localStorage pick list, so anything beyond the session needs a decision (and, across devices, a stored setting).
3. **Default check timing** when the scanner opens: `As I scan`, `Hold`, or keep asking on the first check-needing scan?
4. **"Checks off for this run"**: do you want it at all? If yes, it needs a rule for who may do it, and it should leave a
   trace (e.g. items packed unchecked are listed in readiness). Today a check-item model always asks.
5. **Default accessory choice**: `Ask` or `Defaults`? Should the office be able to set the default per org?
6. **Sealed case by scan**: refuse outright, or offer `Unseal LX-04 and pack` on the card?
7. **Prompts while scanning fast**: keep decoding and queue the questions (proposed), or pause decoding until the
   oldest question is answered?
8. **The deploy-gate reason**: still required per DEFAULT accessory left behind inside the scanner, or one reason for
   the whole batch?
9. **Tablet layout**: the right-hand column gets tight with the run bar plus tray. Is a wider panel on an iPad
   acceptable (viewport narrower)?
