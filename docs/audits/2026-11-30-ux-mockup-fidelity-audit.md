# UX mockup-fidelity audit

**Date:** 2026-11-30 · **Policy:** [`POLICY.md`](../../POLICY.md) · **Profile:** `WEB`
**Evaluated at:** `main` @ `c0e9baf02` (code) and https://flow.rvlt.app (live, signed in, 1440 and 375 wide)
**Against:** the 25 clickable prototypes listed at the top of
[`docs/designs/ux-unification-2026-10.md`](../designs/ux-unification-2026-10.md) (latest artifact
versions, downloaded 2026-11-30), with every later owner decision, overseer ruling and recorded
deviation in that spec and in [`ux-build-status.md`](../designs/ux-build-status.md) applied first.

> **Headline:** the UX unification built the right *architecture* everywhere (one ListPage, one
> LineRow, one ActionMenu, FormSheet, derived state, exact Undos), and several surfaces are close
> to their mockup: the shell, Home, Schedule, Crew planner, Scan, People lists, Packing/Versions,
> Overview. **The two surfaces the owner cares most about are the furthest off: the job Equipment
> table and the warehouse job table.** Both ship the row primitive but drop most of what the
> mockup puts *on* the row: the columns, the state words, the sub-line and the row ⋯ menu.
> Three record pages (Model, Location, Kit) were never rebuilt at all. The live audit also
> found a layout bug that hides the Equipment Total column at 1440 and a production crash on
> the warehouse Out stage (§1).

Method: each prototype's render functions were read as the contract and compared element by
element against the React code (eight parallel read-only passes; per-surface tables with
`file:line` evidence are in [`2026-11-30-ux-mockup-fidelity/`](./2026-11-30-ux-mockup-fidelity/)).
The job Equipment tab, the Jobs list, the warehouse floor and the warehouse job page were then
checked by eye on the live app against screenshots of the prototypes. Differences the owner
accepted in writing are listed as accepted deviations in each file and are not counted below.

## 1. Live-only findings (not visible from the code alone)

| # | Where | Finding | Severity |
|---|---|---|---|
| L1 | Job › Equipment, desktop 1440 | The context sidebar (Schedule · Location · Team · Activity, ~330 px) sits beside the table, so the 932 px table renders in a 791 px scroll box: **Disc., Total and the row ⋯ column are cut off behind a horizontal scrollbar** at the most common desktop width. The mockup draws a 40 px icon rail there (`.rail`), not the full sidebar. Applies to every tab but Overview. | high |
| L2 | `/warehouse/[projectId]?stage=out` | **Crashes** to "Something went wrong" on every load: `projectContainers:listForProject` returns `Server Error` (request ids `702914f7a75ddf07`, `59a486b72940bbb9`) on job `domxac2xjingtxnf7ksxqxfd`. A bare `Server Error` means a non-`ConvexError` throw; the likeliest candidate is `.unique()` on the global `by_cuid` index for the case asset/bulk-asset lookups (`convex/projectContainers.ts:48-49`), which throws on a duplicated `id` (CLAUDE.md "Always use `createIfMissing`"). Not confirmed: needs the prod log line. | high (bug) |
| L3 | Job page, phone 375 | The job header (title, lone lock glyph on its own row, meta, Documents/Edit/⋯, progress line, `Set status`) takes ~800 px before the tab strip. The mockup is a compact two-line header (`title` / `#2341 · Confirmed · dates · v3 live`, ⋯ top right) so the first lines are visible on load. | high |
| L4 | Jobs list | Default order is start date ascending, so the first screen is 2025 Completed jobs; the mockup is newest first. (Also in the list-pages findings.) | high |

## 2. Fidelity by surface

Counts are gaps after accepted deviations (high / medium / low). "High" = a user notices it: a
missing column, action or region, or a different layout.

