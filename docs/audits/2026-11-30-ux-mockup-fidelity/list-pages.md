# list-pages

Prototype sources read: docs/designs/prototype-kit/examples/{jobs,assets,gearlists,people}-{body.html,page.js} (render functions). Spec: ux-unification-2026-10.md §9b.2-9b.5, §9f, §9g, D11-D13, D38-D45, D86. Live paths are relative to the repo root. "PROTO" = prototype.

## Shared shell (ListPage / LineRowList) - applies to every list below
These gaps are in `src/components/ui/{list-page,list-page-parts,line-row,tab-strip}.tsx`, so they are counted once here and referenced from each surface.

| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| S1 | Exception segment is red | `renderStrip`: `style="...k==='needs'&&c?'color:var(--t-out)'"`. Red only when non-zero (`Needs you`, `Needs attention`, `Unconfirmed`, `Overdue`, `Missing items`, `Out of stock`). Spec 9b.2 #2. | `ListSegments` maps only value/label/count (list-page-parts.tsx:173-179). `TabStrip` supports `alert` red (tab-strip.tsx:12,84) but no list sets it: no `alert` anywhere in src/lib/list-views or list-page*. Every exception segment prints grey. | missing | high |
| S2 | Phone row has no status word | `.lrow .right`: status dot-word on top, money/figure under it, for every list | `PhoneRow` renders title, flags, subtitle, ONE qty/money fact and ⋯ (line-row.tsx:264-292); `row.status` is never read on phone, and status is folded into neither the subtitle nor the right slot. Jobs/Assets/Crew/Kits/Maintenance/T&T cards show no status; lists with no qty/money fact (Assets, Crew, Kits, T&T, Maintenance) have nothing at the right at all. | phone | high |
| S3 | Title has a mono count, head has one sub line | `h1 Jobs<span.cnt>` + `.sub` ("Every job from enquiry to invoice / 5,436 units · $… replacement value / 10 with open jobs…") + phone count line `#phonesub` | `HeadTitle` is title only (list-page-parts.tsx:99-115). `subline` prop exists but only People Clients/Suppliers (a different sentence), Schedule use it. Jobs, Assets, Models, Kits, Locations, Maintenance, T&T, Sales stock, Overbookings, Crew: no count, no sub line, no phone count line. | missing | medium |
| S4 | Table / Board / Grid words live in the head, active underlined | `#viewsw` in `.lphead`, active word has `box-shadow:inset 0 -2px 0 red` | In the toolbar's right cluster (list-page-parts.tsx:348-351); active word is just bold ink, no underline (ViewWords :287). | different | medium |
| S5 | Primary label | `+ New job`, `+ New asset`, `+ Add crew member`, `+ Log maintenance`, `+ Register item`, `+ New kit` | `Button size="sm"` printing the bare label, no `+` and no icon (list-page-parts.tsx:122-126). Labels differ too: `New crew member` (crew-list.tsx:~178) vs `+ Add crew member`; `Reorder n low`/`Sub-hire n short` behaviour is covered per-list. | copy | low |
| S6 | Empty copy | `No jobs match that / Loosen a filter or clear them. [Clear filters]`; `No jobs yet / Create one before the calendar starts lying.`; segment-specific empties (`Nothing needs attention`, `Everyone has answered`, `No kit is missing anything`, `Nothing short this week`…) | One generic `Nothing matches / Try a different search or loosen the filters.` (list-page-parts.tsx:461-472); no per-segment empty copy on any list (`ListEmptyCopy` has no per-segment slot). "None yet" strings are present per list but reworded. | copy | medium |
| S7 | Phone Show-more footer | `Show 25 more · 13 left` as a full-width blue row at the end of the list | `Showing 25 of 38 jobs` + small `Show 25 more` button, no "n left" (list-page-parts.tsx:417-430). | phone | low |
| S8 | Phone title ▾ list switcher for gear lists | Gear lists: title with ▾ opens the Lists bottom sheet (7 lists) (spec 9g.4) | `titleMenu` is wired only for People (people-list.tsx:36). Gear lists have none; `ListHead` supports it. | phone | medium |
| S9 | Phone: filter words + strip scroll sideways | yes | Strip scrolls (tab-strip.tsx:60); filter words in `overflow-x-auto` (list-page-parts.tsx:338). OK | - | - |
| S10 | Per-segment page ⋯ "Export this view (CSV)", "Print … for this view" | In every page menu | Page menus differ per list, see each surface. | - | - |

