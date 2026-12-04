# home-shell-schedule-wizard

Sources compared: spec §6, §6c, §6d, §7c, §9o (docs/designs/ux-unification-2026-10.md); build tracker docs/designs/ux-build-status.md; FEATUREDOCS/10, 11, 81; prototypes shell / home / schedule / wizard-edit-templates (read via the kit split files docs/designs/prototype-kit/examples/{shell,homelive,schedule,wizard}-{body,page}.*).
Prototype claims cite a function or selector in those page.js files. Live claims cite file:line in the worktree. Everything is read-only; nothing was run.

---

## 1. App shell (sidebar, rail, top bar, trail, ⌘K, Mira, bell, phone nav + More)
Summary: close. The one NAV table, 220/72 sidebar and rail, real breadcrumb trail, top-bar Mira word, bell, raised Scan circle and More sheet are all built as drawn. The divergences are in Mira's panel, the phone header's identity line and ⋯, the More sheet's row order, and the palette's row anatomy.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| S1 | Phone header | `phoneheadHtml()`: back chevron + title + a second identity line (`#phonesub`, e.g. "Equipment · Confirmed · 12 – 14 Nov"), then search, Mira, bell and a global `⋯` (`data-act="pagemenu"`) as the only icon buttons | `src/components/layout/top-bar.tsx:40-52`: back chevron + title only, no identity line; no ⋯ in shell chrome (each page supplies its own ⋯ in its own header) | phone / different | medium |
| S2 | Mira header menu | `miraHtml()`: header has `⋯` (New chat, Mira settings, write-access switch) and `✕` | `src/components/mira/mira-panel.tsx:30-39`: only a Trash "Clear conversation" and X; no Mira-settings or write-access entry in the panel | missing | medium |
| S3 | Mira Confirm card | `.mcard`: left-ruled card (warn rule), h4 operation title, dl of Supplier/Items/Dates/For/Estimate, `Confirm` (ink pill) + `Dismiss` word, line "Mira cannot approve this itself. Confirming replays exactly this call as you", a "Write access is off" variant with no button, a `done` state "Confirmed by you · 09:14" with a link, and Confirm "toasts and has Undo" (spec 6d.4) | `mira-panel.tsx:198-209`: bordered paper-2 box, one free-text `summary` line, primary Button + line Button with icons; no args/estimate list, no "cannot approve itself" line, no write-off state, no done state; confirm (`mira-panel.tsx:71-77`) just swaps messages, no toast, no Undo | different / missing / behaviour | medium |
| S4 | Mira transcript | `.mm` rows: initials avatar + "You"/"Mira" + mono time, date separator, tool calls as mono dot lines (`.tool`) | `mira-panel.tsx:174-213`: user text is a bold 12px paragraph, tool calls are collapsed `<details>` with a wrench, no initials/time/dates, replies 12px muted prose | different | low |
| S5 | Bell rows | `bellPop()`: date group headers (Today / Yesterday / 7 Nov), ink unread dot, coloured dot-word type (`dw(x.cls, x.type)`), clock time (08:30 mono), head shows "n unread" + Mark all read | `src/components/layout/notifications.tsx:19-61`: no date headers, red unread dot (`:25`), type is plain `text-ink-2` not a dot-word (`:35`), relative time "3 hours ago" (`:31`), head shows only Mark all read | different | low |
| S6 | More sheet order (plan) | `moreItems()` Plan: Schedule, Finance, Overbookings, Job templates | `src/lib/nav.ts:223-241` (`moreSheetGroups`) walks NAV order, so Plan = Job templates, Overbookings, Finance, Schedule | different | low |
| S7 | More sheet rows | Crew and gear: Crew, Assets, Test & tag, Maintenance, Locations, Returns; People: Clients, Suppliers (Locations is in Crew and gear) | `nav.ts:136-148, 226-240`: Locations sits in People (`moreGroup: "people"`); Crew and gear is Crew, Assets, Returns, **Scan** (extra row from the `warehouse-scan` sub), Test & tag, Maintenance | different / extra | low |
| S8 | More sheet icons | `.moresheet .mi .ic{color:var(--h)}`: module hue on each row icon | `src/components/layout/more-sheet.tsx:81-99`: `BottomSheetItem icon={<Icon/>}` uncoloured (sidebar and rail do carry hue via `nav-tone.ts`) | different | low |
| S9 | More sheet head | `.mu` head taps into an account menu (Theme, Sign out); org switch via the sidebar-equivalent | `more-sheet.tsx:33-68`: head is a link to /account, then inline Organisation ›, Theme words, Sign out rows (all present, different arrangement) | different | low |
| S10 | ⌘K row anatomy | `palRowHtml()`: one line `[mono id 78px] name  muted-sub …  [dot-word status] [mono dates]`; assets and jobs both get a status dot-word; jobs get a mono date range; group head = 12px ink + mono count + `Show all n in X ›` on the same line; dialog 660 wide at top 11vh | `src/components/layout/palette/palette-results.tsx:40-68`: icon + title with the sub on a second line (`block truncate`), status word only for jobs (`:29-31`), no date range, group label is 12px uppercase tracked (`:99`), `Show all` is a row; dialog `sm:max-w-lg` (`command-search.tsx:87`) | different | medium |
| S11 | Sidebar active tint | `.ni.on{background:var(--elev);color:var(--ink)}` (neutral tint; icon keeps hue) | `nav-tone.ts:10-14`: active = `hueSoftBg + hueText` (module-coloured tint and text) | different | low |
| S12 | Mira availability | Mira word always in top bar | `mira-launcher.tsx:24-41`: absent until an admin has configured the org's LLM key (pre-existing posture, flagged in the code comment) | extra / behaviour | low |

