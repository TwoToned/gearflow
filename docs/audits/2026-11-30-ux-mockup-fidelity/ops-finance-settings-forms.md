# ops-finance-settings-forms

Sources read: spec §9h-§9l + D46-D64 in docs/designs/ux-unification-2026-10.md; docs/designs/ux-build-status.md; prototype kit planner/scan/finance/settings/forms `-page.js` + `-body.html` (same file the downloaded artifacts are built from). Live paths are relative to the repo worktree. Not audited: the job edit sheet / `ProjectFields` (belongs to the wizard-edit-templates group; §9l says the job row is "not rebuilt here"), and the prototype's Forms *gallery page* (a design-review device with no live counterpart).

## 1. Crew planner + Timesheets (§9h, Phase 15)
Summary: close. Grid, Needs crew, strip, bulk verbs, footer, phone day mode and the timesheet columns all match; the gaps are missing filters/sorts on Timesheets, the roles-sheet row layout, and a few menu/sheet details.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Timesheets filters | Filter words `Person · Job · Status · Dates ▾` (Dates: This week / Last week / Last 30 days), `tsMatch` in planner-page.js | Only `Person` and `Status` (`src/lib/list-views/timesheets.ts:39-44` `filters: ["status","person"]`, `:58-73`). No Job filter, no Dates filter | missing | high |
| 2 | Timesheets sort keys | Sortable headers Person, Job, Date, Hours, Total, Status (`sortHead(...)`) | `sorts: ["crewMember","date","totalHours","status"]` (`timesheets.ts:42`); Job and Total are not sortable; `columns` `job` has no `sortKey` (`:80`) | missing | medium |
| 3 | Time-entry edit sheet footer | Footer carries a ghost red `Delete entry` (hidden for Exported) next to Cancel / Save (`tsForm`) | `time-entry-sheet.tsx:73-76`: Cancel + Save only; Delete lives only in the row ⋯ | missing | medium |
| 4 | Log time shape | One sheet: tick people list + Job/Date/Start/End/Break/Description/Notes together (`tsForm` with `n`) | Two steps: pick people (search, tick all, `Next`) then fields (`log-time-sheet.tsx:55-119`) | different | medium |
| 5 | Roles & rates sheet rows | Row = colour dot · name with `Department · N people` under it · Rate type column · Cost · Charge · `/day` unit column, header row `Role / Rate type / Cost / Charge` (`rolesDialog`) | Row = dot · name with `Department · Rate type` under it · stacked cost over charge, one `Cost / charge` header (`roles/crew-roles-sheet.tsx:41-57,138-142`). No people count, no unit (`/day`, `/h`) | different | medium |
| 6 | Planner page ⋯ | `Crew list`, `Crew roles & rates…`, plus `Export this week / Print` (planner), `Columns`, `Export all…` (timesheets) | Planner ⋯ has only Crew list + Roles (`crew-workspace.tsx:55-59`); no Export this week / Print (deferred per ux-build-status.md:231). Timesheets ⋯ adds Export all + Columns (ok) | missing | low |
| 7 | Time-entry menu copy | `Edit entry…`, `Delete entry…` (with ellipsis) | `Edit entry`, `Delete entry` (`src/lib/row-actions/time-entry.ts:50,56`) | copy | low |
| 8 | Totals location | Footer: `43 entries · 1-25  Totals · 361h · $16,962  ‹ 1/2 ›` in ONE footer line | Pager footer is the ListPage footer; `Totals · …` is a separate right-aligned line below it (`timesheets-list.tsx:228-236,TotalsLine`) | different | low |
| 9 | Rate header | `Rate` | `Rate (pay)` (`timesheets.ts:83`) | copy | low |
| 10 | Accepted status colour | Accepted = `ok` dot-word | Colour deferred (ux-build-status.md:231, `status-colors.ts`) | different | low |