| Surface | Prototype | Fidelity | H | M | L | Detail |
|---|---|---|---|---|---|---|
| Job › Equipment | `BdwR4bNbiNMLSvfRAByEwC` | **divergent** | 13 | 9 | 5 | [job-equipment](./2026-11-30-ux-mockup-fidelity/job-equipment.md) |
| Warehouse job page | `Mt8p55xkPkkexVWPC5eaGU` | **divergent on the table** | 15 | 13 | 4 | [warehouse](./2026-11-30-ux-mockup-fidelity/warehouse.md) |
| Warehouse floor + Returning | `6xqFcEZZk49w86p5pAsisA` | mostly (Returning divergent) | 3 | 9 | 12 | [warehouse](./2026-11-30-ux-mockup-fidelity/warehouse.md) |
| Job › Logistics | `E36tnBkGL9obdikUQ5mbXf` | mostly | 3 | 9 | 9 | [job-logistics-finance](./2026-11-30-ux-mockup-fidelity/job-logistics-finance.md) |
| Job › Finance | `7ByfxnbtsgQTJdiwvvo1CY` | mostly | 4 | 8 | 7 | [job-logistics-finance](./2026-11-30-ux-mockup-fidelity/job-logistics-finance.md) |
| Job › Overview + header | `RatKsWfTmDJLJHmn6mb7Zo` | close | 0 | 7 | 11 | [job-overview-tasks-packing](./2026-11-30-ux-mockup-fidelity/job-overview-tasks-packing.md) |
| Job › Tasks & notes | `BrLBitu3c2V4uixLQbXCNE` | mostly | 2 | 8 | 13 | ↑ |
| Job › Packing + Versions | `HSAZTyzfjG2A7sCjUe9wsM` | close | 2 | 2 | 11 | ↑ |
| List pages: shared shell | Jobs + Assets | — | 2 | 4 | 3 | [list-pages](./2026-11-30-ux-mockup-fidelity/list-pages.md) |
| Jobs list | `A7SMPtpTr3aedUDEnuSaxd` | mostly | 4 | 3 | 6 | ↑ |
| Assets registry | `89PDTuMiovgP9i3h4MJ1Tw` | **divergent** | 7 | 7 | 5 | ↑ |
| Gear lists (7) | `D7N5PmXKrkcY2gzZXWeuvc` | mostly | 3 | ~16 | ~22 | ↑ |
| People lists (3) | `LPdsNGb4CRMfS6qk7j7Fsa` | close | 0 | 11 | 10 | ↑ |
| Crew planner + Timesheets | `AKkgWzJ2gVR3dJTWnMB2Ui` | close | 1 | 4 | 5 | [ops-finance-settings-forms](./2026-11-30-ux-mockup-fidelity/ops-finance-settings-forms.md) |
| Scan · Check + T&T | `8Q2HVoRhLbSLz1Q9mCtayX` | close | 0 | 3 | 3 | ↑ |
| Finance hub | `5VnYTVW2pdA5r1qBRvdrom` | mostly | 4 | 5 | 2 | ↑ |
| Settings + Team | `Q3TeWuQPjzvXbAtmUV8Hg8` | mostly | 2 | 4 | 3 | ↑ |
| Forms (create/edit sheets) | `REMbu5TYg5Nx6iJJoPLuGy` | mostly | 1 | 5 | 7 | ↑ |
| App shell (nav, rail, ⌘K, Mira, bell, phone) | `B4JAamBGiX6ypauLucopa2` | close | 0 | 2 | 10 | [home-shell-schedule-wizard](./2026-11-30-ux-mockup-fidelity/home-shell-schedule-wizard.md) |
| Home | `RPnGj7WnaWcknvQ8ShcRkf` | close | 1 | 4 | 3 | ↑ |
| Schedule | `49jbSumcZhVdCU9ZA3nqdm` | mostly | 1 | 3 | 7 | ↑ |
| New job wizard + edit sheet + templates | `GgtKxc5WZP33gXihgFTB9B` | mostly | 2 | 5 | 4 | ↑ |
| Asset detail + sheets | `Rr5rwirCUMRy8gf5G6Vz7s` | mostly (tab bodies divergent) | 3 | 8 | 8 | [records](./2026-11-30-ux-mockup-fidelity/records.md) |
| Model detail | `47miWruJVsednbzrFPij2b` | **not rebuilt** | 5 | 7 | 2 | ↑ |
| People records (client, crew, supplier, order) | `D8UV81TDFpMEeUBxf2apUX` | mostly | ~7 | ~24 | ~11 | ↑ |
| Location record | `PDsjUdku2seVZAWfNC6W61` | **not rebuilt** | 4 | 3 | 0 | ↑ |
| Kit record | ↑ | **not rebuilt** | 3 | 3 | 0 | ↑ |
| Maintenance job · T&T record · Category | ↑ | close | 0 | 8 | 3 | ↑ |