## Jobs (/projects)
Summary: mostly close (strip, filter words, URL state, Views, Board, bulk bar, footer all exist); gaps are the column order, default sort, row/bulk verb lists, flags, and the shared S1/S2/S3.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| J1 | Default sort | `state.sort='start', dir='desc'`: newest start date first ("Default sort is start date, newest first", spec 9b.3) | `defaultSort: "rentalStartDate:asc"` (list-views/jobs.ts:50) | different | high |
| J2 | Column order | `# · Job · Status · Dates · Type · [PM] [Tags] · Total · ⋯`; `#` is its own 76px column BEFORE Job | Job is the leading column, `#` follows it: Job · # · Status · Dates · Type · Total (jobs.ts:149-158, LineRowList puts item col first, line-row.tsx:441-449) | different | medium |
| J3 | Row ⋯ items | Open (Overview) · Warehouse page · -- · Set status… (submenu) · Duplicate… · Save as template… · -- · Cancel job… (red) | Set status · Duplicate · Save as template · Cancel job / Delete job (row-actions/job.ts:80-89). Missing: **Open**, **Warehouse page**. No ellipses on Set status/Duplicate/Save as template. Extra: `Delete job` on cancelled rows (D-approved? not in PROTO). | missing | high |
| J4 | Bulk verbs | Set status… · **Assign PM…** · Add tag… · Export (desktop only) · Cancel jobs | `Set status n` · `Add tag n` · `Export n` · `Cancel n jobs` (row-actions/job.ts:110-141). **Assign PM missing.** Set status omits CONFIRMED (job.ts:106-108, deliberate, per-job impact gate). Export not hidden on phone. | missing | high |
| J5 | Flags | `1 blocking` / `overbooked` / `reduced stock` / `18d overdue` (out past end date) as red/amber dot-words after the name | `Overbooked` (else `Reduced stock`) and `Blocked n` (jobs.ts:230-236); wording differs (`Blocked 1` vs `1 blocking`); **no overdue-return flag**; reduced stock suppressed when overbooked. | different | medium |
| J6 | Page ⋯ | Templates `3` · Overbookings `2` (with counts) · -- · Columns · Export this view (CSV) · Show cancelled jobs (✓) | Show/Hide cancelled · Templates · Overbookings (+ Columns merged by ListPage) (jobs-list.tsx:233-254). No counts, no **Export this view**. Order differs (cancelled first). | missing | medium |
| J7 | Search placeholder | `Search job, number or client` | `Search name, job #, client or location` (jobs-list.tsx:156) | copy | low |
| J8 | Dates filter presets | Any time · This week · Next 30 days · Past · No dates yet | This week · Next 7 days · This month · Next 30 days · Past 30 days; no "No dates yet" (jobs.ts:78-84) | different | low |
| J9 | Filter word set | Status · Type · Client · Dates · PM | Status · Type · Client · PM · Dates · **Returns** (extra, D86 overdue) (jobs.ts:131-143). Order of Dates/PM swapped. | different | low |
| J10 | Status cell lock glyph | status word + faint lock for every locked status | `statusCell` = StatusWord + `ProjectLockGlyph` inline (jobs-list.tsx:87-94) - present; lock sits beside, not "under", the word (spec says under) | different | low |
| J11 | Money/date cell format | `Nov 12 – 14` / `12 – 14 Nov` mono, total `$23,880` right mono no cents | Dates `12 Nov – 14 Nov` (always both months, facts.ts `dateRange`), total whole dollars right-aligned mono (facts.ts:6,22) | different | low |
| J12 | Phone card | title · sub `#num · client · dates` · flags only when needs-you · right: status above total | Title+flags · sub `client · #num · dates · type` (all folded facts, long) · right: total only; status missing (S2) | phone | high (S2) |
| J13 | Quick-strip segments | All · Quoting · Booked · Out · Done · Needs you | + **Active** between All and Quoting (jobs.ts:24-32) | extra | low (accepted, D86) |

