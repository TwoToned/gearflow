# job-logistics-finance

Sources: prototypes `job-logistics.html`, `job-finance.html`; spec `docs/designs/ux-unification-2026-10.md` §8 + §8b (incl. the 2026-11-04 notes, D55, D56, §5.5 AddBar); `FEATUREDOCS/84-job-logistics.md` (builder's own "not built" list). Live paths are relative to `src/`.

## Job › Logistics tab

Summary: mostly. The shell (facts strip, lane words, day-grouped timeline, bulk bar, footer, phone day mode, dates sheet, service sheet) is built. The service row and especially the expanded crew rows are much thinner than the prototype, and the project-crew table became a separate "By person" view.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|------|-----------|------------------|------|----------|
| L1 | Expanded crew rows under a service | Each crew child: checkbox, avatar, name, `preferred` tag, `Booked: #2338…` / `Pencilled: …` tag, phase + window, status pill that is a menu, `$450/day` rate, ⋯ (Edit assignment, Send/Resend offer, Download .ics, Status ▸, Remove from this job). Beneath: `+ Add crew · 1 needed`, `Request availability`, `Message these crew` (`crewChildRows`, `amenu`) | Child rows are read-only: name, status word and a bare cost number. No checkbox, no menu, no tags, no Add crew row (`logistics/service-rows.ts:90` `crewChild`; `ui/line-row.tsx:140` `ChildActions` returns null for non-accessory; `ui/line-row.tsx:158`). FEATUREDOCS/84 lists "Crew rows with checkboxes under a service" as "Not built". Crew verbs only exist under By person | missing | high |
| L2 | Crew cell on the service row | Role tag (coloured), avatar stack ringed by status (4 + `+n`), `3 of 4 · 1 needed`, amber `3 to offer` tag (`crewCell`) | Text only: `Rigger · 3 of 4 · Tue short`. `n needed` moved to a red flag by the title; no avatars, no `to offer` (`service-rows.ts:57,133-160`). Avatars exist only on the phone card (`day-mode.tsx:49`) | different | high |
| L3 | Service row columns | `[☐] When \| Service \| Crew \| Charge \| ⋯` (When is the first column, 118px mono) | `[☐] Item \| When \| Crew \| On quote \| (Cost \| Margin) \| Status \| ⋯` — title column first, When second (`service-rows.ts:19-33`, `ui/line-row.tsx:201-222`) | different | medium |
| L4 | Status | Service status is a pill-menu in the Service cell (`statusPill`, `statusmenu`) and in each crew row | Static dot-word in its own Status column; set only via row ⋯ › Set status ▸ (`service-rows.ts:149`, `serviceStatusValue`). Builder doc: "Status is a row ⋯ item (not a pill menu)" (FEATUREDOCS/84). Crew status likewise static everywhere | different | medium |
| L5 | Cost / margin cells | Under the Charge cell: `$600` then `cost $380 · 37%` (margin % red if negative) and `on quote` / `internal` micro-label | Separate `Cost` and `Margin` columns (money, no %), no `on quote` micro-label; `internal` replaces the amount (`service-rows.ts:19-30,75-80`). Crew child shows its cost under the **On quote** header (`service-rows.ts:90-94`), and prints `$450` with no `/day` (proto `$450/day`) | different | medium |
| L6 | Column header | `Charge` | `On quote` (`service-rows.ts:22`) | copy | low |
| L7 | Notes on the row | Service note printed under the title (ellipsis, 560px) | Subtitle is only the where-line; `notes` never shown on desktop rows (`service-rows.ts:149-160`); phone card does show it (`day-mode.tsx:~118`) | missing | medium |
| L8 | Where line | pin icon + address, **directions icon link**, truck glyph + vehicle · trips; client rows: `Our warehouse · counter`, person icon + name + mono phone, vehicle | One plain muted string `address · drop 07:00 · Van 2 · 2 trips`; no icons, no directions link on desktop (`service-rows.ts:43-52`). Client row prints address, not `Our warehouse · counter`, and omits phone | different | medium |
| L9 | Type glyph | 🚚 ⬇ ⬆ ⛑ 🔧 🏬 glyph before every title | None. Type shows only as a muted `· Labour` tag when the title differs (`service-rows.ts:typeTag`) | missing | low |
| L10 | When cell truck time | `07:00 – 08:30` mono plus blue micro-line `🚚 drop 07:00` / `🏬 client collects 10:00` | Truck time folded into the where-line string; When prints only the window (`logistics-model.ts:222-236`, `service-rows.ts:46`) | different | low |
| L11 | Day header | Day pill + long date (`Tuesday 11 November · load in`), `n services · n crew · n needed`, **day charge total**, and a **`+` to add a service on that day** | `Tue 11 Nov · load in`, `n services · n crew`, `n needed`; no charge, no per-day Add (`logistics/timeline.tsx:23-48`). "no money" is stated in FEATUREDOCS/84 | different | medium |
| L12 | Project crew table | Always shown under the timeline as "Project crew": summary `n on the job · n confirmed · est. labour $X`; buttons `Offer all · n`, `Message crew`, `Request availability`, `Call sheet`; columns Name (preferred / no email tags) · Role · Service · When · Availability · Rate (`$/day`, `override`) · Status pill menu · ⋯; PM row `★ PM · salary`; phase group headers with counts | Not a section: a **view switch** `Timeline \| By person` (`lane-bar.tsx:55-66`). Columns Name+tags · Service · When · Est. cost · Status (`people-view.tsx:32-37`); Role is a tag, Availability becomes a red/amber flag word, no rate-per unit, no override label, no summary line, no header buttons (they live in the page ⋯), PM is a "Project managers" group | different | high |
| L13 | Crew row ⋯ menu (By person) | Edit assignment · Send/Resend offer · Download .ics · Status ▸ (7 values) · Remove from this job (danger, Undo) | Edit assignment · Send offer (PENDING only, no Resend) · **Message** (extra) · Download .ics · Set status ▸ · Remove (confirm dialog; no Undo) (`lib/row-actions/crew.ts`) | different | low |
| L14 | Service row ⋯ menu | Edit · Pick/Add crew · Request availability · Message these crew · Status list inline · Duplicate · Move to another day… · Delete | Edit · Pick crew · Send N offers · Move to ▸ · Set status ▸ · Delete (confirm). **Missing: Request availability, Message these crew, Duplicate** (`lib/row-actions/service.ts`) | missing | medium |
| L15 | Search | `Find a service or person` box in the toolbar | None in the toolbar (`lane-bar.tsx`) | missing | medium |
| L16 | Page ⋯ | Show/Hide cost · Generate missing · Import · Project timeline PDF · Runsheet · Expand all · Collapse all | Edit dates · Offer all · Message crew · Request availability · Generate/Regenerate · Import · Call sheet · Print runsheet · Show/Hide cost. No Expand/Collapse all; timeline PDF only in header Documents (`lib/row-actions/logistics-page.ts:90`) | different | low |
| L17 | Add entry point | `+ Add service ▾` menu grouped We move it / Client moves it / On site, then Templates, Generate, Import | AddBar chips Delivery · Pickup · Call · Client pick up · Client drop off · Labour · Misc + search (`add-service-bar.tsx`) | different (see accepted) | low |
| L18 | Facts strip | `Wed 12 – Fri 14 Nov` + `3 days` sub; Load in `Tue 11 Nov · 08:00` | `12 Nov – 14 Nov`, no weekday, no `3 days` (`facts.tsx:68-70`, `dayShortLabel`) | copy | low |
| L19 | Phone day mode | Heading `Tuesday 11 November · n services` under chips; crew list sub-line `service · role · $rate`; crew status pill menu; `Offer all · n`; footer row `Call sheet · Message crew` | No day heading; `DayCrew` sub-line is service + time only, static status word, no Offer all, no Call sheet / Message row (reachable only from the ⋯ in the lane bar) (`day-mode.tsx:155-185`) | phone | medium |
| L20 | Phone crew rows | Crew-for-the-day rows tappable status menu | Read-only (`day-mode.tsx:171`) | phone | low |
| L21 | Extra | n/a | Two views (`Timeline`/`By person`), `Show all` held-only banner, sub-hire transport stop rows (spec Phase 5 asks for sub-hire transport rows) | extra | low |

### Accepted deviations (not defects)
- AddBar instead of `+ Add service ▾`: spec §5.5 explicitly lists Logistics chips ("Delivery · Pickup · Call · Labour · Misc") and says AddBar "Replaces `Add ▾`"; the two client chips are an addition on top (`ux-unification` §5.5; FEATUREDOCS/84).
- No per-row primary action button (`Pick 1 crew` / `Send 2 offers` / `Confirm`): removed by the 2026-11-04 note in §8; bulk bar carries them (`Pick crew · N short`, `Send N offers`, `Confirm N`, `Set status…`, `Delete`) and matches (`row-actions/service.ts:serviceBulkActions`).
- Always-on checkboxes on service rows and phone cards: per the same 2026-11-04 note.
- Six-column / Where folded under the service: §8 "Narrower desktops" note (proto already reflects it).
- Footer `On quote · Cost · Margin` once: spec §8 "Footer" (live `FooterTotals`, `service-rows.ts:logisticsTotalLines`).
- Cost and margin hidden by default behind `Show cost & margin`, absent when the server withheld them: owner ruling 2026-11-24 (CLAUDE.md job-cost line; ux-build-status line 151).

### Matches (brief)
- Facts strip with five facts, each opening an editor (dates sheet with linked re-timing, site contact sheet).
- Lane words All · Transport · Site · Labour · Needs crew with active underline; `needs you` line reads `n short of crew · n to offer · n unanswered`; `Crew sorted` otherwise.
- Date-grouped timeline with one row per service, `n needed` in red, client pick up/drop off as services.
- Bulk bar verbs and labels; footer totals; delete confirm with crew-call warning.
- Pick crew sheet: preferred → available → pencilled → booked, role filter on by default, `Request availability instead`.
- Service sheet: When / Where / Crew / Money / Notes, client pick up "Who collects", pricing lock, `use $X`.
- Phone: day chips with red short count, cards with 18px mono call time, Directions link, crew avatars ringed by status, sticky Add above bottom nav replaced by bulk bar when ticking.

---

## Job › Finance tab

Summary: mostly. Structure follows §8b (tiles, notices, Quotes/Invoices words-switch per D55, Financials, Xero line), but the tiles are bare text with no totals or actions, quote and invoice rows lack several facts, and the invoice row shows a raw enum for drafts.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|------|-----------|------------------|------|----------|
| F1 | Quote tile | `Quote · v3`, big frozen total inc GST, status pill, `6 Nov · PO 77812` (accepted) or `valid until … · N days`, and the next action (`Send quote v4` / `Mark accepted` / `Create quote v4`) | `v3 · Accepted` as headline; no total, no accepted date/ref, validity only `valid 12 days more`, no action button (`lib/finance-position.ts:33-42`; `finance/position-tiles.tsx:63-72` renders label/headline/detail only). Component comment: "The verbs stay in the strips" | different | high |
| F2 | Invoiced tile | Big `$6,567 of $26,268`, state pill, `$19,701 not yet raised · 1 draft`, `Invoice ▾` button | Headline is the state word (`Deposit paid`); amounts in the muted detail; no draft count; no `Invoice ▾` on the tile (`finance-position.ts:44-50`) | different | medium |
| F3 | Paid tile | `$6,567 of $6,567 issued`, outstanding pill, `INV-0041 due 20 Nov` / `3 days overdue`, `Record payment` button | `$x of $y` headline, `n invoice overdue · $ outstanding` detail; no invoice number or due date; no button (`finance-position.ts:52-60`) | different | medium |
| F4 | Margin tile | Big `%`, coloured by threshold (red under 20, amber under 40), progress bar, `$rev revenue · $costs costs` | `$margin` headline, `n% of $rev`; no bar, no colour, no costs (`finance-position.ts:76`). (The bar exists only inside Financials: `financial-summary.tsx:49`) | different | medium |
| F5 | Quote row facts | `v3`, pill, `Live` tag, label, frozen total **right-aligned**, then `sent 4 Nov to Priya Shah · accepted 6 Nov · ref PO 77812 · valid until… N days left`; `never sent` for drafts | Word, `v3`, Live badge, label, total (inline, left), `sent <date>`, validity. **No `to <contact>`, no accepted date, no reference** anywhere on the row (`project-quote-rail.tsx:898-935`) | missing | high |
| F6 | Quote row menu | View this revision · Compare with the job now · Rename · (held) Mark accepted, Chase, Mark declined…, Recall… · (accepted) Raise an invoice from vN · Download PDF / Preview draft · Delete draft | View · Send… (open draft only) · Rename version · (held) Mark accepted, Chase, `Declined`, Recall · Delete permanently (owner, recalled only). **Missing: Compare with the job now (as a menu verb), Raise an invoice from vN, Delete draft for a never-sent draft**; `Declined` lacks `Mark … …` wording (`lib/row-actions/quote-row.ts`). Document is a separate row button, not a menu item | missing | medium |
| F7 | Quotes strip header | Overline `Quotes` + hint "Sending freezes pricing at that revision… Flow generates the PDF; it does not email the client." + one button | Overline `Quote` (singular), no hint; button `Send quote vN` / `Create quote vN+1` (`project-quote-rail.tsx:422`) | copy | low |
| F8 | Invoice row: kind | `Deposit 25%` tag; draft titled `Deposit (draft)` | Draft shows the **raw enum** `DEPOSIT (draft)` (`finance/invoice-row.tsx:143`); numbered invoices carry no kind/% tag | different | high |
| F9 | Invoice row: dates | Draft: `from quote v3 · not numbered until issued`; overdue: `issued 6 Nov · due 20 Nov · 3 days overdue`; paid; part-paid `$x to go` | Draft: nothing; overdue: only `3 days overdue` (no due date) (`lib/invoice-pill.ts:invoiceDatesLine`); part-paid prints `Balance $x` | copy | medium |
| F10 | Invoice row: Xero chip | `Xero ✓` / `not in Xero` / `Xero failed` | `Synced to Xero` badge or `Xero push failed`; no `not in Xero` state (`invoice-row.tsx:InvoiceXeroSyncBadge`) | copy | low |
| F11 | Invoice row: total | Mono, right-aligned (`margin-left:auto`), credit shown `−$` | Inline after the number, left-flowing, wraps with other facts (`invoice-row.tsx:144`) | different | low |
| F12 | Invoice row menu | Draft: Issue…, Preview, Delete draft · Issued: Record payment…, Download PDF, Copy payment details for email, Push/Update in Xero, Credit note…, Void… · Void: Download PDF, Delete permanently | Draft: Issue…, Delete draft · Issued: Credit note…, Void invoice · Void: Delete permanently (`lib/row-actions/invoice-row.ts`). Record payment / Push to Xero are row buttons instead; **no Copy payment details for email**. (Spec text lists only credit note / void / delete draft for the ⋯.) | different | low |
| F13 | Delete draft Undo | Spec: "delete draft with a confirm and Undo" | Confirm exists; toast `Draft deleted` has no Undo (`project-invoice-ledger.tsx:~188`) | behaviour | low |
| F14 | `Invoice ▾` | Primary button in Invoices header (and tile, and a **phone sticky `+ Invoice ▾` bar**); header hint `Not yet fully invoiced · $19,701 of $26,268 still to raise · Hilton's partials default to 25% · Payment terms Net 14`; menu items carry hints (`defaults to 25%`, `$19,701`) | An amber pill chip `Not yet fully invoiced  Invoice ▾` above the list; items `Partial balance…` / `Remaining balance` with no hints; no amounts, no client default, no terms; **no phone sticky bar** (`finance/project-invoice-ledger.tsx:160-172,317-348`; `JOB_TAB_PRIMARY` has no `finance` entry, `job-tab-sources.ts:37`) | different | high |
| F15 | Row containers (calm pass) | No card boxes; hairline rows, ⋯ on hover | Each quote and invoice is a bordered rounded box (`project-quote-rail.tsx:775`, `invoice-row.tsx:116`) | different | low |
| F16 | Quotes/Invoices layout | Two cards side by side (`fgrid`) | One strip at a time via words-switch (D55, accepted). Not a gap | n/a | - |
| F17 | Financials: Revenue column | Equipment · Sale items · Services · **Sub-hire charged on** · Subtotal · Discounts · `GST 10%` · **Total inc GST** (as a row, bold) | Equipment · Sale items · Services · Subtotal · `Discount (x%)` · `Tax (10%)`; **no Sub-hire charged on row**; Total moved above as a large figure (`financial-summary.tsx:144-166,236-245`) | different | medium |
| F18 | Financials: Costs column | Services & labour · Sub-hire (confirmed orders) · Maintenance · Sale COGS · Total costs, then **`Margin · ex GST $ · %`** line in the column | `Services` and `Labour` split, `Labour revenue` memo, `Sub-Hires`, Sale COGS, Total costs, Maintenance as a memo "not in margin"; margin is a bar + `Margin: $ ex GST` above the columns (`financial-summary.tsx:100-142,246-258`) | different | medium |
| F19 | Groups-priced note | `3 of 4 groups priced · one group is unpriced and counts as $0` + `Draft sub-hire orders book revenue but no cost until confirmed`; `Show group pricing` lists every group with an `Unpriced` pill | `3/4 groups priced` amber; `Show group pricing` lists only priced groups, never the unpriced one; no sub-hire draft note (`financial-summary.tsx:253-262,169-195`; `job-tab-slots.tsx:55-58` filters to priced) | different | medium |
| F20 | Financials heading | Sub-heading `Billed as 3 d [edited] change · GST 10% from org settings · client tax exempt`; `Pricing locked` pill + `Show group pricing` button in the header | `Billed as … change` row in sub-heading (matches); no GST-source / tax-exempt text; no lock pill in the card; `Show group pricing` is a quiet link at the bottom | copy | low |
| F21 | Quote/Invoice section extras | Quote card note "This job can't be confirmed until a revision is marked accepted"; quote lineage `no invoices from this revision yet` | Lineage present for 0 invoices (`No invoices issued from v3.`); accept-gate copy handled by `UnacceptedLiveQuoteNotice` (`project-quote-rail.tsx:619`) | copy | low |
| F22 | Money phase strip | Not drawn in the Finance prototype | `PaymentProgressStrip` renders under the job header only at `AWAITING_PAYMENT` (`payment-progress-strip.tsx`), not on the tab | extra | low |

### Accepted deviations (not defects)
- Quotes / Invoices as a words-switch with one strip each instead of two side-by-side cards: **D55** (accepted 2026-11-24).
- `Send` / `Mark accepted` / `Issue` are not row buttons, they live in the row ⋯; quotes and invoices get no selection checkboxes: §8b note "Row verbs live in the row menu" (2026-11-04). Page-level `Send quote vN` / `Create quote vN+1` / `Invoice ▾` were meant to stay, which is why F1/F14 are not waived.
- Overdue outranks Part paid in the invoice status word: **D56** (accepted 2026-11-24); `invoicePillState` does this.
- `Chase` is copy-only follow-up text, Flow never emails the client: **D54**; matches the prototype's `Chase · copy a follow-up`.
- Margin, costs and the P&L absent (not zero) without job cost: owner ruling 2026-11-24 (CLAUDE.md "Two money lines").
- Stored-bytes quote/invoice documents (`Document` / `Preview draft` / `Document missing — generate` rather than a re-render): CLAUDE.md finance-document rules (#987).
- Credit note dialog exists (was a prototype goal).

### Matches (brief)
- Four-tile position strip at the top (2 x 2 on phone), margin tile absent without job cost.
- Stale-pricing notice with `Recalculate`; drift notice `This job no longer matches vN … See what changed`.
- Quote statuses as human words (Draft · Sent · Accepted · Declined · Expired · Recalled · Superseded), `Live` tag, label, validity with warn inside 7 days and red when expired, `Show n earlier revisions`, invoice lineage line.
- Invoice status word folds payment (Draft · Issued · Overdue · Part paid · Paid · Void · Credit); payments listed under the row with `Void`; `Record payment` and `Push to Xero` on the row; credit note, void, delete-draft present.
- Xero as one line: tenant, `n synced · n to push · n failed`, `Check payments now`, Settings.
- Billing period line with `change`; Revenue / Costs in two columns; one margin ex GST.
- Dialogs (send, accept, recall/decline with reasons, partial, issue, record payment, void, credit note, billing period) all exist under `finance/`.