### Accepted deviations (not defects)
- Sidebar Crew sub-pages: prototype lists Planner + Timesheets (`NAV` crew subs); live has only Planner, Timesheets is the Crew page's head word. D48 (`src/lib/nav.ts:101-104` comment).
- Test & tag sub "Registry" (prototype) is gone: `/test-and-tag/registry` redirects to the list's All word (D44, `nav.ts:162-163`).
- Phone breakpoint 859 / tablet rail at <=1023 chosen by CSS (D67, D68; `app-sidebar.tsx:59-64`).
- `Home` label, "Projects"->"Jobs", Schedule rename (D66, D7).

### Matches (brief)
- One `NAV` table drives sidebar, rail flyouts, More sheet, breadcrumbs and `@` pages (`nav.ts`); order Home/Jobs/Finance/Schedule | Crew/Assets/Warehouse/Test & tag/Maintenance | More: Clients/Suppliers/Locations/Activity matches `NAV` in shell-page.js.
- Sidebar 220 + rail 72 (`(app)/layout.tsx:49`), "More" overline, ⌘B collapse row, org switcher in the head, user row + Settings at the foot, gated items absent (`useNavItems`), sub-pages under the active module and on a hover `›`.
- Rail: icon + 10.5px label, hover flyout `Open X` + subs, single `More` flyout (`sidebar-rail.tsx`).
- Top bar: real trail with every segment a link and the last in ink (`breadcrumbs.tsx`), `Search or jump to… ⌘K`, `Mira` word, bell with a mono count and no filled badge.
- Org switch toasts with Undo and lands on Home (`use-org-switch.ts`); user menu: Account, My crew profile, Theme words, Shortcuts, Sign out last and red (`user-nav.tsx`).
- ⌘K model (`src/lib/palette/model.ts`): Recent (5), `On #…` group, Actions, 4 rows per group + `Show all n in X ›`, date search, `@` / `/` modes, phone full-screen sheet with Cancel and `@ Pages  / Actions  Scan a tag` chips.
- Mira: 384px panel under the top bar, hairline left edge, no shadow, Esc closes, header names the page it is looking at; full-height sheet on phone.
- Phone: bottom nav Home · Jobs · Scan · Warehouse · More with the raised 50px red Scan circle, gated (no warehouse = no Scan/Warehouse), More sheet 88% / 48px rows / drill-down to `Open X` + sub-pages / live counts / dot-word flags.