### Accepted deviations (not defects)
- `Active` segment and `Returns: Overdue` filter: D86 (ux-unification 9b.3 comment in jobs.ts:19-21, :41-47; Home tile targets, D15 withdrawn then re-done as D86; ux-build-status Phase 11 ruling "The overdue tile links to /projects?overdue=1").
- `Out` instead of `Deployed`: UI vocabulary (CLAUDE.md "UI vocabulary", `OUT_LABEL`).
- Bulk Set status excludes Confirmed: documented in row-actions/job.ts:100-108 (non-blocking impact gate per job).
- Table/Board toggle and URL state: 9b.2 #9 / D11 delivered.

### Matches (brief)
- Segment strip with counts (`projects.segmentCounts`), Needs you derived server-side (D13).
- Filter words `Status: Confirmed ✕` / `2 chosen`, multi-select, `Clear filters`, Views menu with My jobs / Out this week / Unquoted enquiries built-ins.
- Always-on checkboxes, shift-range select, select-page, BulkBar with Undo, destructive last/red with confirm.
- Footer `38 jobs · 1–25 ‹ 1 / 2 ›`; Board with the same 8 stage columns and drag-to-status; Board hides strip/filters.
- ⋯ Columns opt-in PM / Tags.

## Assets registry (/assets/registry)
Summary: divergent from the prototype in the details that make it a "power" list: no strip counts, no Group, no Scan to find, row ⋯ and bulk are cut to 3-4 verbs, Grid is the old gallery, Kind swaps the dataset.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| A1 | Strip counts | every segment prints `Label n` | `assetSegments` returns label only, no `count` (list-views/assets.ts:39-41); no counts query. | missing | high |
| A2 | Strip order | All · Available · On jobs · In maintenance · **Due for T&T · Needs attention (red, last) · Retired (parking, last)** | All · Available · On jobs · In maintenance · **Retired** · Due for T&T · Needs attention (assets.ts:18-26) - exception not last, Retired in the middle | different | medium |
| A3 | `Group ▾` | Model / Location / Category group rows with counts (a sort, `tr.grp`) in table view | Not implemented (no groupBy in ASSETS_SPEC/assets-list.tsx) | missing | high |
| A4 | Scan to find | secondary button beside primary on desktop (focuses search) and an icon button left of `+ New asset` in the phone sticky bar (opens camera) (spec 9b.4) | Absent from assets-list.tsx; primary only (`New asset` / `New bulk asset`) | missing | high |
| A5 | Column set/order | ☐ · **Tag (thumb + mono tag)** · **Model (bold) + category/tags 2nd line** · Serial (mono, `bulk` for bulk) · Status · Condition · Location (+ shelf 2nd line) · Next due · On job · [Value] [Tags] [Owner] | Item col = Tag with thumbnail, subtitle `customName · category`; then Model (plain text, no category line) · Serial · Status · Condition · Location · Next due · On job (assets.ts:109-119, serializedFacts :198-207). Value and Owner opt-in columns missing (only Tags). No shelf second line (`place` fact). | different | medium |
| A6 | Mixed serial + bulk in one table | bulk lines sit in the same table: Serial = `bulk`, model line prints `37 of 48 in` | Kind is a filter that swaps to a separate dataset with a different column set (Available / Total / Status / Location) (assets.ts:43-45,121-128); no mixed list, no `n of m in` | different | medium |
| A7 | Condition | dot-word: `Needs repair` red, `Poor` amber, else muted | plain text via `conditionLabels`, no colour (assets.ts:202); also enum differs (New/Good/Fair/Poor/Damaged vs Good/Fair/Poor/Needs repair) | different | medium |
| A8 | Next due | `T&T 14 Aug` muted; amber when ≤30d; red `Service 5d overdue`; shows nearer of T&T / Service | single date `14 Aug 2026`, no kind prefix, no overdue/soon colour (assets.ts:196,204) | different | high |
| A9 | On job | link: mono `#2341` + job name (truncated) | plain text `2341 Hilton…` fact, not a link (assets.ts:205) | different | medium |
| A10 | Flags | `job overdue` red after model for deployed on an overdue job | none (`assetRowOf` has no flags) | missing | medium |
| A11 | Row ⋯ | Open · Edit… · Job #n · -- · Move to… · Schedule service… · Print label · Duplicate… · -- · Force return (deployed only) · Retire… / Reinstate | Open · Edit · Retire… only (row-actions/asset.ts:28-50). Missing: Job #n, Move to…, Schedule service…, Print label, Duplicate…, Force return, Reinstate (a retired row offers nothing). Those verbs exist only on the asset page ⋯ (`buildAssetPageActions`, :79-90). | missing | high |
| A12 | Bulk verbs | Edit… · Move to… · Add tag… · Print labels (desktop) · Schedule service · Force return n · Retire (confirm) | `Edit n` · `Add tag n` · `Force return n` (only when deployed selected) · `Retire n` (asset.ts:116-143). Missing Move to… (partly in Edit dialog), Print labels, Schedule service. No bulk verbs at all for the bulk kind (`assetsBulk` returns [] for non-serialized, assets-list.tsx:~223). | missing | medium |
| A13 | Page ⋯ | Models `18` · Kits `6` · Locations · -- · Import CSV… · Export this view (CSV) · Print labels for this view · -- · Columns · Show retired | Export CSV (full registry, not "this view") · Import CSV (asset.ts / assets-list.tsx:149-157); whole menu absent without `asset:create` permission (menu returns `{items: []}`), so Columns also disappears for viewers. No Models/Kits/Locations links, no Print labels, no Show retired. | missing | medium |
| A14 | Grid view | Same chrome in Grid (strip, filters, Views); cards keep checkbox, ⋯ and status dot-word; bulk works in both | `AssetGallery`: strip, filters, Views and page ⋯ hidden in grid (`segments={grid ? [] : …}` assets-list.tsx:~236-238); cards are old chrome (`border-2`, shadow, pill `StatusIndicator`), no checkbox, no ⋯, no bulk; grouped by category, search-only (asset-gallery.tsx:43-61,140-200) | different | high |
| A15 | Filter words | Model · Category · Location · Condition · Kind (+ `Group ▾`) | Kind · **Status** · Condition · Location · Category · **Tags** · Model (assets.ts:75-100): extra Status + Tags, different order, `Serialized` (US spelling) | different | low |
| A16 | Search placeholder | `Search tag, serial, model or location` | `Search tag, serial, name or model` (assets-list.tsx:~234) | copy | low |
| A17 | Empty states | `Nothing needs attention / No missing gear, nothing overdue…`; `No assets yet / Add gear one at a time or import a spreadsheet. [New asset] · [Import CSV]` | generic (S6); "none yet" has only New asset | copy | low |
| A18 | Phone | sticky bar = [scan icon] [+ New asset]; card: thumb · model · `tag · job-or-location` · due/condition words second line · status right | sticky bar has primary only; card: thumb · tag · folded subtitle · no status (S2) | phone | high (S2/A4) |
| A19 | Head | `Assets 5,436` + sub `units · $ replacement value · / search · n new asset` | none (S3) | missing | medium |