### Accepted deviations (not defects)
- `Export this week` / `Print` and the Accepted colour are explicitly deferred (docs/designs/ux-build-status.md:231).
- Planner offer sheet has an extra `Call covers` span radio group (`offer-call-sheet.tsx:157`) and the offer/entry/roles/query surfaces are Sheets/Dialogs per §9h.7 rather than the prototype's single dialog skin.
- Role edit form has an extra `Description` field (`roles/role-editor.tsx:100`).

### Matches (brief)
- Head `Crew` + `Planner / Timesheets` words, primary `Offer call` / `Log time` (`crew-planner.tsx`, `timesheets-list.tsx:primary`), page ⋯ with Crew list + Crew roles & rates… (D48), `?sheet=roles` deep link.
- Strip All · Needs crew · Unconfirmed · Mine with counts and red Needs crew; week ‹ › Today; search placeholder identical; Role/Skill/Job/Availability filter words (`planner-toolbar.tsx`).
- Grid: 196 px person column, 7 day columns, 92 px `Hours` (planned / logged), call block with tick, job link to Logistics, role, mono times, status word with age (stale amber), hover ⋯, empty cell Unavailable (hatched) / Pencilled / Preferred / `+` on hover (`planner-grid.tsx`).
- Needs crew list columns Job · Call · Times · Needs · Free to offer · ⋯, day group headers (`needs-crew-list.tsx:136-155`); bulk Offer n / Confirm n / Offer to suggested n / Cancel n; footer sentence with red declined; empty states.
- Phone: day chips, Needs crew / Booked / Free / Unavailable sections, sticky primary replaced by BulkBar (`crew-planner.tsx StickyPrimary`).
- Timesheets: strip Submitted · Approved · Queried · All; columns person(role) · job (+description, query reason) · date (+times, break) · hours · rate · total · status; Approved by / Notes opt-in; row ⋯ Edit · Submit · Approve · Query… · Open crew member · Delete (red, confirm); Exported rows have no ⋯; bulk Approve n · Submit n · Query… · Export; `Views ▾`; pay columns manager-only; `incl.` for shared day rate.

## 2. Scan - Check + Test & tag (§9i, Phase 16)
Summary: close. Structure, states, split primary with blocker line, Last scans, Undo, hotkeys and the T&T inline form all follow the prototype; gaps are small menu/form items.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Unknown tag action | `Register an asset with this tag` opens the new-asset sheet with the tag filled in (`case 'register'`) | Links to `/assets/registry/new` with no tag (`scan-states.tsx:72`); the redirect only forwards `type`/`modelId` (`src/app/(app)/assets/registry/new/page.tsx`) so the tag is lost | behaviour | medium |
| 2 | Card ⋯ `Print label` | Card ⋯ (both modes) includes `Print label` | Card menus have no Print label (`src/lib/row-actions/scan-actions.ts:80-93,110-128`); only the T&T save caret has `Save and print label` (`scan-page.tsx:primaryFor`) | missing | medium |
| 3 | T&T card ⋯ `Pass all visual` | T&T card menu shows `Pass all visual` | T&T menu has none (`scan-actions.ts:110-128`); only the section head button / Ctrl+Shift+P (`use-tt-hotkeys.ts`) | missing | low |
| 4 | Check form `Photos` | After Condition and Notes the check has a form-level `Photos` section with add/remove (`sc-sec` Photos, `photoRow(d.photos,'_')`) | `check-section.tsx` has Pass all, Condition, Notes only; photos exist only inside a FAIL item's reason block (`use-check-mode.ts`) | missing | medium |
| 5 | Page menu sound item | `Scan sounds` with `On/Off` as small trailing text | Label is `Scan sounds: On` / `Scan sounds: Off` (`scan-actions.ts:31`) | copy | low |
| 6 | Phone subtitle | `Check · Jayden Cole · Warehouse A` (mode · who · where) | `Check · <tester>` only, no location (`scan-page.tsx phoneSubtitle`) | phone | low |