---

## 2. Home `/dashboard`
Summary: close. Same widgets, grid, default order, hairline skin, dot-word lines, stat deep links and Undo-everywhere as the v2 prototype. The gaps are Customise's keyboard/⋯ path (a documented deferral), row menus and Recent activity's skin.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| H1 | Customise: keyboard + ⋯ | Title is the drag handle AND focusable (ArrowUp/Down moves, Enter opens ⋯, Delete hides); per-widget `⋯` = Move up/down, Width (Quarter … Full, clamped), Hide from Home (`wmenu`, keydown handler); corner resize with an `n / 12` readout | `src/components/dashboard/dashboard-card.tsx:54-81`: drag handle + a bare `X` Hide button only; no focusable title, no keys, no ⋯, no width presets. FEATUREDOCS/81:48 records "keyboard handle (↑↓ Enter Delete) and the per-widget ⋯ (Move, Width, Hide) ... are deferred follow-ups" | missing | high |
| H2 | Customise strip | `#cust` strip: "Customising Home", hint "Drag a title, or use its ⋯ …", `Add widget ▾`, `Reset layout` | `dashboard-customize-bar.tsx:29-72` + `page.tsx:98-104`: Add widget / Reset layout / Done sit in the page header actions; no strip, no hint line | different | low |
| H3 | Floor + Upcoming row menus | Each floor and upcoming row has a `⋯` (`rowMenuBtn('floor'/'up')`): floor = Open on the floor, Open job, Copy link; upcoming = Open job, Jobs · Booked, Copy link | `widgets/on-the-floor-now-widget.tsx:25-43` and `upcoming-projects-widget.tsx:25-47`: whole row is one link to the job; no ⋯ | missing | medium |
| H4 | On the floor destination | Row opens the floor (`href:U.FLOOR`); job via the menu | `on-the-floor-now-widget.tsx:29`: row opens `/projects/{id}`; there is no path from the row to that job's floor page | different | medium |
| H5 | My tasks ⋯ | `rowTarget('task')`: Open on the job, Due today, Due tomorrow, Mark done | `widgets/my-tasks-widget.tsx:87-88`: Open + Mark done only; no Due today / Due tomorrow | missing | medium |
| H6 | Recent activity skin | `actRow()`: each item a full-width hairline row-link (`.arow`); bold asset/job names; quantities ("Martin MAC Aura PXL ×8"); test and maintenance rows link to the asset / maintenance record; maintenance status as a dot-word; widget count text "scans, tests, maintenance"; columns follow the WIDGET width (c1/c2/c3) | `widgets/recent-activity-widget.tsx:28-115`: borderless paragraphs in a `sm:2 / lg:3` grid keyed to viewport (`:130`); only the project name links (`:47`); test row not linked; maintenance status is coloured text (`text-ok/warn/blue`, `:92-93`) not a dot-word; no quantity; no count in the header | different | medium |
| H7 | Needs attention layout | `.na` is two columns when the widget is >= 6 wide, one when narrower; lines carry a muted detail ("#2341 Hilton gala", "SH-0012 Scene Change", "#2350 vs #2341") | `widgets/needs-attention-widget.tsx:116-120`: always one column; `detail` exists only for some lines (`src/lib/needs-attention.ts:91`, maintenance); blocker / sub-hire / pencilled have none | different | low |
| H8 | Stat sub-copy | Active jobs sub "in flight" | `stat-tile-widgets.tsx:76`: "booked and out" | copy | low |