### Accepted deviations (not defects)
- Table default, Grid remembered per user (D12) is implemented (`useRememberedView`, assets-list.tsx:60-85).
- `Out` for `Deployed`, `Lost` for `Missing`: vocabulary table (CLAUDE.md UI vocabulary).
- Edit / Duplicate as sheets over the record (D31); Delete only inside Retire (D32): so no Delete in row ⋯ is correct.
- `Retire…` hidden while a unit is out (asset.ts:88, server refuses ASSET_CHECKED_OUT): a PROTO row offers Retire for deployed; live row ⋯ uses `row.status !== "RETIRED"` only (asset.ts:29), see A11.

### Matches (brief)
- Segment keys & URL state; Needs attention / Due for T&T derived server-side.
- Filter words multi-select, Views menu, always-on checkboxes + shift range, BulkBar + Undo (single Retire Undo closure).
- Tag column leading with 32px thumbnail; Retire is confirm + exact Undo.

## Gear lists (/assets/models, /kits, /locations, /maintenance, /test-and-tag, /assets/sales-stock, /overbookings)
Summary: structure (ListPage, strip, URL state, Columns opt-in, bulk bar) matches; per-list columns, cell words, row ⋯ and page ⋯ diverge (several PROTO verbs are intentionally deferred to record pages), plus shared S1-S3/S6/S8.

### Gaps - all lists
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| G1 | Page ⋯ "Export this view (CSV)" / "Print … for this view" | on every list | only Models/Assets have Export CSV (full export); Kits, Locations, Maintenance(pageMenu), Sales stock, Overbookings have no export of the current view | missing | medium |
| G2 | Whole-row open | Models → model page; AURA-01 → asset; kits/locations open (toast) | rows have `href` for all lists. OK | - | - |