### Accepted deviations (not defects)
- Camera is the dock's own `ScanButton` / shared camera dialog rather than a bespoke viewfinder sheet (§9i.5, §9i.7, FEATUREDOCS/19: one WASM engine).
- Mode words hidden when only one mode is held (`scan-page.tsx ModeWords`), per role gating.

### Matches (brief)
- One 640 px column, head `Scan`, mode words with session counts, sticky dock on phone, result card (tag + status word, flags `T&T overdue`/`Damaged`, model link, S/N, condition; Where / On job / Last check / Last T&T; other-job line) (`result-card.tsx`).
- Check form: items, Pass all in section head, Condition Good/Worn/Damaged locked by a fail, Notes (`check-section.tsx`); T&T: `Tested by`/`Method` filter words, Visual ticks, Electrical rows with N/A, Outlets, Result with derived next-due, `Failure action` default Removed from service (`tt-section.tsx`).
- Split primary `Save and scan next` with caret (keep open / print / create maintenance job) and plain-words blocker (`save-primary.tsx`); `Scan` when nothing loaded (`scan-page.tsx HeadPrimary`).
- Exception states and copy (`Scan a tag to check it`, `No asset carries this tag` + Scan again / Type the tag), Discard dialog, Last scans `n clean · n failed`, 5/3 rows + `Show n more · n left`, Undo word, row ⋯ (`last-scans.tsx`); page ⋯ items; card ⋯ Open asset / Quick pass / Pass all / Create maintenance job… / Open in test & tag list / Clear this scan / Retire… (red, confirm).

## 3. Finance hub (§9j, Phase 17)
Summary: mostly. Words-switch, strips, filters, bulk verbs, derived status and the money words are there; the table cell contents, page ⋯, columns menu and the `+ New ▾` primary diverge.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Money words position | Head -> four money words -> strip -> toolbar | `MoneyStrip` is rendered BEFORE `ListPage`, so it sits above the `Finance` head (`src/components/finance/finance-hub.tsx:153-156`) | different | high |
| 2 | Page ⋯ | `Export Quotes/Invoices (CSV)`, `Columns`, `Show superseded and declined` / `Show voided invoices`, `Xero sync…` (+ Connected state), `Check payments now`, `Xero settings` | `FinanceHub` passes no `pageMenu` or `columnsKey` (`finance-hub.tsx:149-163`): the menu is ListPage's default. No Xero sync dialog, no Check payments now, no Xero settings link (only the one-line notice, `hubNotice`), no whole-list export. Show-closed is a filter word `Also show` instead (`list-views/finance.ts hubFilters`) | missing | high |
| 3 | Primary | `+ New ▾` menu: `Invoice for a job…` / `Quote for a job…`, then a search-first job picker | Single button `New…` opening the job-picker dialog (`finance-hub.tsx:149`, `job-picker-dialog.tsx`); kind chosen inside the dialog | different | medium |
| 4 | Status cell second line | Status dot-word with a line under it: quote `5d left` / `expires today` / `3d ago`; invoice `18d` overdue, `$2,950 to go` (part paid) (`statusLines`) | Quote shows `5d left` as an inline flag dot-word (`finance.ts quoteFlags`). Invoice rows set `flags: []` and `invoiceStatusLine()` is defined but never used (`finance.ts:301`, `invoiceRow` `:260`) so overdue days / balance to go never print | missing | high |
| 5 | Date cell | Two lines: quote `Sent 4 Nov` / `valid to 18 Nov` (or `accepted … · ref`, `Never sent`); invoice `Due 18 Nov` / `issued 4 Nov · $x paid`, `Paid …`, `Voided` + reason | One date only: `Sent` / `Issued` (`finance.ts` columns `sent`, `issued`; rows `:236-243`, `:271-277`). No due date, no validity, no paid amount | missing | high |
| 6 | First-column / Job-column split | Quote: `#2341 v3` (job link). Invoice: `INV-0041` + `Full`/`Deposit 50%` under. Job column: job NAME bold + flags, under `#2341 · client` (invoice) / client (quote) | Quote title `#num vN` with the job name as subtitle; Job column prints `#num · client` in one line (`finance.ts quoteRow/jobFact`). Job name is in the first column, job number repeated in the Job column | different | medium |
| 7 | Contact / PM opt-in columns | `⋯ › Columns` adds Contact and PM | No `columnsKey`, no optional columns (`finance-hub.tsx`, `finance.ts invoiceColumns/quoteColumns`) | missing | medium |
| 8 | Deposit-due row menu | `Raise a deposit invoice…` on the to-raise row; `Issue on the job…` on a draft invoice | `toRaiseRow` has no menu (`finance.ts:296`); no `Issue on the job…` (row only has Open on the job, `row-actions/finance.ts:105`) | missing | medium |
| 9 | Saved views | `Views ▾`, two default views per list | No `toolbarExtra` / UrlSavedViewsMenu on the hub (`finance-hub.tsx`) | missing | medium |
| 10 | Menu copy | `Chase · copy a follow-up`, `Retry Xero push` | `Chase`, `Retry push to Xero` (`row-actions/finance.ts:66,111`) | copy | low |
| 11 | Sent filter options | `Last 7 days / Last 30 days / Older / Never sent` | `Last 7 / 30 / 90 days` (`finance.ts SENT_OPTIONS`); no Never sent / Older | different | low |

