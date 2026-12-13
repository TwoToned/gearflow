# UX sweep completion audit

**Date:** 2026-12-11 · **Policy:** [`POLICY.md`](../../POLICY.md) · **Profile:** `WEB`
**Evaluated at:** `main` @ `13dded205` (after #1526) and https://flow.rvlt.app (live, signed in), at the pane's
tablet width (916px) and at phone width (375px).
**Against:** DESIGN.md's owner standard ("a surface answers, it never dumps", points 1–9) and the spec the owner took
from the job Finance tab, "Record cards, one size smaller" (DESIGN.md, 2026-12-11), plus the Type Rules it relies on
(the 11px floor, sentence case, `t-data` for a figure inside a card sentence).

> **Headline:** every info page in the app now reads like the Finance tab. All 21 list and hub pages and every tab of
> 11 record kinds (two jobs) were measured live against the card spec. **Five things failed. This PR fixes all five**
> (see "Findings"). The card sizes themselves passed everywhere: every card headline measured 22px (20px on a phone),
> every card figure 28px (24px on a phone), and no card figure was set in `t-mono`.

## Method

A probe script ran in the signed-in app on each page and on each tab (tabs opened the way a user opens them). On each
surface it measured:

| Spec point | What the probe measured | Rule |
|---|---|---|
| Card headline size | computed `font-size` of every visible `.t-card-headline` | 22px (20px phone) |
| Card figure size | computed `font-size` of every visible `.t-card-figure` | 28px (24px phone) |
| A figure set outside the kit | any visible text at 24px or more that is neither the page `h1` nor a `CardFigure` | one big figure per card, from the kit |
| Mono shrinking a sentence | a `t-mono` element whose parent is 15px or larger | `t-data`, never `t-mono` (DESIGN.md Type Rules) |
| The type floor | any visible text under 11px | 11px floor |
| Red verbs | visible `bg-primary` buttons and links per screen | one red primary per region |
| Broken output | `NaN`, `undefined`, `null`, `Invalid Date`, a bare record id in the page text | each fact in words |
| Phone fit (375 only) | the document wider than the screen; text running past the right edge | point 8, reads on a phone |

The source was also scanned for hand-set card padding, border and display sizes on info pages, for sub-11px classes and
for `uppercase`.

## Coverage

| Group | Surfaces |
|---|---|
| Lists and hubs (21) | Home, Jobs, Assets, Models, Kits, Locations, Clients, Suppliers, Orders, Crew, Finance, Schedule, Overbookings, Warehouse floor, Test & tag, Maintenance, Settings, Notifications, My tasks, Activity, Account |
| Jobs (2 jobs × 7 tabs) | Overview, Equipment, Packing, Logistics, Finance, Tasks & notes, Versions on #261203 (Quoted) and #270901 (Enquiry) |
| Records, every tab | Asset (7 tabs), Model (6), Kit ×2 (5), Location (6), Client (6), Supplier (7), Crew (6), Test & tag (3), Maintenance (5), Warehouse job page |
| Phone (375) | 9 lists, both job's 7 tabs, asset / model / kit / location every tab, client / supplier / crew / test & tag / maintenance Overview |

## Findings

| # | Where | Finding | Fixed by |
|---|---|---|---|
| F1 | Model › ROI | Four equal-weight 24px figures in a grid (`Revenue attributed`, `Revenue per unit`, `Fleet cost`, `Paid for itself`) with uppercase labels, the exact "grid of equal-weight numbers" point 1 forbids; the totals footer then repeated the revenue a second time (point 3). | One lead `RecordCard`: `Earned · last 12 months`, the revenue as its one `CardFigure`, per unit and units owned on the quiet line, cost and payback joining that line only under `Show cost & payback`; the footer total is gone; a cut read is a `NoticeCard`. |
| F2 | Kit › Checks | Off the kit: a red `+ Add check` beside the red `Edit` (two red verbs), a red trash icon and ▲▼ on every row, a hand-built shadowed notice in Per item mode. The model's Checks tab already did it right (quiet `+ Add check`, ⋯ per row). | The kit tab now renders the model's list: `CheckListSection` (`src/components/assets/check-list-section.tsx`) is shared by both. Per item mode is one inset card. |
| F3 | Asset › Notes (and the client's notes editor) | Three red buttons on one screen (`Edit`, a disabled `Save`, a disabled `Post comment`), and the note was in the old `SettingsCard`, not the kit. | `NotesEditor` is a `RecordCard`; its Save is absent until there is a change (point 6: absent, never disabled). `Post comment` is the quiet `line` button everywhere. |
| F4 | Every page, plus list thumbnails, the job context rail, badges, the model's free-units strip | Text under the 11px floor: the ⌘K hint (10px) on every page, list-thumbnail initials (9px) on Assets / Models / Kits, the rail's activity initials (9px) and times (10px), notification badges (10px), the model free-units day labels (10.5px). | Every `text-[9px]` / `text-[10px]` / `text-[10.5px]` is `text-badge` (11px), except the tablet rail label DESIGN.md documents and printed artefacts. `src/lib/__tests__/type-floor.test.ts` fails on a new one. |
| F5 | Schedule sheets, Tasks & notes, sub-hire order dialog, location count, record rails, asset history, T&T settings, inline create | `uppercase` labels, banned by §5.2 (`SUPPLIER REFERENCE`, `ALSO ON THIS JOB`, `NEW CLIENT`, rail group labels, history day heads). | `uppercase` and its tracking removed; Title Case strings sentence-cased (`Supplier reference`, `Payment status`, `Sub-tests`, `New auditor link`). The same test fails on a new one. |
| F6 | Model › ROI, `Where it earned` | Found in the live check after the fixes merged (#1527), so missed by this audit's first pass: each job's status printed as its raw enum (`COMPLETED`, `INVOICED`). | The status goes through `projectStatusLabel` (`Completed`, `Invoiced`, one line); the ROI smoke test pins it (#1528). A grep for a raw `{x.status}` print across `src/components` and `src/app` finds no other. |

## Checked and passing (no change)

- **Card scale:** every card headline and card figure on every surface measured at spec, on both widths.
- **One red verb:** Overview and Finance hand the header's Advance to the quiet button (PrimaryShown). Equipment and
  Logistics show the header's red Advance beside the red `+ Add`, which DESIGN.md sanctions (2026-10-19). Every other
  page had one red verb at most. The warehouse job's `Prep ▾` counted twice but is one split button, disabled with
  nothing ticked as CLAUDE.md documents. The kit Overview's `Save allocation` counted but is inside the closed
  `How this kit's revenue is split` fold.
- **List title counts** (`Jobs 55`) are `HeadCount`, 14px beside the 24px title by design (DESIGN.md Type Rules).
- **Phone:** no page is wider than the screen and no text runs off the right edge.
- **No broken output:** no `NaN`, `undefined`, `null` or `Invalid Date` anywhere.

## Known and left on purpose

- The kit Recent and History lists show raw ids in four kit-accessory audit rows written on 8 Dec, before the naming
  fix in `8fd80a39e`. Rows logged since name the accessory; rewriting stored audit history is out of scope.
- The tablet rail's 10.5px item label stays (DESIGN.md "Tablet", D67).