### Models
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| M1 | Available cell | number only, red when ≤ 0 | `qty` fact `value of owned` → `3/5` (list-views/models.ts:111) in neutral ink, no red at 0 | different | medium |
| M2 | Row flag | `rates incomplete` amber after name when a rate is blank | `pricingState` is exported (models.ts:103) but `modelRowOf` never uses it: no flag | missing | medium |
| M3 | Row ⋯ | Open · -- · Edit rates… · Add accessory… · Assign checks… · -- · Duplicate model · Print labels for all · -- · Archive…/Restore | Open · Edit only (row-actions/model.ts:21-28). Duplicate / Print labels / Archive exist only on the model page (`buildModelPageActions`). Header comment says Archive + Add accessory left off on purpose. | missing | high |
| M4 | Bulk | Edit rates · Add accessory · Assign checks · Archive | Edit rates n · Assign checks n (model.ts:36-44). No Add accessory, no Archive. | missing | medium |
| M5 | Filter words | Category · Type · **Manufacturer** | Category (with `Parent → child`) · Type · **Tags**; no Manufacturer (models.ts:35-41) | different | low |
| M6 | Opt-in columns | Value · **ROI** · Type · Tags | Value · Type · Tags; no ROI (models.ts:50-57) | missing | low |
| M7 | Page ⋯ | Categories `14` · Import models (CSV)… · Import rates (CSV)… · Export this view (CSV) · Columns | Export CSV · Import CSV · Import rates… (+ Columns); no Categories link; menu absent without `model:create` (models-list.tsx:99-107) | different | low |
| M8 | Strip | All · With stock · No stock · Due for T&T · Archived | same (models.ts:10-16). Match. | - | - |

### Kits
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| K1 | Main column | **Kit name** bold, sub `K-0042 · 4 models · Audio` | title = tag, subtitle `name · category`; no `n models` (list-views/kits.ts:~148-157) | different | medium |
| K2 | Complete cell | `Missing 1` red + the missing item's name on a 2nd line; `Complete` green | plain text `Missing`/`Complete` (kits.ts completeFact); count flag `1 item missing` sits in the title row; names of missing items not shown | different | medium |
| K3 | Segments | All · Complete · Missing items (red) · On a job | + In maintenance · Retired (kits.ts:~13-20); Missing not red (S1) | extra | low |
| K4 | Row ⋯ | Open · Job #n · -- · Duplicate… · Print list · Force return · -- · Archive…/Reinstate | Open · Edit · Duplicate… · Mark complete · Force return… (confirm) (row-actions/kit.ts:25-47). Missing Job #n, Print list (bulk only), Archive/Reinstate | missing | medium |
| K5 | Bulk | Duplicate · Print list · Force return n · Archive | Print list n · Force return n; no Duplicate, no Archive (kit.ts:57-77) | missing | medium |
| K6 | Page ⋯ | Print kit lists for this view · Export · Columns · Show retired kits | no page menu except Columns | missing | low |
| K7 | Filters | Category · Condition | Category · Location · Tags (kits.ts:~28-34); no Condition | different | low |

### Locations
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| L1 | Capacity cell | `5 / 10` mono + 56px fill bar (amber > 85%), `—` when unset | text `5 / 10 · 50%` or `not set`, no bar (list-views/locations.ts capacityText) | different | medium |
| L2 | Last movement | `Today 09:00` / `4 Nov` + person on 2nd line | date only `4 Nov 2025`, no time, no person (locations.ts:~84) | different | low |
| L3 | Main-col sub | `Warehouse · in Warehouse A · note` | `Warehouse · parent · n bins` | different | low |
| L4 | Row ⋯ / bulk | Open · Move contents… · Print bin labels · Archive…/Reinstate; bulk Move contents · Print bin labels · Archive | Open · Edit · Move contents… · Print bin label · **Delete…**; bulk Move contents n · Print bin labels n; no Archive/Reinstate, Delete instead (row-actions/location.ts:28-57) | different | medium |
| L5 | Filters | Type · Parent | Type · Tags; no Parent (locations.ts:~28-33) | different | low |
| L6 | Page ⋯ | Print bin labels for this view · Export · Columns · Show archived | none except Columns | missing | low |

