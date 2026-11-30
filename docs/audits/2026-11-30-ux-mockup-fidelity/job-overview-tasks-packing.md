# job-overview-tasks-packing

Prototypes: job-overview-header.html (P1), job-tasks-notes.html (P2), job-packing-versions.html (P3). Spec §6b, §8c, §7b. Live paths are relative to the repo root; "JH" = src/components/projects/job-header.tsx.

## 1. Job › Overview + page header + tab strip (§6b, Phase 7)
Summary: mostly close. Header, progress line, readiness sentence/list, three facts columns and Recent are built to the calm design; the gaps are in the two money lines' content and verbs, a missing readiness row, and thinner Where/When editing.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Quote line: acceptance facts | `renderMoney`: `$23,880 · v3 accepted Thu 6 Nov · PO 77812` | `overview/quote-card.tsx:97-105` prints only `v3 accepted` (no accepted date, no PO) | missing | medium |
| 2 | Quote line: links | `PDF · New version · Finance ›` (`newversion` link) | `quote-card.tsx:217-226`: `PDF · All revisions · Finance ›`; no `New version` link | different | medium |
| 3 | Drift note wording | `2 lines added since · +$640 · see what changed ›` | `quote-card.tsx:134-137`: `No longer matches v3 · <describeDrift> · see what changed ›` (amber dot) | copy | low |
| 4 | Margin toggle | Money section has a `⋯` (`moneymenu`): `Show margin` / `Open Finance`; margin line `Margin 38% · $9,050` when on | no ⋯ and no margin anywhere on Overview (`overview-tab.tsx:63-86`). FEATUREDOCS/69:204 says margin lives on Equipment/Logistics/Finance only | missing | medium |
| 5 | Invoicing words | `Deposit paid · $5,970 of $23,880`, `$17,910 outstanding · INV-0042 due Thu 20 Nov`, `Nothing invoiced yet · Hilton pays 25% up front`; next line `Balance $17,910 to raise after bump out` or `Draft deposit $x waiting to be issued` | `invoicing-card.tsx:73-99`: `<headline> · $x outstanding · $y invoiced to date · $z paid · $w not yet raised`, next line `Last: INV-0041 deposit issued 6 Nov`; no draft-waiting line, no due date; no `Deposit paid` state (`project-invoicing-state.ts` has none) | different | medium (see accepted deviation: Phase 10 was to add Deposit paid + merge the two derivations; not found delivered) |
| 6 | Invoicing links | `+ Invoice ▾ · Record payment · Finance ›`; `+ Invoice ▾` menu has `Partial balance… (25% default)`, `Remaining balance $17,910`, `Issue & send on Finance` | `invoicing-card.tsx:129-155,175-184`: adds `All invoices` link; menu items have no default-% / amount hints and no `Issue & send on Finance` | different | low |
| 7 | Two payment derivations still live | one derivation | `payment-progress-strip.tsx` still uses `computePaymentProgress` while the Overview uses `deriveInvoicingState` (`invoicing-card.tsx:15`) | different | low |
| 8 | Readiness: paperwork row | `checks()` adds `Risk assessment and PO 77812 on file` / `Paperwork missing` -> Open files | `project-readiness-checks.ts:34-43` `ReadinessCheckId` has no paperwork check | missing | medium |
| 9 | Readiness: all blockers in the lead | `lead = blocks.map(b => b.detail).join(' ')` (every blocker in words) | `job-readiness-verdict.ts:75`: lead names only the first blocker; the rest drop into the rows | different | low |
| 10 | Where column: access note | venue, address + `directions`, **access note**, `Edit` -> venue/address/access/site contact sheet | `overview/context-cards.tsx:60-92`: venue name + address + directions only; no access note; `Edit` opens the whole job edit sheet (`openEdit`) | missing | medium |
| 11 | When column: Edit dates | `Edit dates` opens a dedicated Dates sheet with `Move the services and crew calls with the window` toggle and the confirmed-job availability re-check | `context-cards.tsx:53` `openEdit` (full job edit sheet); services/crew-call move toggle not found anywhere (`grep retime/with the window` = none); `shiftWindowWithRental` only shifts the project window | missing | medium |
| 12 | Who column shape | `Priya Shah · Hilton Sydney · 0412…` on one line, then `PM Jayden +`, `Crew 5 · 3 unconfirmed · Logistics ›`, `Edit` link; PM `+` opens a menu of people | `context-cards.tsx:100-175`: contact, email, client on separate lines; PM `+` toggles an inline `ProjectManagersPanel`; no `Edit` link in Who | different | low |
| 13 | Date format | `Wed 12 – Fri 14 Nov · 3 days` (weekdays) | `src/lib/job-header.ts:193-202` `rentalDatesLabel`: `12 Nov – 14 Nov · 3 days` (no weekday, month repeated) | different | low |
| 14 | Meta line | number · client · dates only (no job type) | `JH:133-141` also prints the job type; the comment on the same function says "Type moved to Edit" | extra | low |
| 15 | Payment strip footer | `Awaiting payment` strip ends with `payment is the confirmation` (spec: "one line of why it exists") | `payment-progress-strip.tsx:57-65` bordered box, three steps, no why-line | missing | low |
| 16 | Set status menu | lists all statuses with a tick on the current one + `Cancel project…` | `JH:99-121` excludes the current status, no tick, `Cancelled` is just another status row | different | low |
| 17 | Lock glyph menu | `Unlock pricing`, `Why is it locked?` | `job-header.ts:148-157`: `Unlock pricing`, `Quotes and invoices` | copy | low |
| 18 | Phone order | phone tab chips sit ABOVE the progress line (`#phonetabs` before `#stepper`) | `[id]/page.tsx:282-306`: header + progress, then tab row | phone | low |