### Accepted deviations (not defects)
- Overdue returns tile opens `/projects?overdue=1` (prototype: `?seg=out&overdue=1`): Overseer ruling Phase 11 (docs/designs/ux-build-status.md "Phase 11: The overdue tile links to `/projects?overdue=1`"; FEATUREDOCS/81 link table, `dashboard-links.ts:33`).
- Gear deployed -> `/assets/registry?status=CHECKED_OUT`, Crew booked -> `/crew` (not `?seg=deployed` / `?seg=all`): FEATUREDOCS/81 link table (the `on-jobs` segment also counts RESERVED; tiles must survive each list's own parser).
- Customise hidden on phone: D89, accepted 2026-11-21; ⋯ sheet says it is on desktop (`page.tsx:117`).
- Default order / overdue-invoices line / jobs-not-lines tile: D85, D87, D88 accepted.

### Matches (brief)
- Header: greeting + date and org + one red `+ New job`; Warehouse / Add gear / Customise… in ⋯ (`buildHomePageActions`); becomes `Done` while customising; phone sticky `+ New job`.
- Registry kinds, 12-column grid, default order setup -> 4 stats -> My tasks 6 + Needs attention 6 -> floor -> upcoming -> activity (`dashboard-widgets.ts:174-186`); Reset layout; every layout change toasts with Undo.
- Hairline top rule + 13px/600 title + mono count + `View all ›` (`dashboard-card.tsx:39-85`); no card chrome.
- Stat tiles: 32px display figure, label, sub, tooltip target, Gear utilisation meter, overdue in red, jobs with "n items to chase" sub, truncated `n+`.
- My tasks: tick circle + Undo through the existing task write, due text (`2d overdue` / `Today` / date), High as dot-word, 6 of N with count.
- On the floor: two columns, real status word (Out vs On site), soonest due back first, overdue red, calm empty sentence.
- Needs attention: the eleven kinds as dot-word mono-count lines, each deep-linked, overdue line suppressed while its tile is on the board, new overdue-invoices line.
- Setup panel: one merged panel, progress line, destination words, Dismiss with Undo (`setup-panel.tsx:60-71`).
- Phone: one column in saved (y, x) order, stat tiles 2x2.

---

## 3. Schedule `/availability`
Summary: mostly close, and unusually faithful: Jobs / Gear head words, strip, toolbar, held vs pencilled bars, clash / would clash words, Gear free-count grid, real month, bulk Confirm and Move dates through the existing gates, phone day chips. Gaps are the Gear view's row actions and selection, and the richness of the sheets.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| C1 | Gear rows: selection + menu | `renderGear()`: each model row has a checkbox and a `⋯` (`gearmenu`: Open model, Overbookings, Sub-hire n…); bulk bar `Sub-hire n short` (`renderBulk`, `subsel`); phone model cards have checkbox + ⋯ too | `src/components/schedule/gear-grid.tsx:83-96`: label cell is name + stock text only, no checkbox, no ⋯; no bulk bar in Gear (`schedule-page.tsx:91` mounts BulkBar for jobs only); `phone-gear.tsx:55-69`: no checkbox / ⋯. FEATUREDOCS/11 lists bulk `Sub-hire n short` as a built-later follow-up | missing | high |
| C2 | Job sheet facts | `jobSheet()` dl: When (`Wed 12 – Fri 14 Nov · 3 days`), Truck, Client · contact, PM, Value, Gear | `schedule-sheets.tsx:82-103`: When (date only, no weekday/day count), Client (no contact), PM, Gear; no Truck, no Value | missing | medium |
| C3 | Job sheet clash rows | Clash rows are buttons that open the model-day sheet (`data-act="gcell"`); "Would clash if confirmed" is its own section | `schedule-sheets.tsx:48-80`: plain list items (not interactive); would-clash rows are mixed into one `Clashes` list as "would be short" | behaviour / different | medium |
| C4 | Job sheet action order | Open job, `Equipment ›`, `Logistics ›`, then `Confirm…` / `Move dates…` words | `schedule-sheets.tsx:142-161`: Open job, Confirm…, Move dates…, Equipment ›, Logistics › (all as stacked buttons) | different | low |
| C5 | Model-day sheet | Head: category kick, model name, `short 2` dot-word + run range (or `n free`); dl Day / Serviceable (with "n in service" note) / Held / Free; section heads with counts; `Sub-hire requested` rows + "The shortfall stays until the gear arrives"; actions Sub-hire n… / Overbookings › / Open model › | `gear-sheet.tsx:78-120`: title + weekday date, dl Serviceable / Held / Free, headings without counts, no category, no short-run head, no in-service note, no `Sub-hire requested` rows (FEATUREDOCS/11 "Follow-up (not built)") | missing / different | medium |
| C6 | Day sheet | `daySheet()`: Live jobs list AND a `Short` section listing every model short that day (each opens its model-day sheet) | `schedule-sheets.tsx:170-207`: jobs only | missing | low |
| C7 | Page ⋯ | Only my jobs, Overbookings ›, Crew planner ›, **Logistics ›**, Export this range, Copy link | `use-schedule-actions.ts:44-58`: same minus `Logistics ›` | missing | low |
| C8 | Bar text | Week bar prints the date range (`12 – 14 Nov`) + clash word; Month prints `#num` | `jobs-timeline.tsx:105-111`: Week bar prints number + name + clash word (name already in the label column) | different | low |
| C9 | Move dates options | `BYS`: 1 week earlier, 2 / 1 day earlier, 1 / 2 / 3 days later, 1 week later | `src/lib/schedule-move.ts:19-24`: four options (±1 day, ±1 week) | different | low |
| C10 | Gear legend | "Free = serviceable − held by confirmed jobs · pencilled jobs never count until confirmed" | `schedule-page.tsx:151-153`: "Free = serviceable stock minus what held jobs take · amber is what pencilled jobs would take if confirmed" | copy | low |
| C11 | Phone Gear card subline | `renderList()` gear: "12 owned · held 3 · pencilled −2", right side `short 2` or `9 free` | `phone-gear.tsx:62-66`: "12 owned · in service" under the name; held / pencilled not shown (right side word matches) | different | low |

### Accepted deviations (not defects)
- Sub-hire from a short cell opens the Overbookings board's existing prefilled `SubHireShortfallDialog` rather than the prototype's own supplier/qty/window dialog; the cover itself is written on the job's Equipment tab (spec §9o.7 "existing overbooking sub-hire mutation"; FEATUREDOCS/11 Gear view).
- Date-move refusal is opt-in (`lockDates`); other writers can still move deployed dates (build-status "Wave D3 done": `lockDates stays opt-in`).
- Bulk `Sub-hire n short` and the `Sub-hire requested` row are recorded as "not built" follow-ups (ux-build-status.md "Wave D3 found in review"); listed above as gaps because no owner ruling accepts dropping them.
- No desktop Agenda, six-week grid or 3-lane cap (D82, D83).

### Matches (brief)
- Head `Schedule` with `Jobs  Gear` words, red `+ New job`, page ⋯, subline `10 – 16 Nov · 9 jobs · 2 clash` (`schedule-page.tsx:82, 99-109`).
- Strip `All · Confirmed · Pencilled · Clashes` and Gear `All · Short · At risk` with counts.
- Toolbar: `‹ range ›  Today | Week  Month`, search "Search job, client or model", Status / Category / Model / PM filter words, Clear; URL is the state (`use-schedule-url.ts`).
- Jobs timeline: 264px label column (checkbox, `#num name`, `client ● Status · pencilled`, row ⋯), one bar per job, held = raised block, pencilled = dashed + hatched, `clash` red / `would clash` amber words, day headers `Wed 12` + `3 jobs`, weekends faint, today hairline, square edges past the range (`jobs-timeline.tsx`).
- Gear grid: models grouped by category with counts, `12 owned · 1 in service`, free number per day, red `short 2` + `held 10`, amber `pencilled −2`, month shrinks to the number, day header `1 short` (`gear-grid.tsx`).
- Row ⋯ (Open job, Equipment ›, Logistics ›, Confirm…, Move dates…, Copy link), always-on checkboxes + shift range, bulk `Confirm n` / `Move dates n…` through `useConfirmStatusGate` / `useDateMoveGate`, one Undo per batch, named skips (`use-schedule-bulk.ts`, `row-actions/schedule-*.ts`).
- Phone: `Jobs Gear` words, day chips (`Wed 12 · clash` red / `3 jobs`), day cards with status + clash word, bottom-sheet job sheet, sticky `+ New job` replaced by the bulk bar while ticked.
- Empty states ("No jobs match that" + Clear filters; "Nothing booked this week/month").

---

## 4. New job wizard + job edit sheet + templates dialog
Summary: mostly. The architecture is the proposal's (three words, a real draft Enquiry, shared `ProjectFields`, `Start from template ▾`, `Manage templates…` dialog, edit sheet with changed-fields footer and the date-move gate, Undo on every write). The visible divergences are step one's layout and the What step's dead-end for sub-hire / custom / sale.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| W1 | Step one structure | `fieldsHtml()` order: Name · Project code (one row), Client · Contact (one row), Rental dates (a single range field that opens an inline calendar), Project window word, Type · Project manager(s) (one row), Tags; Description, Location, Site contact, Discount behind `Site, description and discount ▾` | `src/components/projects/project-fields.tsx:296-370, 280-292` + `new-job-wizard.tsx:232-238`: one single-column stack; Job block (Name, Code, Client, Contact, Managers, Type, **Description**, Tags) comes first, then the always-open rental calendar + presets + summary card (`:515-545`), then the fold holds only Where + Money | different | high |
| W2 | Project window | `winWord`: "Project window · same as rental · Change" inline; edit opens a small start/end date+time block with a "Reset to rental" word and the soft warnings | `project-fields.tsx:555-595`: an accordion "Job window (same as rental)" containing a second full `RangeCalendar` plus two date/time rows | different | medium |
| W3 | Inline create | New client / New location open inline panels under the field (`newClientHtml`, `newLocHtml`); spec 7c.6 "Goes: QuickCreateClient / QuickCreateLocation dialogs in this flow" | `project-fields.tsx:34-35, 364, 416`: still the `QuickCreateClient` / `QuickCreateLocation` dialogs | different | medium |
| W4 | What step: add kinds | Kind words All / Gear / Kits / Sub-hire / Custom / Sale / Groups all add a line in place (free text offers custom and sub-hire; "Add 'x' as a custom line") | `new-job/step-what.tsx:92-97`: same `EquipmentAddBar`, but `onOpenDialog` just toasts "Add sub-hire, custom and sale items from the job's Equipment tab once it is created"; FEATUREDOCS/10:221-222 records this | missing | high |
| W5 | What step: bulk bar | Selection bar `Sub-hire n short` + `Remove n` (`renderBulk`) | `step-what.tsx:103-107`: `Remove` only (`buildBulkEquipmentActions([], …)`) | missing | medium |
| W6 | What step: grouping + footer | Lines grouped under category header rows with counts (`tr.grp`), flag column (`short n` / `unpriced` / `sub-hire`); a footer line `n lines · Totals $X · priced for N days` (`renderFoot`) | `step-what.tsx:71, 101`: one headless section, no category headers; no totals footer; flags come from `equipmentRowModel` | different / missing | medium |
| W7 | Review content | `stepThree()`: Job row has name, `#code · type · client · contact`, PM **names**, tags; When shows `Thu 12 – Fri 14 Nov · 3 days`, Project window formatted, gear line; Where adds site contact + phone; What shows category count, `n unpriced` and a Hire / Discount % / Total ex GST block; `Starts as ● Quoting ▾` with the "Status moves on from the Overview stepper…" line; a `Creates` row ("Job #2360 as Quoting · 7 lines · 1 manager … Finishes the draft you already have") | `new-job/step-review.tsx:44-77, 107-108`: Managers = "n assigned" (`:49`), no contact, Project window printed as raw `YYYY-MM-DD – YYYY-MM-DD` (`:107`), Where has location + site contact name only, no unpriced count, Starts as = two underlined words (`:64-77`), no `Creates` row | different / missing | medium |
| W8 | Wizard header ⋯ | Page ⋯ with Discard draft… (and, in the prototype only, a link to the edit demo) | `new-job-wizard.tsx:276-290`: Discard draft… only, and only once a draft exists | different | low |
| W9 | Step-one hint | `hintl`: "Next adds gear. You can skip it — Equipment is where gear lives afterwards." | not present (`new-job-wizard.tsx:229-240`) | copy | low |
| W10 | Templates: bulk delete | `tpldelete`: bulk and row Delete both confirm "This removes the template. Jobs already created from it are not affected." then toast + Undo | `row-actions/template.ts:78-82` + `manage-templates-dialog.tsx:171-175`: row `Delete…` confirms, but bulk `Delete n` has no `confirm` and archives immediately (Undo toast only) | behaviour | low |
| W11 | Templates: list | Rows: name, "type · client · used 3×", `n lines`, ⋯; Done in the footer | `manage-templates-dialog.tsx:117-164`: adds Templates / Archived tabs (extra), sub-line is "number · type · client" (no usage), `Edit template…` closes the dialog and navigates to the template record (`?edit=1`) instead of opening the sheet over the dialog (`:99-100`) | extra / different | low |

### Accepted deviations (not defects)
- The edit surface and `New template…` are a centred wide `FormSheet` on desktop and a full-height sheet on phone, not a right-hand sheet: D62 + §9l.3 ("centred wide on desktop, full-height bottom sheet on phone"), `src/components/ui/form-sheet.tsx:1-25`.
- Field labels say "Job code", "Job manager(s)", "Job window", "Contact phone" rather than the prototype's "Project …": D7 (UI says Job) — inferred; the prototype copy predates the vocabulary pass.
- Template picker orders by recent update and shows no usage count (usage isn't stored): FEATUREDOCS/10:236-237.
- Status is not a field in the edit sheet; Save sends only changed fields; date-move gate fires only when the window moved and status >= Confirmed (spec 7c.4, FEATUREDOCS/10:178-203).

### Matches (brief)
- `/projects/new` is three words `Who and when · What n · Review` with Next → Create job, `Create as enquiry` on step one, `Back`, and a quiet "✓ Draft #2360 saved / Draft starts when you name the job" line (`new-job-wizard.tsx:176-185, 269-274`); steps unlock once step one validates.
- Draft Enquiry written at the first valid name and finished by `Create job` (D24); `Discard draft…` confirm; no Site step / helper rail / coaching tip.
- Availability line under the dates: `● n other jobs in these dates`, `Gear not checked yet` / `n lines short` / `All n lines free`, `Availability not checked` with no dates (`availability-line.tsx`); busy-day dots on the calendar; presets 1 day / 2 days / Weekend / 1 week + Clear; soft project-window warning kept.
- `Start from template ▾` is a filter word reading `Template: …`, five recent with line counts, Start from scratch, Manage templates…, New template…; apply + Undo (`start-from-template.tsx`).
- Manage templates dialog: always-on checkboxes with shift range, row ⋯ (Use for a new job, Edit template…, Delete…), bulk Delete n, `/projects/templates` redirect.
- What step reuses the Equipment `AddBar` and rows (qty / price inline, `short n`, `unpriced`, ⋯, checkboxes) — spec 7c.6.
- Review has sections with an `Edit` word each, `Hire · Discount · Total ex GST` without cents, `Starts as` Enquiry / Quoting, "Gear is pencilled, not held, until the job is Confirmed".
- Edit sheet: `?edit=1`, `/projects/[id]/edit` redirects, sections Job · Where · Money, one `Save changes` disabled until dirty, footer names the changed groups, date-move heads-up over the sheet ("Move anyway"), project window carried by the rental offset (D25), pricing-lock hint, Undo toast (`job-edit-sheet.tsx`).