### Maintenance
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| MT1 | Column shape | Asset (mono tag, model) · **Issue** (title + type, or `every 90 days · 9 of 24 checked` for schedules) · Status · Due · Assigned | Item col = **Job** (title, type sub, `Failed` flag) · **Asset** (`tag model +n more`) · Status · Due · Assigned (list-views/maintenance.ts:~98-110, 150-160); asset isn't the lead; recurring schedule rows not in the list | different | medium |
| MT2 | Due cell | `7d overdue` red, `Today` bold, `Done 4 Nov` muted | plain date; overdue is expressed by REPLACING the status word with `Overdue` (maintenance.ts maintenanceStatus), so the actual status (e.g. Awaiting parts) is hidden | different | medium |
| MT3 | Status cell | dot-word + `· pass/fail` result text | dot-word only; fail shown as title flag | different | low |
| MT4 | Row ⋯ | Open · Asset … · Assign… · Reschedule… · Check off cycle · Mark done · -- · Delete… | Open · Edit · Mark done… · Check off cycle… · Reschedule… · Assign… · Delete… (row-actions/maintenance.ts:30-38); no "Asset …" link | different | low |
| MT5 | Page ⋯ | Service schedules… `n` · Export this view · Columns · Show cancelled | Check off + Service schedules… (+ Columns); no export, no Show cancelled | different | low |
| MT6 | Filters / views | Type · Assigned · Status; views Mine, Awaiting parts | Type · Status · Result; no Assigned, no built-in views | different | low |
| MT7 | Strip | Open · Overdue (red) · Scheduled · Done | + All (maintenance.ts:11-17), Overdue not red (S1) | extra | low |

### Test & tag
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| T1 | Main col | Asset: mono tag, `model · TT-0400 · Class I · n leads` | description title, subtitle = test-tag id only (list-views/test-tag.ts:~135) | different | low |
| T2 | Next due | `7d overdue` red / `Today`, `booked 12 Nov` 2nd line | plain date (or `After repair`) (test-tag.ts nextDueFact); overdue is only in the Result status word | different | medium |
| T3 | Result | `Passed` green / `Failed` red + failure note 2nd line | text fact, not coloured (result fact is `text`); status word lives in item row but not a column cell | different | medium |
| T4 | Strip | Due · Overdue (red) · Passed · Failed · All | + Retired; Overdue not red (S1) | extra | low |
| T5 | Filters | Result · Tester · Class | Class · Type · Profile · Link; no Result, no Tester (test-tag.ts:~35-42) | different | low |
| T6 | Page ⋯ | Quick test · Reports… `10` · Export registry (CSV) · Columns | Sync from assets · Quick test · Reports… (+ Columns); no Export registry (row-actions/test-tag.ts:48-50) | different | low |
| T7 | Row ⋯ | Open · Quick test · Schedule test… · Print tag | Open · Quick test · Reactivate · Schedule… · Export report (test-tag.ts:27-31): no Print tag per row (bulk only) | different | low |

### Sales stock
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| SS1 | Columns | Item · On hand (`+4 on order`) · Reserved (`12` + `#2341`) · Reorder at · Price · [Supplier] | Item · On hand · Reserved · **Available** (extra) · Reorder at · Price (sales-stock.ts:~28-34); no on-order note, no reserved-for job under figure, no Supplier opt-in | different | medium |
| SS2 | Primary | `Reorder n low` opens a reorder flow | `Reorder n low` only sets seg=low (sales-stock-list.tsx:~42); no reorder write exists. Hidden when none low. | behaviour | medium |
| SS3 | Row ⋯ | Open model · Adjust stock… · **Reorder…** · Set reorder level… | Adjust stock… · Set reorder level… · Open model (row-actions/sales-stock.ts:19-21); no Reorder | missing | medium |
| SS4 | Bulk | Adjust stock · Reorder · Export | Adjust stock n · Set reorder level n · Export n; no Reorder | missing | low |
| SS5 | Page ⋯ | Models · Import stock count (CSV)… · Export · Columns | no page menu | missing | low |
| SS6 | Flags | none inline (On hand red at 0) | `Out of stock` / `Low stock` / `Oversold n` dot-word flags in title row (sales-stock.ts:~63-67) | extra | low |