### Accepted deviations (not defects)
- Version chip `v3 · Live ▾` does not exist; version lives in header ⋯ and `V` (D92, ux-unification §12; overseer ruling "no chip", ux-build-status Phase 8).
- No tile strip / no Equipment-Services-Crew-Total tiles on Overview (§6b; ux-build-status "Phase 7: money tiles go").
- Money printed to the cent with `inc GST` (P1 prints whole dollars) – CLAUDE.md "money lines print to the cent, as the stored PDFs do".
- Phase 7 renders exactly what `deriveInvoicingState` says; "Deposit paid" + merging the two derivations were moved to Phase 10 (ux-build-status, "Overseer rulings 2026-11-21, Phase 7"). Row 5 is therefore a known carry-over, but I found no evidence Phase 10 delivered it.
- Status shown as dot+word (`StatusWord`) not a filled pill: P3's header uses the same `dotw` word, so this matches the latest prototypes.
- Operations labelled "Job" / "Out" not "project"/"Deployed" (vocabulary.ts, D2).

### Matches (brief)
- Header: title · status word · lock glyph · meta · `Advance to …` · `Documents ▾` · `Edit` · ⋯ in prototype order; Documents menu order identical (Manifest, Pull slip, Delivery docket, Return sheet | labels | Call sheet, timeline | Finance pointer) (`job-header.ts:63-90`).
- Header ⋯ order (Comments & discussion + blocking count, Warehouse page, Runsheet, Version ▸, Duplicate, Save as template, danger last) (`job-header.ts:118-134`); gated by `project:update/create`.
- Eight-segment progress line, done/current/upcoming colours, sub-label (`Quote · quoted`), phone shows only the current label with Advance full-width below (`ui/detail-header.tsx:117-228`).
- Non-live version strip with `Make vN live` / `Back to live` (`job-version-strip.tsx`); lock is a glyph not a banner; cancelled notice with `Set status ▾` + `Delete job…` (`JH:144-163`).
- Overview column: Readiness verdict headline, lead + one link, 3 rows + `and n more ›`, micro line of clear checks (`readiness-section.tsx`), `Quote`/`Invoicing` side by side, When · Where · Who three columns, Recent (4 lines, `All activity ›`, `Discussion ›`) (`overview-tab.tsx`, `context-cards.tsx:185-219`). Width cap 860.
- Tab strip: Overview · Equipment · Packing n/m · Logistics · Finance · Tasks & notes n/m + overdue badge · Versions n (`job-tabs.ts`, `job-tab-sources.ts`).

---