## 3. The gaps that matter most

### 3.1 Job › Equipment (the job's main table)
1. **Toolbar:** no `Find`, no `Filter ▾` (Short · Unpriced · Sub-hire · Optional · Hidden on
   documents · Needs review), no `+ Add` primary and no phone sticky `+ Add line`; only the
   AddBar under the list (`equipment-tab.tsx:1425-1467`, `:1537-1545`).
2. **Category headers** lost the derived subtotal and the `n short` / `n unpriced` /
   `Combined price` pills (`equipment-sections.tsx` `categoryHead`). §7.1 and Phase 2a both name them.
3. **The row carries far less state:** Availability can't print `2 of 10 free` / `30 to sell`;
   no `Group · n`, sale source, `price shown`, sub-hire order pill or `added after lock`; the
   sub-line has no kit pricing, group summary, `SH-0012 · via X · 23% margin`, `accessories n`
   or `price set by hand`.
4. **Row ⋯** has no Duplicate, Serials, Mark optional, Comment, kit price/itemised or sale
   source; sub-hire lines get three items, none of them Confirm order.
5. **Bulk bar and footer:** no `Sub-hire N short`, `Confirm N orders` or Exclude from ROI
   (the builder has it; the tab passes no handler, `equipment-tab.tsx:1490-1500`); the footer is
   Subtotal · Discount · Tax · Total with no line/short/unpriced counts, sub-hire margin or `Breakdown`.
6. **Accessory and kit-member rows** have no included circle, DEFAULT/OPTIONAL tag, `no charge`,
   reason state or ⋯; **Services on documents** is a card below the AddBar, not a pinned section.
7. Plus L1 (Total and ⋯ clipped at 1440) and L3 (phone header).

### 3.2 Warehouse job page (`/warehouse/[projectId]`)
1. **No Status or Asset-tag column.** The table is Item · Case · Qty (`job-table.tsx:10-13`);
   the mockup is Item · Asset tag · case · Qty · **Status**, so the stage word and the red
   `Short n` / `n failed check` / `n missing` / `n damaged` chips never show.
2. **No row ⋯ on any line or accessory row.** `buildWarehouseLineActions` exists but nothing
   calls it, so the phone sheet's `More…` is empty and per-accessory Skip / Move / Pack anyway
   are missing.
3. **No row sub-line** (shelf, serialised/bulk count, check on prep, short + PO due, accessories
   `n of m packed`), no tag range and no per-unit chips under an expanded line.
4. **Stage verbs only after ticking, below the table:** no `Deploy all · n`, `Receive all`,
   `De-prep all`; the phone sticky bar is hidden until something is ticked; Out says `Return`,
   not `Receive`. No `n need you` chip and no `Find`.
5. **Prepped case headers** show no Sealed / Packing / Active words, their ⋯ lacks Seal, Make
   active, Print label, Remove; there is no drag onto a case header. The `Packing into` chips
   became a dropdown inside the scan input (`CaseChips` is built but unused).
6. Plus L2 (the Out stage crashes on a real job).

### 3.3 Cross-cutting (fix once, every list benefits)
- **Exception segments never print red** (`Needs you`, `Needs attention`, `Unconfirmed`…):
  `TabStrip` has the `alert` prop, `ListSegments` never passes it (`list-page-parts.tsx:173`).
- **Phone rows show no status word** on any list: only a qty/money fact reaches the right side
  (`line-row.tsx:264-292`).
- **Row ⋯ menus are trimmed** across Equipment, the warehouse job, Assets, Models, Jobs and
  Packing: the builders exist or are one-liners, the verbs they would call mostly exist.
- **Page heads** miss the mono count and one-line sub line on several lists; the Table / Board /
  Grid words sit in the toolbar, not the head.

### 3.4 Elsewhere (high only)
- **Logistics:** expanded crew rows are read-only (no checkbox, avatar, tags, rate, status
  menu, ⋯, `+ Add crew`); the service crew cell is text with no avatar stack or `3 to offer`;
  the project crew table lost its summary and Offer all / Message / Request availability / Call sheet buttons.