### Overbookings
| # | Area | Prototype | Live | Kind | Severity |
|---|---|---|---|---|---|
| O1 | Columns | Model (+kind dot-word inline, sub `Gear over capacity`) · Short by · Jobs (links) · Dates · **Sub-hire** (`Requested · Big Picture`, `reorder instead`, `n/a`) | **Issue** · Kind · Short · When · Jobs (list-views/overbookings.ts:~58-63); **no Sub-hire column**, so a requested sub-hire is not visible; Jobs plain not links; separate Kind column rather than inline | different | high |
| O2 | Primary | `Sub-hire n short` (n = uncovered gear rows) | none (no `primary` prop, overbookings-list.tsx:~81-100) | missing | high |
| O3 | Bulk | Sub-hire n short · Open n jobs | none (no `bulk` prop) | missing | high |
| O4 | Page ⋯ | Schedule (timeline) · Crew planner · Export · Print sheet | none | missing | low |
| O5 | Filters | Kind · Job | Kind only | different | low |
| O6 | Strip | This week (red) · Next 30 days · All, each with a count | counts printed only on the active segment (`overbookingSegments`, overbookings.ts:~34); not red | different | medium |
| O7 | Row ⋯ | Open · Job #… per job · -- · Sub-hire… (gear/pencilled only) · Reorder in Sales stock (sale) | Open job / Open Pnnnn · Open model · Sub-hire… · Reorder (row-actions/overbooking.ts:27-37): matches in substance (sub-hire only on hard gear, not pencilled) | different | low |

### Accepted deviations (not defects)
- `/maintenance/due`, `/test-and-tag/registry|reports` replaced by segment/dialog and redirects: D44 (delivered: Reports… dialog, Overdue segment).
- Cost/margin columns opt-in (Models Value, Kits Value, Maintenance Cost): D43; Sales Price and Day rate show by default (matches).
- Overbookings crew + sale-stock rows as Kind-filtered rows: D45 (delivered).
- Model Archive is a soft archive on the model page with an exact Undo (CLAUDE.md "Model Archive", row-actions/model.ts header): list ⋯ omits Archive deliberately; PROTO list-level Archive is not delivered (still a gap vs PROTO but implemented elsewhere).
- Kit archive deferred until the kit record's snapshot design (row-actions/kit.ts header).
- `Out` vocabulary for kit state `Checked out`.

### Matches (brief)
- Strips and segment keys for Models, Kits (core), Locations, Maintenance, T&T, Sales stock; counts printed from `*.segmentCounts` queries on all but Overbookings/Assets.
- Whole-row open with `href`, URL-driven state, Columns ⋯ opt-in with cost hidden by default, always-on checkboxes + BulkBar.
- Reports dialog, Service schedules dialog, Check off cycle, Quick test, Sync, Print bin labels, Move contents all exist as the PROTO describes.