## 2. Job › Tasks & notes (§8c, Phase 10)
Summary: mostly close for Tasks (grouping, add row, filters, bulk, reorder), Notes and Files; divergent for task row/sheet verbs (no Link / Duplicate / status verbs, thinner due menu) and Discussion (old panel component, not the calm thread rendering).

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Task row ⋯ items | `taskmenu`: Edit · Link a file, service or line… · Duplicate · Move to top · Mark in progress / Back to "To do" · Mark cancelled (Reopen when closed) · Delete | `lib/row-actions/task-row.ts:33-52`: Edit… · Mark done/Reopen · Due ▸ · Delete. No Link, Duplicate, Move to top, In progress, Cancelled | missing | high |
| 2 | Linking a task from the task side | row ⋯ and task sheet `+ Link a file, service or line ▾` | `tasks-notes/task-sheet.tsx:46-55,135` shows a `Linked` list with ✕ only; links are created only from a file row (`file-row.tsx`, `row-actions/file-row.ts:28-31`) or an Equipment line (`equipment-tab.tsx:1502`), via `AttachToTaskDialog` | missing | medium |
| 3 | Link kinds | file · service · equipment line | `lib/task-links.ts:8` `lineItem \| file \| discussion` – no service links; discussion instead | different | medium |
| 4 | Due menu options | Today · Tomorrow · Load in · Show day · Load out · Pick a date… · No date (job-day shortcuts) | `row-actions/task-row.ts:23-31`: Today · Tomorrow · Next week · No date (only when set); add-row chip same (`task-add-row.tsx:34-39`); no pick-a-date, no load-in/show/load-out | different | medium |
| 5 | Due label | `Fri 7 Nov · overdue`, `Today · load in`, `Tomorrow`, weekday names | `task-row.tsx:94-105`: `overdue · 7 Nov` (prefix), plain date, no weekday, no job-day tag, no Today/Tomorrow words | copy | medium |
| 6 | Section heading counts | `TASKS · 5 open · 1 overdue`, `FILES · 6 · 1 without a category`, `DISCUSSION · 2 open · 1 blocking` | `tasks-notes-tab.tsx:28-34,82-100`: bare `Tasks` / `Files` / `Notes` / `Discussion` | missing | medium |
| 7 | List-level ⋯ | `Tasks ⋯`: New task with details… · Select tasks… · Show done · Print task list | none; `Select` is a text button in the toolbar (`tasks-section.tsx:73-77`); no "New task with details" (task sheet is edit-only: `task-sheet.tsx:110` title "Task") | missing | medium |
| 8 | `My tasks across every job ›` link under the list | present | no link (grep `my-tasks` in components = none; route exists `src/lib/nav.ts:151`) | missing | low |
| 9 | Toolbar shape | one text control `Open ▾` (menu) + `Select` + ⋯; search not a permanent field | `tasks-section.tsx:42-80`: four always-visible words `Open Mine Done All` + search box + Select | different | low (spec text also says chips, so either is defensible) |
| 10 | Assignee display | first name, `(crew)` tag, `assign` placeholder; menu grouped `Team` / `Crew on this job`, `· me` marker | `task-row.tsx:71-90`: full name, `crew` tag, `Assign`; flat menu, no groups, no `me` | copy | low |
| 11 | Done / cancelled rows | muted row with `done Fri 6 Nov` / `cancelled` meta, no assignee/due | `task-row.tsx:132-146`: line-through title, still shows assignee + due menus; no done date | different | low |
| 12 | Task row link chip | row meta shows `📎 n`; chips on row per spec | `task-link-chips.tsx` shows up to 3 named chips + `+n` (matches spec text, differs from P2's count glyph) | different | low |
| 13 | Delete confirmation | Delete asks nothing, Undo toast ("Delete asks nothing and offers Undo", §8c) | `task-row.ts:41-49` and `task-sheet.tsx:145-161` confirm with a Dialog, then Undo toast | behaviour | low (ActionMenu rule: danger items confirm; deliberate, documented in code) |
| 14 | Task sheet fields | Details section, Who & when grid, Linked to, History; `Add task` for new | `task-sheet.tsx:113-135`: same fields (title, notes, status, priority, due, assignee, Linked, history in description) | match/different layout | low |
| 15 | Files: drop zone | text controls `Upload`, `Photo` (phone), "or drop files here"; `Show 4 on other tabs ›` collapsed | `files-section.tsx:66-96,120-142`: big dashed drop strip with Upload + Take a photo buttons and type/size copy; `Also on this job` always expanded | different | low |
| 16 | Files: category warning | `Other` category shown amber, "n without a category" in heading | not shown (`file-row.tsx:91-103` category is plain muted text) | missing | low |
| 17 | Files rows | `Attach to a task…` etc. in ⋯; linked task names inline | present (`file-row.tsx:106-108` `Task: …`) | match | - |
| 18 | Notes: placeholders | per-note help text (`What the client needs to know · **bold**…`, parking/access…, …) | `note-card.tsx:106` all three say `Add notes…` | copy | low |
| 19 | Notes: version menu position | `v3 · live ▾` at the right of the Notes heading | `notes-section.tsx:93-106` small row above the cards; hidden when only one version | different | low |
| 20 | Notes: extra toast | no toast (save line is the feedback) | `note-card.tsx:70` `toast.success("Client notes saved")` | extra | low |
| 21 | Discussion rendering | compose box at the TOP (`Start a discussion…` expands), thread rows: avatar + author name + age + `@mentions` + `● Blocking · holds prep`, `n replies ›` expander, `Resolve` / `Block prep` text bits, `Show n resolved ›`, `On line items · n open ›` | `tasks-notes/discussion-section.tsx:36` reuses the Sheet-era `CommentThreadBody` (`collaboration/comment-thread-panel.tsx:171-300,384-422`): bordered red-tinted cards, no author name (only age), buttons `Block` / `Resolve`, composer at the BOTTOM with a full-width `Post`-style button, `Mention` picker + `Blocking` switch, no resolved-folding, hard-coded `text-red-600`/`text-green-700`, "No comments yet. Start a discussion below." empty text | different | high |
| 22 | Phone section nav | sticky `Tasks · Notes · Files · Discussion` CHIP row (active chip filled), sticky `+ Add task` bar | `tasks-notes-tab.tsx:37-47`: plain sticky text buttons, no active state; no sticky `+ Add task` bar (add row is inline) | phone | medium |
| 23 | Desktop two-column breakpoint | two columns at 1440 | `tasks-notes-tab.tsx:79` `xl:grid-cols-2` (>=1280 px) while the context rail also takes width, so it collapses to one column earlier than P2 | different | low |

### Accepted deviations (not defects)
- Discussion reuses `CommentThreadBody` and says so (FEATUREDOCS/50 "Discussion is inline… the SAME CommentThreadBody the Sheet panel uses"): a documented build choice, not an owner ruling; row 21 stays a gap.
- Task links are a bare pointer table `projectTaskLinks` (lineItem/file/discussion), owner-approved 2026-11-24 (ux-build-status schema table, FEATUREDOCS/50 "Task links"); the kind set differing from P2 (no service) is not itself approved.
- Notes "Saved · Sam · date" derived from activity events, no stored `updatedBy` (FEATUREDOCS/50).
- File Remove is a confirmed hard delete with no Undo (FEATUREDOCS/50; Phase 16 ruling "an Undo never deletes a stored file").
- Task writes emit `activityEvents`; crew notes print on call sheet/runsheet (FEATUREDOCS/50) – spec behaviour changes delivered.

### Matches (brief)
- One `Tasks & notes` tab, badge `done/total` + `n overdue`; `?tab=tasks|notes|files|discussion` aliases (`job-tabs.ts:23-42`).
- Tasks grouped Overdue (red) · Today (amber) · Tomorrow · This week · Later · No date, collapsed `Done · n · m cancelled` (`project-task-groups.ts:28-34,84-88`); add row at top with `Due ▾` / `Assign ▾`, ↵ adds (`task-add-row.tsx`).
- Row: completion circle, title, High/Low, `In progress` only when set, one-line description, assignee + due as menus, ⋯ on hover/always; Select mode + `BulkBar` (Assign · Due · Mark done · Delete); drag grip reorder within group (`task-group.tsx`).
- Notes: three cards with audience on the label, save on blur/⌘↵, `Saved · name · date` / `Unsaved`, `n / 5,000`, client Preview, version menu read-only (`note-card.tsx`, `notes-section.tsx`).
- Files: category per file (menu), size, uploader · date, open/download/rename/change category/remove, always-on checkbox + bulk bar (Category · Download · Remove), `All · Documents · Photos`, 50 MB copy, camera button on phone, `Also on this job` read-only list (`files-section.tsx`, `file-row.tsx`).

---

## 3. Job › Packing + Versions tabs, Compare sheet, Make live dialog (§7b, Phase 8)
Summary: close on Packing structure and planning (one `planInto`, drag, bulk, seal, glyph rule), Versions list, Make-live dialog and Save dialog; divergent on the Compare sheet's body, the line ⋯, and filter controls.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Line row ⋯ items | `rowmenu`: Plan into… · Unplan (back from X) · `Move it in the warehouse` (packed) / `Show on Equipment` · `Open the warehouse page`; a packed line still has a ⋯ | `lib/row-actions/packing-line.ts:22-43`: only `Plan into… ▸` and `Unplan`; a packed line, or one in a sealed case, has NO ⋯ (`packing-line-row.tsx:94` empty spacer); no Equipment / warehouse links | missing | high |
| 2 | Compare sheet body | Read-only sheet: side pickers, one-line bridge `$21,910 → $23,880 · +$1,970`, then plain Added / Removed / Changed / Services groups, each row title + detail + signed amount, muted `Packing plan · 2 lines` row, footer `Totals include services`, `Make v2 live`, `Close` | `compare/compare-sheet.tsx:202-263`: boxed money-bridge pill bar with clickable steps (`compare-bridge.tsx`), `All rows / Only changes` toggle, `Change n of m` stepper with n/p keys, a category-grouped Item/Qty/Unit/Line table (`compare-rows.tsx:36-60`); plan changes appear only as "Other plan changes (no money effect): <field names>" (`compare-sheet.tsx:195-197`), not a `Packing plan · n lines` row; no `Totals include services` note | different | high |
| 3 | Filter controls | bare `Category ▾` / `Status ▾` filter WORDS that read their value (`filterWord`), `Clear` | `packing/packing-toolbar.tsx:54-78` bordered `Select` inputs (`min-w-28`); Status options Planned/Packed/Unplanned/Any (P3: Not planned/Planned/Packed) | different | medium |
| 4 | Versions tab header + footer | `Versions n` heading with a ⋯ (`Compare two versions…`, `Quotes and invoices in Finance`, `V` hint) and footer `v3 is live — the warehouse, availability and invoices follow it. Every other version is a draft you can open, edit and make live.` | `versions/versions-tab.tsx:105-132`: list only; no heading, no ⋯, no footer sentence (only a truncation note) | missing | medium |
| 5 | Version row fact line | `44 lines · 36 planned · Jayden Cole · never sent` (by + quote state), diff `vs v2: +2 lines · −1 line · 3 lines changed · services changed · +$1,970` | `lib/versions-tab.ts:61-82`: lines · planned · quote word; no author; diff has no `services changed` | missing | low |
| 6 | Version row title | `v3` then label then `● Live` | `versions-tab.tsx:161-163` title text is `v3 · Live · label` AND a `● Live` word is added (Live printed twice) | copy | low |
| 7 | Live row Compare target | `Compare with v2…` for the live row (previous version) | `versions-tab.tsx:83-87`: live row compares with the viewed/newest draft instead | behaviour | low |
| 8 | Unplanned card | note `Drag a line onto a case, or tick lines and use Plan into…` (desktop), 10-line limit with `Show n more · n left` | `packing/unplanned-card.tsx:32-48`: no hint line; renders ALL rows (sticky, scrolls inside the card); no show-more | missing | low |
| 9 | Empty-case copy | `Drop lines here, or tick lines and use Plan into…` / `Sealed and empty.` | `case-card.tsx:96` `Nothing planned in this case` | copy | low |
| 10 | Footer | left `44 lines · 249 units · 3 packed in the warehouse · n shown (when filtering)`, right `n lines not planned` / `Nothing left to plan` | `packing-tab.tsx:206-208`: left part only, no `n shown`, no right-hand part | missing | low |
| 11 | Case ⋯ items | Rename… · Print case label · Seal/Unseal · Show every line · Delete case… | `row-actions/packing-case.ts:97-110`: superset (adds Move into ▸, Take out of X, `Unpack · lines go unplanned`); labels `Seal · lock the plan, print label`; sealed case hides Rename/Delete (matches D21) | extra | low |
| 12 | Case-delete when packed | blocking dialog `can't be deleted yet` with a warehouse link | `packing-case.ts:81-93`: a confirm whose body says the delete will be refused until unpacked (server refuses) | different | low |
| 13 | Tab ⋯ on phone | tab ⋯ hidden on phone; its items move to the header ⋯ (tab verbs on top) | `packing-toolbar.tsx:36-38,86-88` keeps the tab ⋯ on phone as a bottom sheet; header ⋯ (`job-header.ts:118-134`) has no tab-specific verbs | phone | low |
| 14 | Empty-job state | n/a | `packing-tab.tsx:61-68` `Nothing to plan yet` empty state | extra | low |
| 15 | Add case dialog | segment words `From inventory · Custom · Bulk tub later`, search, `In use · #2350`, name, Packed inside, Description, `Cases are never priced.` | `warehouse/new-container-sheet.tsx` (live sheet reused as spec §7b.3 says): Bulk tub tab disabled, Custom, In use badge, Packed inside, Description; "never priced" copy not found | copy | low |

### Accepted deviations (not defects)
- No `v3 · Live ▾` version chip in the meta line; version menu is in header ⋯ and `V` (D92; overseer ruling Phase 8, ux-build-status).
- Tab-row primary (`+ Add case`, `Save as new version`) is OUTLINE on desktop, red only on phone sticky bar (agreed rule Q7, `job-tab-sources.ts:21-31`; the header's `Advance to …` stays the one red primary).
- Money bridge with clickable jump and the `n`/`p` change stepper kept in Compare (comment cites "overseer Q9" in `compare-sheet.tsx:34-37`; I could not find Q9 recorded in a doc – treat row 2 as partly accepted: the bridge jump yes, the table body unproven).
- "Unplanned" (plan state) not "Loose" (physical state) (overseer ruling, ux-build-status Phase 8).
- Make-live Undo server-checked against the expected live pointer and refuses when any newer make-live exists (overseer ruling; spec §7b.4 only says "restores the previous pointer").
- Seal blocks rename, re-nest and delete as well as plan changes; warehouse not blocked (owner, D21, 2026-11-21).

### Matches (brief)
- Packing layout: sticky dashed Unplanned card left, case cards in two columns right (`packing-board.tsx:53-88`); case header = name mono, kind muted, `· in LX-02`, `n lines · n packed`, header checkbox, `Sealed` word, ⋯ (`case-card.tsx:29-50`); `Show 5 more · 5 left` after 6 lines (`case-card.tsx:12-15,109`).
- Rows 46 px desktop / 64 px phone, checkbox, grip (desktop), title + muted `Category · Kit · …`, `● Packed`, `Planned → LX-04` only on disagreement, `×qty`, nothing priced (`packing-line-row.tsx:53-96`); whole row toggles selection, shift-range.
- One write `planInto` shared by drag, bulk `Plan n into… ▾` + `Unplan n`, row ⋯; BulkBar on phone replaces `Add case` sticky bar (`packing-tab.tsx:210-224`); sealed drop refused with a toast.
- Tab ⋯: Print all case labels, Manifest, Select the unplanned, Show every / fewer lines, Open the warehouse page (`packing-tab.tsx:144-157`); search + empty sentences `No lines match that` / `Every line has a case`.
- Versions tab: mono date, title, `● Live` / `● Viewing`, fact line, diff line `vs vN: …`, right-aligned mono total, row click opens, row ⋯ order Open · Make vN live… · Compare with vN… · Rename… · Save a copy… · Delete… (red, last, never on live) (`versions-tab.tsx`, `row-actions/version-row.ts:50-86`); phone rows 64 px, sticky `Save as new version`.
- Make live dialog: Warehouse / Availability / Invoices rows (counts-only, fail-open), "vN stays saved — nothing is deleted. This sends nothing to the client.", conflict list after confirm, Undo only without conflicts (`make-live-dialog.tsx`, `lib/versions-tab.ts:100-127`).
- Compare: right sheet (92 % bottom sheet on phone), side pickers `v2 ▾ → v3 · Live ▾`, `Make vN live` + `Close` footer (`compare-sheet.tsx:56-83,244-260`). Save dialog: optional name, "full copy: lines, cases and the packing plan; the live version does not change" (`version-dialogs.tsx:122-134`); Rename copy matches.