### Accepted deviations (not defects)
- D54: `Chase` is a copy-follow-up dialog, never an email; D55 words-switch; D56 Overdue outranks Part paid (ux-unification D54-D56, `finance-no-email.test.ts`).
- Money words and money columns are absent (not zeroed) below the job-cost line (CLAUDE.md "Finance hub"); `at least $X` when a read was cut.
- A row opens the job Finance tab; the stored PDF is never rendered on the hub (§9j.3).

### Matches (brief)
- Head words `Quotes 27 / Invoices 20`, sub line, strips (Quotes All/Draft/Sent/Accepted/Expired; Invoices All/Draft/Deposit due/Issued/Paid/Overdue), Client / Sent / Validity / Kind / Issued / Xero filters, URL state, deep-linking money words.
- Row ⋯ order and verbs: Open on the job · Open PDF / Generate PDF / Preview draft · Mark accepted… · Acknowledge expired · Record payment… · Chase · Push to Xero · Void… / Delete draft… (red last, confirm).
- Bulk: Chase n · Acknowledge n · Sync to Xero n · Export n · Delete n drafts, eligible counts. Xero column only when connected; Xero-not-connected note above invoices.

## 4. Settings index + Team (§9k, Phase 17)
Summary: mostly. The index (registry-driven, grouped, searchable, gated, derived statuses) and Team (members / invitations / join requests / policy / roles grid) exist; per-section chrome, Team role word and several index rows/status words differ.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Section header chrome | Every section is a record page: title, identity line, ONE primary, page ⋯ (`SECTIONS[].primary`, e.g. `+ Add category`, `+ Create key`, `+ Invite member`) | Layout header has only back link, title, identity line; no primary/⋯ slot (`src/app/(app)/settings/layout.tsx:36-57`). Team's `Invite member` is a right-aligned button in the body (`team/team-page.tsx:104-110`) | different | high |
| 2 | 17 other section pages | Inline fields, Save per part via dirty bar, ⋯ for verbs (§9k.4) | Still old `SettingsSection` card + save chrome (ux-build-status.md:254 "17 other settings section pages still use the old card + Save chrome"; `settings-section.tsx`) | different | high |
| 3 | Role as a word | Role cell is a word; click opens the role menu, writes at once with Undo; same menu for bulk | Role is plain text (`team-model.ts:97`); change only via row ⋯ `Change role` submenu (`:60-70`) or bulk `Change role… n` | behaviour | medium |
| 4 | Index rows | 19 rows: separate `Test profiles` row; `Services` and `Group templates` under **Money** with Billing; order Assets, Custom fields, Test & tag, Test profiles, Check items, Calendars, Displays | 18 rows: Test profiles folded into Test & tag; Services and Group templates under **Operations** (`settings-registry.ts:113-165`); Money has only Billing | different | medium |
| 5 | Index status words | Most rows carry a derived word: `4 fields`, `14 items`, `AUD · GST 10%`, `Every 6 months`, `2 screens`, `Feed active`, `Branded`, `8 templates`, `TTP-00043 next` | Only Team, Xero, Mira rows have a word (`settings-status.ts`, `SettingsStatusKey = "team"\|"xero"\|"mira"`) | missing | medium |
| 6 | Crew index entry | §9h.5: Settings index entry `Crew` with status `6 roles` | No `crew` row in `SETTINGS` | missing | low |
| 7 | Join requests | Bulk `Approve n` / `Reject n`, tick rows, row ⋯ | Old per-row Approve/Reject component (`join-request-approvals.tsx`); bulk not built (ux-build-status.md:252) | missing | medium |
| 8 | Page ⋯ on Team | Page ⋯ has `Preview as role…` | No page ⋯ on any settings page | extra/missing | low |
| 9 | Invite validation | Inline errors: malformed / already a member / already invited | Not verified in `invite-dialog.tsx` beyond email + role radios (`:98-140`) | behaviour | low |