- **Finance tab:** tiles have no totals, dates, margin bar or next-action buttons; a draft
  invoice prints the raw enum `DEPOSIT (draft)` (`finance/invoice-row.tsx:143`); `Invoice ▾`
  is an amber chip, not the primary.
- **Assets registry:** no strip counts, no `Group ▾`, no `Scan to find`, row ⋯ cut to Open /
  Edit / Retire, Grid is the old gallery with no selection.
- **Jobs list:** default sort (L4), row ⋯ lacks Open and Warehouse page, no `Assign PM` bulk,
  no overdue-return flag, `#` column after Job instead of first.
- **Overbookings:** no `Sub-hire n short` primary, no bulk, no Sub-hire column.
- **Tasks & notes:** task ⋯ has no Link / Duplicate / status verbs; Discussion is the old
  `CommentThreadBody`, not the calm thread rendering.
- **Packing:** the Compare sheet body is a table with a toggle and stepper instead of the
  Added / Removed / Changed groups; packed lines have no ⋯.
- **Finance hub:** invoice rows never print overdue days / `$X to go` (`invoiceStatusLine()`
  exists, unused, `src/lib/list-views/finance.ts:301`); no page ⋯ (CSV, Columns, Xero);
  plain `New…` instead of `+ New ▾`.
- **Settings:** no per-section primary or ⋯ slot; 17 sections still on the old card + Save chrome.
- **Timesheets:** only Person and Status filters (no Job, Dates); **Kit sheet** has no Contents picker.
- **Model, Location and Kit records were never rebuilt (§9e, §9n).** The model page still
  opens on a `Details` tab with two hand-built Assets tables and one-click per-row Delete
  (`src/app/(app)/assets/models/[id]/page.tsx:412`); Location is the hero card + sidebar
  (`locations/[id]/page.tsx:401`); Kit is three header buttons on one long page. Only Location
  is logged as a deferral (FEATUREDOCS/08-assets.md:147); Model and Kit are not logged anywhere.
- **Record list tabs** (client Jobs, Quotes & invoices, supplier Orders, maintenance / T&T /
  category lists) render through `RecordRows` (`src/components/people/record-shell.tsx:175-205`):
  no checkboxes, filter words, bulk bar, row ⋯ or footer. Crew Calls / Timesheets /
  Availability tabs are the old card-and-table UI.
- **Asset page tab bodies:** Availability is the legacy month grid, Checks are bordered cards,
  History is not one merged stream (logged deferrals, FEATUREDOCS/08-assets.md:310-318).
- **Home:** Customise has no keyboard path or per-widget ⋯ (logged deferral, FEATUREDOCS/81:48).
- **Schedule Gear view:** no row checkboxes, ⋯ or bulk `Sub-hire n short`.
- **Wizard:** step one is a single column with the calendar always open and Description up
  front; Sub-hire / Custom / Sale / Groups in the What step dead-end in a toast.

## 4. Not defects

Each detail file lists the accepted deviations with citations (D-numbers, owner and overseer
rulings, the 2026-11-04 per-row-button removal, D91 dot-word status, D92 no version chip, D55
side-by-side Finance, the Phase 4 Returning-rows deviation, …). Several deviations are recorded
only in a FEATUREDOC or a code comment, not by the owner (e.g. Equipment's AddBar replacing
`+ Add`, the Compare bridge jump, Discussion reusing the old panel, the Models/Kits archive
deferrals); the detail files flag those as "documented, not owner-accepted" so they can be
ruled on rather than silently kept.

## 5. Caveats

- Code-level passes read the source; "absent" means no code path builds it. The live check
  covered Equipment, Jobs list, floor and warehouse job only, as `Test User` on the
  Two Toned Productions org, with real data (no job was in To pick / Prepped with gear, so the
  warehouse Prepped case headers were judged from code).
- The list-pages and shell/Home/Schedule/wizard passes read the prototype-kit sources (`docs/designs/prototype-kit/examples/`),
  not the downloaded artifact HTML; later artifact-only edits to those surfaces are unchecked.
- Severity is the auditor's call on user impact, not a policy rule.