## People: Crew, Clients, Suppliers (/crew, /clients, /suppliers)
Summary: close. One shared renderer (`PeopleList` over `ListPage`), titleMenu `▾` switcher on phone, strips, derived status, pay gating, bulk verbs, row ⋯ all present. Gaps are cell richness, filter words, page ⋯ and the sub line.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| P1 | Crew Status cell | dot-word + muted sub line: `#2341 · asked 2d ago` (Unconfirmed), `back 14 Nov` (On leave), `14 h confirmed` (On a job) | StatusWord only (Cell falls to `row.status`, line-row.tsx:113); `status` fact text unused | missing | medium |
| P2 | Crew Next call | mono `Mon 10 Nov 06:30` + 2nd line `#2341 Gala load-in` | `#2341 · 12 Nov` text (list-views/people.ts:~144 `crewNextLabel`), no time, no call label | different | medium |
| P3 | Crew This week | hours: `14 h` (confirmed hours this week) | `daysThisWeek` as `2 d` (people.ts:~145 `crewWeekLabel`); different unit | different | medium |
| P4 | Crew name cell | initials thumb · name · `Role · skill, skill` | no avatar; sub = `Role · Department` (crewRowOf :~173); skills not printed | different | low |
| P5 | Crew clash flag | amber `clash 14 Nov` | red (`tone: "error"`) (people.ts:~148) | different | low |
| P6 | Crew filters | Status · Type · Role · Department · Tag | Type · Department · Role · Status; no Tag (people.ts:~73-80) | different | low |
| P7 | Crew sub line | `22 on the roster · 6 on a job this week · 148 h confirmed · 96 h approved…` | only "Counts may be incomplete" when truncated (crew-list.tsx:~pageFlow) | missing | medium (S3) |
| P8 | Crew page ⋯ | Planner · Timesheets `4 to approve` · Crew settings · Log time… · Export timesheets… · Import crew (CSV)… · Export this view (CSV) · Columns | Timesheets `· n to approve` · Planner · Crew roles & rates… · Log time… · Export timesheets… (+ Columns) (crew-list.tsx:~70-80); no Import crew, no Export this view | different | low |
| P9 | Crew row ⋯ | Open · Open in planner · Message… · Assign to job… · Resend offer (SMS) · Log time… · Deactivate…/Reactivate | identical set (row-actions/people.ts:49-60) | - | - |
| P10 | Clients main/sub | initials thumb; `Contact · Type · tags` | no avatar; matches sub | different | low |
| P11 | Clients Open jobs | count mono + first job number as link under | job numbers text only `2341, 2350 +1`, no count, not a link (people.ts clientOpenJobsLabel) | different | medium |
| P12 | Clients Outstanding | `$3,200` mono + `due 20 Nov` or red `18d overdue` under it | money only; overdue word is a title-row flag, no due date (people.ts clientFlags) | different | medium |
| P13 | Clients Xero | dot-word `Linked` green / `Not linked` / `Sync error` red | text `Linked` or blank (people.ts:~219 `xero: textFact(c.xeroLinked ? "Linked" : undefined)`); no Not linked / error states; no Xero filter word | different | medium |
| P14 | Clients filters | Type · Xero · Tag | Type only (people.ts `clientFilters`) | missing | low |
| P15 | Clients bulk | Add tag… · **Merge n…** · Export · Archive n | Add tag… · Export · Archive n (row-actions/people.ts:145-148): no Merge in list | missing | medium |
| P16 | Clients page ⋯ | Suppliers · Invoices `n overdue` · Sync contacts from Xero · Import clients (CSV)… · Export this view · Columns | none except Columns (no `pageMenu` in clients-list.tsx) | missing | low |
| P17 | Clients sub line | `10 with open jobs (16 live) · $234,400 quoted · $76,170 outstanding` | `n with open jobs · $ quoted · $ outstanding` (clientSubline) - close (omits "(n live)") | copy | low |
| P18 | Suppliers Due back | mono `Mon 10 Nov` + `in 3d` / red `2d overdue` under | `10 Nov` text; overdue as title-row flag | different | medium |
| P19 | Suppliers On hire now | `12` + `items` | `12 units` | copy | low |
| P20 | Suppliers filters / page ⋯ / row ⋯ | Tag filter; page ⋯ Returns · Clients · Import · Export · Columns; row ⋯ includes Returns (Warehouse) | filters `[]` (people.ts:~316); no page ⋯ but Columns; row ⋯ has no Returns | missing | low |
| P21 | Search placeholders | Crew `Search name, role, skill or email`; Clients `Search client, contact or email` | Crew `…skill or tag`; Clients `…contact or tag` | copy | low |
| P22 | Default segment/sort | Crew status asc ✓; Clients open desc ✓; Suppliers due back asc | Suppliers defaultSort `name:asc` (people.ts:~294) - PROTO sorts by Due back so overdue returns lead | different | medium |

### Accepted deviations (not defects)
- D38: Crew landing page is the list (dashboard dissolved); D39 always-visible ⋯ on desktop and phone; D40 "this week" = next 7 days.
- Rate/Quoted/Outstanding/Spend absent (not blank) without `canSeeCrewPay`/`canSeeJobCost`: crew pay and job-cost rulings (CLAUDE.md "Timesheets: crew pay…", owner 2026-11-24 in ux-build-status).
- `Merge` implemented on the client record, not in the list: slice 3/4 note in CLAUDE.md "People lists and records" (client Merge in `clientMergeWrites`); not stated as a list-level deviation, so P15 is still a gap vs PROTO.

### Matches (brief)
- One shared renderer, `People ▾` phone title switcher (people-list.tsx:36), sticky primary replaced by BulkBar.
- Strips: Crew All/Available this week/On a job/Unconfirmed/Inactive; Clients All/Active jobs/Quoting/Overdue invoices/Archived; Suppliers All/Open orders/Overdue returns/Archived, with server counts.
- Derived crew status (Unconfirmed > On a job > Available), exact-Undo bulk verbs, row ⋯ sets for all three, built-in views (Unconfirmed, Overdue invoices).
- Client/supplier tiles gone, replaced by sub line; Crew columns Name · Status · Next call · This week · Rate /day · Phone; opt-in Email/Type/Department/Tags.