### Accepted deviations (not defects)
- D58: roles grid is read-only (no edit sheet, no `edited` badges, no Reset to defaults) (docs/designs/ux-unification-2026-10.md D58, ux-build-status.md Wave D3 line 35).
- D59/D60/D61: Resend invite + Undo, invoice numbering and default tax on Billing, Danger zone group (`danger-zone` row replaces `kill-switch` name/description).
- `SETTINGS` gate list adds `Group templates` gated on `project:manage_line_items` and Xero on `invoice:xero_manage` + app configured, same as prototype (`settings-registry.ts`).

### Matches (brief)
- `/settings` index: search matching names, descriptions and parts; groups Organisation / People & access / Operations / Money / Integrations / Developer / Danger zone; row = name · description · status word · ›; absent-not-greyed rows plus a muted `Not shown for your role:` footer (`settings-index.tsx`).
- Team sections in order Members, Invitations, Join requests, Join policy, Roles & permissions with mono counts; member columns role / joined; invite status Pending / Expired derived; row ⋯ `Change role` / `Remove from organisation…`, invite ⋯ `Resend invite` / `Revoke invite…`; bulk `Change role… n`, `Remove n`, `Resend n`, `Revoke n`; Join policy radios with named `Save join policy` bar; roles grid with expandable resources.

## 5. Forms - create/edit sheets (§9l, Phase 9-14)
Summary: mostly. Every `/new` and `/edit` route is a `FormSheet` with section words + hints, collapsed More details, Cancel / Save and add another / primary and a discard prompt, matching 9l.3. Field order and labels follow the prototype for asset, bulk, model, location, supplier, crew; the gaps are missing/moved fields in kit, client, order and maintenance.

### Gaps
| # | Form | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| 1 | Kit - Contents | `Contents` section with search-first asset/bulk picker, bulk gets qty, Enter adds top result | No contents field: "Add its contents from the kit's page" (`kits/kit-sheet.tsx:125`) | missing | high |
| 2 | Kit - check mode | `Check mode` words (`One check for the case` / `Check each item`) in Identity, hint rewrites with mode | A Select in the `Place` section with long labels (`kit-sheet.tsx:33,178-186`); no dependent hint | different | medium |
| 3 | Kit - sections/footer | Identity (name, tag, category, location, condition, check mode), Contents, Case, Xero coding, More details; no Save-and-add-another | Identity (name, tag, condition), Place (category, location, check mode), Case, More details (purchase, description, notes, tags, Xero); has `Save and add another` (`kit-sheet.tsx:130`) | different | low |
| 4 | Client - Type / Name | `Type` words FIRST relabel the name field (`Company name / Full name / Venue name / Production company name`), hide contact name and ABN for Person; ABN becomes `Tax ID` | `Name` first then `Type` Select; name label fixed, contact and ABN never hidden (`people/sheets/client-sheet.tsx:93-118,216`) | different | medium |
| 5 | Client - contacts on edit | `Contacts` section of rows on edit (name, role, email, phone) | Create-only `Contact` section; contacts managed on the client page (`client-sheet.tsx:122-126`) | missing | medium |
| 6 | Client - labels | `Email`, `Default deposit (%)` (shown when profile = Deposit and balance) | `Contact email`, `Default partial (%)` + `Exemption reason` (`client-sheet.tsx:131,249,278`) | copy | low |
| 7 | Supplier order - fields | `Supplier` search-first (required), `For job` picker; `Notes` in More details | No supplier field (fixed by context, hidden input `order-sheet.tsx:78`), no `For job`; Notes is its own section (`:115`); `Create order` | missing | medium |
| 8 | Maintenance - fields | `Status` select, Outcome section when COMPLETED (cost, next due, parts, result Pass/Fail/Conditional, per-asset disposition); `Create job` / `New maintenance job` | No status field (moves via Complete/Reopen), Outcome reduced to `Labour ($)`; parts on the Parts tab; title `Log maintenance` / primary `Log job` (`maintenance-sheet.tsx:102,172-174,215`) | different | medium |
| 9 | Model - sale stock dependency | `Sale stock quantity` appears only once a sale price is set | Sale stock always shown (`assets/model-sheet-fields.tsx:109`) | behaviour | low |
| 10 | Model - Active/Container | `Active` and `Packing container` switches shown on create and edit | `Active` hidden when editing (`model-sheet-fields.tsx:~192`) | different | low |
| 11 | Model labels | `Day rate`, `Week rate`, `Month rate`, `Replacement ($)`, `Sale stock quantity`, `Test validity` unit days | `Daily rate`, `Weekly rate`, `Monthly rate`, `Replacement cost`, `Sale stock` (`model-sheet-fields.tsx:101-109`) | copy | low |
| 12 | Asset - Purchase | `Purchase` and `More details` are separate collapsed sections | One `Purchase and more details` fold (`asset-sheet-serialised.tsx:86`) | different | low |
| 13 | Crew - labels | Primary `Add crew member`; `Emergency contact`, `Emergency phone` | `Create crew member`; `Emergency contact name/phone` (`people/sheets/crew-sheet.tsx:128,320-323`) | copy | low |

### Accepted deviations (not defects)
- D75: kit sheet drops the Status select (derived kit state) (docs/designs/ux-unification-2026-10.md D75).
- D42: location `Capacity` field added (`location-sheet.tsx:234`).
- D64: service schedule stays a dialog.
- D63: bulk stock is the asset sheet's `Serialised unit · Bulk stock` words (`asset-sheet.tsx KindWords`).
- Edit of a supplier order changes only status/dates/notes by design (`order-sheet.tsx:22`).

### Matches (brief)
- Shared `FormSheet` shell: title, description, discard-confirm `Discard your changes?`, `Save and add another` on asset / bulk / crew / location, `More details` collapsed on create and open on edit, 16 px inputs and pinned footer (`ui/form-sheet.tsx`).
- Asset: Identity (model, tag, serial, custom name) / Condition & location / Purchase-and-more; bulk: Identity (model, stock code, quantity) / Status & location / More; model: Identity / Pricing / Xero coding / Compliance / More; location: Identity / Place / More details incl. `Default location for new assets`; supplier: Identity / Contact / Address / More; crew: Identity / Contact / Rates / More.
