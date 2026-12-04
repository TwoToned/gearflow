# records

Scope: record/detail pages (asset, model, client, crew, supplier, supplier order, location, kit, maintenance job, T&T record, category) and their sheets. Prototypes read: `asset-detail.html`, `model-detail.html`, `people-records.html`, `gear-records.html` (via the split sources `docs/designs/prototype-kit/examples/{asset,model,recpeople,recgear}-{body.html,page.js}`). Spec: §9d, §9e, §9m, §9n of `docs/designs/ux-unification-2026-10.md`; decisions D30-D37, D62-D64, D71-D80; tracker `docs/designs/ux-build-status.md`; builder deferral tables in `FEATUREDOCS/08-assets.md`, `31-crew-management.md`, `09-kits.md`.

Paths below are relative to the worktree root. "Builder-logged deferral" = the builder wrote the gap down in a FEATUREDOC; it is NOT owner acceptance, so it is listed as a gap.

## Headline (read this first)

1. **Model detail (§9e) was never rebuilt.** Only the edit sheet, the ⋯ menu entries and ROI's cost toggle shipped (`FEATUREDOCS/08-assets.md:349-368`). `src/app/(app)/assets/models/[id]/page.tsx` (938 lines) is still the pre-upgrade page: `Tabs defaultValue="details"` (`:412`), Details/Photos/Documents `Panel` cards, two hand-built `<Table>`s with icon buttons, sidebar "Asset summary" etc. The tracker says "Phase 12 done" and no doc admits this.
2. **Location (§9n) and Kit (§9n) records were never rebuilt.** `locations/[id]/page.tsx` is still a hero card + `Tabs defaultValue="assets"` + sidebar (`:292`, `:401`); `kits/[id]/page.tsx` still has header buttons, no tabs, a sidebar (`:464-510`, `:816`). Location is a builder-logged deferral (`FEATUREDOCS/08-assets.md:147`); Kit is not logged anywhere.
3. **List tabs on every `RecordShell` page are plain `RecordRows`** (`src/components/people/record-shell.tsx:175-205`): no checkboxes, no select-all, no filter words, no bulk bar, no row ⋯ (unless a page injects `trailing`), no "Show n more", no totals footer. The prototype list tabs (people + gear) all have these. This is the "tables on records" the owner flagged.
4. **No sticky phone primary on any people/gear record** (prototype: `Edit` / `Scan` / `Complete` / `Record test` above the bottom nav). Only the asset page has one (`asset-detail.tsx:171`).
5. **Asset page tabs:** Availability is still the legacy month grid (`BookingCalendar`), Checks is still bordered session cards with Badges, Maintenance has no checkboxes/bulk/row ⋯, Files has no bulk. All five are builder-logged deferrals (`FEATUREDOCS/08-assets.md:310-318`) except Checks cards and Notes/Discussion.

Overall fidelity: Asset page = mostly; Asset sheets = mostly; Model = divergent; Client/Supplier/Order = mostly on shell/Overview, divergent on list tabs; Crew = divergent on tabs; Location = divergent; Kit = divergent; Maintenance/T&T/Category = mostly (shell + Overview good, tabs/menus thinner).

---

## 1. Asset detail + asset create/edit sheets (§9d)

Summary: mostly. Header, tab keys, Overview health + facts, ⋯ menu, retire/delete rule, sheet shape are close. Divergence is in the tab bodies (Availability, Checks, Maintenance, History, Notes, Files) and some copy/behaviour.

Live: `src/components/assets/detail/*`, `src/lib/asset-tabs.ts`, `src/lib/row-actions/asset.ts:68-100`, `src/components/assets/asset-sheet*.tsx`.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| A1 | Availability tab | 8-week (4 phone) lane strip, `‹ Earlier  Today  Later ›` words + range, solid/red/dashed/amber/grey lanes, Today line, click lane highlights its row; below it a Bookings list (job #, name link, dates, note, dot-word state, row ⋯ Open job / Warehouse page) with footer `n upcoming · Past jobs are in History ›` (`viewAvail`) | `asset-detail.tsx:56` renders the legacy `BookingCalendar` month grid with month nav, grid/list toggle, filter select, colour legend (`booking-calendar.tsx:246-330`). Builder-logged deferral: `FEATUREDOCS/08-assets.md:312` | different | high |
| A2 | Checks tab | `All Prep Return Ad hoc` as underlined words + `Run an ad hoc check ›` link; sessions as dated group headers (`Prep · #2341 Hilton… · Sam Okafor · Fri 7 Nov 16:40`), result rows with dot-word Pass/Fail/Notes, photo count; footer `n results · n sessions` (`viewChecks`) | `asset-checks-tab.tsx:60-72` filter is 4 `Button`s (primary/line pills, not words); sessions are bordered cards with a `Badge` header (`:92-97`), lucide result icons + `Badge` result (`:122-138`); no `Run an ad hoc check` link, no footer | different | high |
| A3 | Maintenance tab | Words `All Open Done`; `Schedule service…` / `Report issue…` as words; select-all row; always-on checkbox per row; row = title (+ `reported issue` word), type, `Due/Done <date>`, result dot-word + status dot-word, row ⋯ (Open record, Mark done, Reschedule…, Test & tag record); bulk bar `Mark done n` · `Reschedule…`; footer `n records · Next service <date> · by …` + `Test & tag record ›` | `asset-tab-bodies.tsx:112-141`: plain list, no filter words, no checkboxes, no select-all, no row ⋯, no bulk, no footer, no Schedule/Report links in the tab (they are only in ⋯ and health rows). Bulk Mark done / Reschedule are builder-logged deferrals (`FEATUREDOCS/08-assets.md:313`) | missing | high |
| A4 | History tab | One merged, newest-first stream: day headings (`Today`, `Fri 7 Nov`), job rows (job #, name link, `Deployed … · returned …`, dot-word Returned/Deployed) and change rows (time, **who**, what, job chip) interleaved; words `All Jobs Changes`; `Show 8 more · n left`; footer `n events · the audit trail, newest first` | `asset-tab-bodies.tsx:46-89`: two stacked sections - job list (no day headings, no time) then a separate `Changes` h3 with `ActivityTimeline`; not interleaved; "Show 8 more" paginates jobs only (`:68-72`); no footer. Tab count = jobs only (`asset-detail.tsx:117`). Partly logged (`FEATUREDOCS/08-assets.md:314`) | different | medium |
| A5 | Notes tab / Discussion | Note textarea with `Saved · <who> · <date>` + `n / 2,000` counter, then `Discussion n open`: `Start a discussion…` inline composer, threads inline with Reply/Resolve/Reopen, `Show n resolved ›` | `asset-tab-bodies.tsx:172-186`: `NotesEditor` then a `Discussion` heading over `EntityCommentsButton` - a "Comments" **button** that opens a side panel (`entity-comments-button.tsx:33-45`). No inline threads, no composer, no counter | different | medium |
| A6 | Files tab | Photos as a 2-col (phone) grid with checkboxes and a photo ⋯ (Open, Set as photo, Download, Remove); bulk bar `Set as photo` (1) / `Download n` / `Remove n`; `Upload`, `Photo` (phone camera), `or drop files here`; model docs as rows with ⋯ (Open, Download, Manage on the model) | `asset-tab-bodies.tsx:143-170`: `MediaUploader` (old uploader UI), docs are bare link rows with no ⋯ and no checkbox. Bulk Download/Set as photo is a builder-logged deferral (`:314`) | missing | medium |
| A7 | Tab counts | `Availability n · Checks n · Maintenance n · History n · Notes n open · Files n` | `asset-tabs.ts:34-41`, `asset-detail.tsx:117`: counts only on Maintenance, History (jobs only), Files. Availability, Checks, Notes never show a count | missing | medium |
| A8 | Context rail | Now, Last scan, Value, Owner (four facts, no Model) | `asset-overview.tsx:135-146`: Now, Last scan, Value **+ Model**; no Owner | different | low |
| A9 | Last scan fact | Timestamp, `who · where`, `what` (3 lines) | `asset-facts.tsx:70-77`: date only | missing | medium |
| A10 | Owner fact | `Value & owner` column on Overview; rail `Owner` | Not present; code comment says Flow stores no owner (`asset-facts.tsx:11-13`, `FEATUREDOCS/08-assets.md:~292`). Documented limitation, not owner-accepted | missing | low |
| A11 | Page ⋯ order and shape | Order: Scan a tag… (desktop) / Edit… (phone first), Move to…, Schedule service…, Report issue…, Print label…, New asset like this…, ─, Force return… (shown **disabled** with `deployed only` when not out), ─, Retire… (red) / Reinstate | `row-actions/asset.ts:68-76`: order is Scan, Move, Schedule service, **New asset like this, Report issue**, Print label, Force return (absent unless out), Retire. No `Edit…` item on phone (the header Edit button stays visible instead, `detail-header.tsx:208-212`). Move is absent (not disabled `on a job`) when deployed (`:68-76`) | different | low |
| A12 | Edit button style | `Edit` is the red primary (`btn-primary`) | Shared `DetailHeader` renders `onEdit` as `variant="line"` (outline) (`components/ui/detail-header.tsx:208-212`); true on every record page below | different | low |
| A13 | Phone header | Back chevron, `AURA-01`, one line `● Reserved · model · location`, ⋯ with `Edit…` first (Scan holds the primary) | Same shared header: Edit button shown inline on phone as well as sticky Scan (`asset-detail.tsx:171`). Meta line has no status dot in the phone sub-line | phone | low |
| A14 | Retire dialog | Bullet list that names the real downstream effects for THIS unit: each job losing the unit (`#2341 … short by 1`), scheduled services cancelled (dates), accessories detached, history/T&T kept, Reinstate path | `asset-dialogs.tsx:52-61`: one generic paragraph (jobs "will show short by 1", history kept, reinstate). No per-job list, no services/accessories lines (the code does not cancel services or detach accessories, `:21`) | different | medium |
| A15 | Force return dialog | Explains line returned, status/location it lands in, return check skipped and logged | `asset-dialogs-host.tsx:70-78`: `DeleteDialog` with a generic sentence (same content, destructive-delete chrome) | copy | low |
| A16 | Scan on the asset page | Same tag read **confirms** the unit: last scan = now, toast with Undo; other tag navigates; unknown tag says so inside the dialog | `use-asset-scan.ts:21-28`: same tag only toasts `That's AURA-01` (no write, no Undo); unknown tag = toast, not inline in the dialog (`:36-41`). Documented as "no scan-write" (`FEATUREDOCS/08-assets.md:~287`) but the spec said it writes | behaviour | medium |
| A17 | Overview health list | Shows first 3 non-passing rows then `and n more ›`; passing rows as one muted line | `checklist-section.tsx:60-93`: shows every non-passing row, no collapse; passing line matches | different | low |
| A18 | Overview layout | No photo; identity dl is 2 columns (label left, value left); accessories rows have thumb, tag, status word, qty, row ⋯ (Open, Detach with Undo; "from the model" rows not detachable) | `asset-overview.tsx:76-111`: adds a 72px photo beside the checklist (extra); identity dl is label-left / value-**right** (`:70`); accessories are `AssetAccessoriesManager` (old component) | different | low |
| A19 | Header | 46px thumbnail beside the tag; identity line `model · category · Warehouse A / B2` (bin included) | `asset-detail.tsx:117-123`: no thumbnail; meta is `customName · model · category · location.name` (no bin) | different | low |
| A20 | Create sheet - model step | **Search-first**: type, Enter picks top result, each result prints the next tag it would get (`m-res`, `nextTag`). Words `Serialised unit · Bulk stock` in the header. Footer `Import CSV…` · Cancel · `Save and add another` · `Create asset` | `asset-sheet-serialised.tsx:90-108` + `-fields.tsx:36-47`: a `ComboboxPicker` field inside the form; no next-tag hint per result (builder-logged deferral `:315`). Words, Save and add another, Create asset match. `Import CSV…` appears only when the host passes `onImportCsv`: the asset page's `New asset like this…` sheet passes none (`asset-detail.tsx:166-170`) | different | medium |
| A21 | Sheet fields | Condition & location: Status (edit), Condition, Location **and Bin** (separate select) | `asset-sheet-serialised-fields.tsx:77-97`: no Bin field; bins are picked as child locations in the Location picker (`parent → name`). Edit sheet title `Edit AURA-01` + description `Notes live on the Notes tab.` vs prototype overline `Edit asset` / `AURA-01 · model` | different | low |
| A22 | Sheet fields: custom field | `Firmware` custom field in More details | `…-fields.tsx:142-153`: `CustomFieldsInput` (org custom fields) - equivalent | - | - |

### Accepted deviations (not defects)
- Delete leaves the ⋯ and lives only inside Retire, only for a bare unit (D32, Accepted 2026-11-24; `asset-dialogs.tsx:62-85`).
- `Archive` renamed `Retire` (D33).
- Phone sticky primary is `Scan`, Edit is available elsewhere (D34).
- `FAIR` condition reads **Worn** app-wide (owner 2026-11-21, `ux-build-status.md:90`).
- Cost absent (not zeroed) for `noFinancials` keys (`ValueFact`, `asset-facts.tsx:80-93`); `CLAUDE.md` assets section.
- Force return / Retire absent rather than disabled while the unit is out / in the wrong state: project-wide "absent not disabled" rule (`row-actions/asset.ts:78-84` cites ruling Q-3).

### Matches (brief)
- Controlled tabs with `?tab=` and `?edit=1`; tab keys Overview · Availability · Checks · Maintenance · History · Notes · Files (`asset-tabs.ts:10`).
- Header: tag title, dot-word status, `Edit` + ⋯, breadcrumb via PageMeta, model link in meta.
- Overview: headline `Ready to go / Nearly ready / Can't go out`, `n of m checks clear`, per-row `Action ›`, `Now · Last scan · Value` in three columns, Identity, Accessories; no table.
- Context rail on non-Overview tabs, hidden on phone.
- Keyboard: `e`, `n`, `/`.
- `AssetSheet`: Identity / Condition & location / Purchase and more details (collapsed on create, open on edit), `Serialised unit · Bulk stock`, inline tag-unique check, `Save and add another`, `Create asset`.

---

## 2. Model detail + edit sheet (§9e)

Summary: **divergent**. Everything except the edit sheet and ⋯ entries is the old page.

Live: `src/app/(app)/assets/models/[id]/page.tsx`, `src/components/assets/model-sheet*.tsx`, `model-roi-tab.tsx`, `model-checks-tab.tsx`, `src/lib/row-actions/model.ts`.

### Gaps
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| M1 | Landing tab / Overview | Lands on **Overview** (no rail): photo hero + stock line `12 owned · 3 out · 1 in service`, lead `4 free · 4 held for #2341…`, up to 3 health rows with `Action ›`, then Earning · Value · Reliability columns, Booked (14-day free-units strip + booking rows, `Schedule ›`), Accessories rows `+ Add`, Model · Technical · Compliance facts, description, Recent (`renderOverview`) | `page.tsx:412` `Tabs defaultValue={tab ?? "details"}`; no Overview. `Details` tab = `BookingCalendar` + four bordered rate/cost/technical/maintenance cards + description `Panel` (`:426-507`). `?tab=details` is still a tab (spec: opens the sheet) | missing | high |
| M2 | Header | `Martin MAC Aura XB` + `● Active` dot-word, identity line `Lighting · $85/day · $340/wk`, primary `+ New asset`, ⋯ = Edit model…, Duplicate model…, Print labels for all 12, Archive model… | `:372-397`: 64px thumb, `t-page-title`, grey `Serialised`/`Bulk` **Badge** + `Archived` Badge, identity = `manufacturer — number — SKU · category` (no rates), **no primary button**, only the ⋯ `ActionMenu` (New asset is a ⋯ item first) | different | high |
| M3 | Tab set | `Overview · Assets n · Checks n · Documents n · Photos n · ROI`, controlled, `?tab=` with fallback | `:412-423`: `Details · Assets (n) · Photos (n) · Documents (n) · Checks · ROI` - uncontrolled `Tabs`, counts in parentheses in the label, Checks has no count, order differs | different | high |
| M4 | Assets tab = list | The Assets list minus head and model column: strip (All / Available / Attention…), search, `Location` and `Condition` filter words, sortable columns **checkbox · Tag · Serial · Status · Condition · Location (+shelf) · Next due · On job · ⋯**, 10/page prototype (25 live), shift-range select, bulk bar `Edit n… · Move n… · Schedule service n · Print labels n · Force return n · Retire n`, phone cards with 22px checkbox + `Show 2 more · 2 left` | `:509-679`: hand-built `<Table>` with columns **Asset tag · Name · Serial # · Status (pill) · Location · Actions**; second table for bulk stock `Asset tag · Available · Total · Status · Location · Actions`; no search, filters, sort, selection, bulk, Condition, Next due or On job columns; per-row icon buttons (Force return, Edit, Archive, Delete at `:250,314,326,336`) | different | high |
| M5 | Asset row ⋯ | Open, Edit, Job, Move to…, Schedule service…, Print label, Force return (when out), Retire… | Icon buttons only: Force return / Edit / Archive / Delete (bulk). Delete is a one-click icon beside Archive (spec D32 removed it) (`:314-336`, `:646-656`) | different | high |
| M6 | Checks tab | Rows: select checkbox, order number, label, description, type word, ⋯ (Move up/down, Remove…); `+ Add check` opens a picker that stays open; `Failure rates` rows with thin bar + red `high` flag at >= 25% and `n of m` | `model-checks-tab.tsx`: table with Move up/down icon buttons (`:239-250`), Remove dialog; Failure analytics in `model-failure-analytics.tsx`; no checkboxes/⋯ menu | different | medium |
| M7 | Documents / Photos | Files rows (select-all, checkboxes, ⋯, bulk `Remove n`); Photos grid with checkbox + ⋯ (Set as primary, Move earlier/later), bulk Remove | `:681-723`: `Panel` wrapping `MediaUploader` | different | medium |
| M8 | ROI tab | Words `Completed & invoiced · Including booked work` and `Last 12 months · All time` (underlined words), `Show cost & payback` as a word, `How is revenue counted?` tooltip text link, revenue + per-unit **figures** by default, `Where it earned` rows with job #, status word, amount, footer totals, `Show 25 more` | `model-roi-tab.tsx:99-148`: two `Select` dropdowns, icon-only info tooltip (`Info` icon, `aria-label="How revenue is attributed"`), `Stat` panels (`:165-181`); `Show/Hide cost & payback` toggle matches (D37). The `Where it earned` list: not verified in prototype parity | different | medium |
| M9 | Context rail | Every non-Overview tab: Stock (omitted on Assets), Value, Model, Technical, Accessories, Recent | `page.tsx:738-938` old sidebar: Photo, Model info, Specifications, **Asset summary**, Replacement cost, Accessories, Activity - on every tab including (formerly) Details | different | medium |
| M10 | Archived state | Dot-word `Archived`, quiet banner `Archived. Hidden from the catalog…` + `Restore model` link, primary becomes `Restore model` | `:384`: `Archived` Badge only; Restore only in ⋯; no banner | different | medium |
| M11 | Duplicate model | Opens the **edit sheet in create mode** (name `… (copy)`), copies rates, specs, accessory plan **and checks** | `page.tsx:393` `verbs.duplicate(model.id)` writes immediately with a toast+Undo; copies model fields only, not accessories/checks (`FEATUREDOCS/08-assets.md:362-370`) | behaviour | medium |
| M12 | Edit sheet | Right sheet 580px; sections Identity, Pricing, Xero coding, Compliance & technical (profile/validity only when T&T on), **Specifications as its own inline section with Enter-to-add**, Tags and status (Active, Packing container), discard prompt | `model-sheet-fields.tsx`: Identity, Pricing, Xero coding (only when Xero is linked), Compliance and technical, then `More details` collapsible holding Specifications, Tags, Packing container; `Active` switch only on create (`:193`); archive via menu. `Discard your changes?` exists (`form-sheet.tsx:153-158`). URL is `?edit-model=<id>` not `?edit=1` | different | low |
| M13 | Phone | Hero photo full width; sticky `+ New asset` above nav (bulk bar replaces it); Assets as 60-64px cards | Old responsive page; no sticky primary | phone | medium |
| M14 | New-asset-from-model sheet | Short sheet with model fixed: Tag, Serial, Location, Condition, Purchase price (blank = model default), T&T due; `Create and add another` | `⋯ > New asset` goes to `/assets/registry?new=serialized&modelId=` (full AssetSheet; `page.tsx:388`) | different | low |

### Accepted deviations
- ROI default hides cost behind `Show cost & payback`, absent for `noFinancials` (D37; `model-roi-tab.tsx:140-150`). Label flips to `Hide cost & payback` when on (prototype shows `Cost & payback shown ✕`) - cosmetic.
- Tooltip must stay inside its own `TooltipProvider` (spec §9e.6 itself).

### Matches (brief)
- ⋯ items: New asset, Edit, Duplicate…, Print labels for all (n), Archive… red-last / Restore (`row-actions/model.ts:77-97`).
- Sheet validations, blank money stays blank, Discard prompt.
- Breadcrumb `Assets › Models › name` (`page.tsx:354-364`).

---

## 3. People records: Client, Crew member, Supplier, Supplier order (§9m)

Summary: shell + Overview mostly there (`RecordShell`, `Headline`, `HealthRows`, `Facts`); list tabs and a number of verbs diverge; Crew is largely the old page inside the new shell.

Live: `src/components/people/record-shell.tsx`, `app/(app)/clients/[id]/page.tsx`, `app/(app)/crew/[id]/page.tsx` (1840 lines), `app/(app)/suppliers/[id]/page.tsx`, `app/(app)/suppliers/[id]/orders/[orderId]/page.tsx`, `components/suppliers/record/*`, `components/crew/record/*`.

### Gaps - shared (all four)
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| P1 | List tab rows | Each list tab (`renderList`): header row with select-all checkbox + `Title n` + tools/`+ Add`; words with counts (`All 14 · Open 3 · Completed 11`); rows = checkbox · id · title · meta · right slot (dot-word + amount) · ⋯ ; footer (`Totals · $… · n jobs`, `Outstanding · $…`, `n calls · 18 h`); `Show 25 more · n left`; bulk bar per tab | `record-shell.tsx:166-205` `RecordRows`: hairline rows, optional `StatusWord`/`trailing`, footer is `n jobs` only. No checkbox, words, bulk, ⋯ (except contacts/docs which pass `trailing`), pagination or totals | missing | high |
| P2 | History | Discussion rendering: one-line composer (`Leave a note for the team`, Post), words `All Jobs Money Notes Changes` (per record), day headings, `time who what` rows, `Show 25 more · n left`, footer `n events · newest first`; notes live here (D79 for gear, §9m for people) | `ActivityTimeline` on every record (`clients/[id]/page.tsx:~180`, `suppliers/[id]/page.tsx:~186`, order `:~340`); no composer, no words | different | medium |
| P3 | Rail | Per-record rail tailored: Client = Account (outstanding, lifetime·jobs), Billing (ABN/Terms/Discount/Xero), Billing address; Crew = This week (calls·h, unconfirmed, `Message first`), Rates, Role; Supplier = On hire, Account (+spend), Address; Order = Total, Hire, Supplier, Job | Every record: one `Facts title="At a glance"` with 3 generic facts (`clients/[id]/page.tsx:~172`, `suppliers/[id]/page.tsx:~196`, order `:~357`, crew `:1405`) | different | medium |
| P4 | Overview Notes | Notes text + `Edit notes` / `Add a note` link; `Recent` (audit, newest four, `History ›`) at the bottom of every Overview | Client: inline `NotesEditor` + a `Comments` button (`clients/[id]/page.tsx:~148-150`); Supplier/Order: notes as bare paragraph with no edit link; no `Recent` section on any | different | medium |
| P5 | Phone primary | Sticky `Edit` above bottom nav, replaced by bulk bar on tick | None (`PinnedAboveBottomNav` not used by `RecordShell`) | phone | medium |
| P6 | Edit button style | Red primary | Outline (`detail-header.tsx:208-212`) | different | low |
| P7 | Record switch / breadcrumb | Crumb `Clients › name`; order adds the supplier | `record-shell.tsx:97-104` shows only `crumb › title` (orders: supplier name › order # is wired via `crumb`) - ok | - | - |

### Client
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| C1 | Overview lead | Overline `Account`, `$11,940 outstanding`, lead `14 jobs · 3 open · $… lifetime · $… quoted` | `clients/[id]/page.tsx:~126-131`: headline OK, sub is only `n open jobs`; no lifetime/quoted | different | medium |
| C2 | Health rows | Overdue invoice `INV-0042 $11,940 · 12d overdue · #2341` + `Chase ›`; not-overdue invoice; quote `not accepted · expires in 11 days` + `Quotes ›`; `Not mapped to a Xero contact` + `Map ›`; `No primary contact` + `Contacts ›` | `healthOf` (`:~64-78`): invoices + quotes only; no Xero-not-mapped, no no-primary-contact row; action labels `Invoices`/`Quotes` not `Chase` | missing | medium |
| C3 | Fact columns | Billing (ABN, Payment terms, Payment profile + deposit %, Default discount, Tax exempt) · Addresses (billing, shipping) · **Xero** (Mapped/Not mapped dot-word, name, last synced, `Sync now`, `Change mapping`) | Contact · Billing (addresses) · Account (type, ABN, terms, discount, tax, Xero name) (`:~134-156`): no payment profile / deposit %, Xero is one text line with no sync/map links (those live only in ⋯) | different | medium |
| C4 | Open jobs section | `Open jobs n` rows (job #, name, dates, status, amount) + `All 14 jobs ›` | Absent from Overview | missing | medium |
| C5 | Overview lower band | Notes (2/3) + `Other contacts` (names + roles, `Contacts ›`) | Notes editor only | missing | low |
| C6 | Header | Dot-word, tags beside title; identity `type · primary name · email · phone` | meta: `type · primary name · n jobs`; no email/phone/tags (`:~233`) | different | low |
| C7 | Jobs tab | Words `All Open Completed`, rows job # · name · dates · dot-word · **amount**, row ⋯ (Open, Equipment, Finance, Copy job number), bulk `Copy n numbers` / `Export n`, `+ New job`, footer Totals | `RecordRows` job #/lines count/status; no dates, amount, words, ⋯, `+ New job` | different | high |
| C8 | Quotes & invoices tab | ONE list; words `All Quotes Invoices Overdue`; row `INV-0041 · label · job · Issued 8 Nov` + status + amount; row ⋯ (Open in Finance, Download PDF, Send reminder, Record payment…, Resend quote); bulk `Send n reminders`, `Download n PDFs`; footer `Outstanding $… · n overdue` | `MoneyTab` (`:~212-243`): two stacked sections `Invoices` / `Quotes` (overline headings), no words, no amount on the right, no ⋯, no bulk, footer = `n invoices` | different | high |
| C9 | Contacts tab | Rows with initials thumb, name, role · email · phone, `Primary` dot-word; ⋯ Edit…, Make primary, Email, Remove…; `+ Add contact` | Old `ClientContactsManager` (star toggle, red-soft "Primary" pill, add dialog) (`clients/client-contacts-manager.tsx:147,245`) | different | medium |
| C10 | Files tab | Rows (ext thumb, name, size, who · date), ⋯ Open/Download/Remove…, `Upload`, `or drop files here`, bulk `Download n` | `MediaUploader` (old UI) | different | medium |
| C11 | Page ⋯ | Edit client…, New job for this client, ─, Sync with Xero, Change Xero mapping…/Map to Xero…, Merge into another client…, ─, Clients (list link), ─, Archive client… / Restore client | `:~96-108`: New job for client…, `Sync / Change Xero mapping…` (one item opens a card), Merge into another client…, Reactivate, Archive… - no separate Sync now | copy | low |

### Crew member
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| W1 | Overview headline | Overline `This week`, `2 calls · 18 h`, lead `Next: Bump in · #2341 · Tue 11 Nov 06:30` | `crew/[id]/page.tsx:~815-820`: avatar + `Next call 12 Dec` headline, sub = job; no hours-this-week | different | medium |
| W2 | Health rows | Unconfirmed call `#2341 Bump in not confirmed · offered 3 d ago` + `Resend offer ›`; licence `expires in 12 days` + `Documents ›`; `2 timesheets awaiting approval · 6 h` + `Review ›` | `:758-763`: document row, `n calls awaiting an answer` (+`Calls ›`), `Unavailable right now`; **no pending-timesheets row**, no `Resend offer` action | different | medium |
| W3 | Fact columns | Rates (Day, Hourly, Overtime ×1.5, `Edit rates`) · Role (Role, Dept, Type, Skills, Platform account) · Availability (Available / On leave word, next block, `Availability ›`) ; Upcoming calls rows; Notes + Emergency contact; Recent | Contact · Role/Work · Rates (`:830-852`); no Availability column, no Upcoming calls rows, no Recent; emergency contact inside Contact. Rates shown only with `canSeeCrewPay` (accepted, below) | different | medium |
| W4 | Calls tab | Words `Upcoming Past All`; rows job # · `label · job name` · date · time · hrs · state dot-word (Confirmed / Unconfirmed / Declined / Worked); ⋯ (Open in Logistics, Resend offer, Mark confirmed, Mark unconfirmed, Remove from job…); bulk `Resend n offers`, `Mark n confirmed`; footer `n calls · 18 h` | `:861-1040`: `rounded-[var(--r-lg)] ring-1` card titled `Job assignments` around a **table** `Job · Role · Phase · Dates · Status · Job status · ⋯`; MobileCardList on phone (`FEATUREDOCS/31:1117-1131`, "existing behaviour": builder-logged) | different | high |
| W5 | Timesheets tab | Words `All Pending Approved Disputed(Queried)`; rows date · `#job · role` · `start – end` · break · note · state dot-word · hours; ⋯ Approve / Dispute… / Edit… / Delete…; bulk `Approve n`; `Log time`, `Export CSV` links; footer totals + pending hours | `:1044-1275`: card titled `Time entries` with header buttons **`Export CSV`, `Submit all drafts`, `Approve all`** (`:1056-1110`) over a table `Date · Job · Status · Role · Start · End · Break · Hours · ⋯` with per-row DropdownMenu using `ConfirmActionMenuItem` (legacy, R-4.4). Spec 9m.1 says delete the per-row icon buttons and `Approve all`. Builder-logged (`FEATUREDOCS/31:1128` "Phase 15 owns") | different | high |
| W6 | Availability tab | Rows `date range · reason · n days` + Unavailable/Tentative/Preferred dot-word, ⋯ Edit…/Remove…, `+ Add block`, footer `n blocks · unavailable blocks hide Sam from the planner` | `:1277-1380`: card + table `Dates · Type · Time · Reason · ⋯` | different | medium |
| W7 | Documents tab | Rows with ext thumb, name, size, who·date, expiry word (`expires in 12 days` amber / `expired 3 Nov` red / `to 2027`), ⋯ Open/Download/Change expiry…/Remove…, `Upload`, bulk Download n, footer `n files · n expiring within 30 days` | `crew-documents-tab.tsx:110-155`: `RecordRows` with ⋯ (Open file, Edit…, Remove…) and expiry `StatusWord`; `Add document` button + sheet; no checkboxes/bulk/footer expiry summary | different | medium |
| W8 | Calendar | `Calendar feed…` is a **dialog** from ⋯ (spec 9m.4: Calendar tab becomes a dialog) | Still a `Calendar` tab (`:1388`); ⋯ item `Calendar feed…` switches to that tab (`:773`). Builder-logged (`FEATUREDOCS/31:1119-1121`) | different | medium |
| W9 | Page ⋯ | Edit crew member…, **Message Sam…** (dialog), Resend offer · <call>, Log time…, Add availability block…, ─, Calendar feed…, Export timesheets (CSV), Crew planner, ─, Make inactive… / Reactivate, Delete crew member… | `:770-782`: **Email** (mailto), Calendar feed…, Reactivate / **Deactivate…**, Delete… (only when inactive). No Message dialog, Resend offer, Log time, Add block, Export, Planner link in the menu (they are tab buttons) | missing | medium |
| W10 | Banner | `Inactive. Not offered new calls…` + `Reactivate` link | not seen | missing | low |

### Supplier
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| S1 | Overview headline | Overline `On hire now`, `14 units on hire · 2 open orders`, lead `Used on 5 jobs this year · tags` | `suppliers/[id]/page.tsx:~125-129`: `n orders on hire` (counts **orders**, not units) / `n open orders` | different | medium |
| S2 | Health rows | `SH-0012 return 2d overdue · 14 units for #2341` + `Extend or return ›`; next delivery row; `No primary contact` | late-order row (`Extend or return`) + document expiry rows (`:~118-123`); no next-delivery row, no no-contact row | different | low |
| S3 | Fact columns | Spend (this year, orders count, average) · Account (Account #, terms, lead time) · Address + website + `n contacts ›`; Open orders rows + `+ New order`; Notes + Tags; Recent | Contact · Address · Account (spend as one fact, job-cost line) (`:~130-150`); no Open orders rows, no tags, notes bare, no Recent | different | medium |
| S4 | Orders tab | Words `All Open Overdue`; rows `SH-0012 · job name · type · dates · units` + state dot-word + amount; ⋯ Open, Edit order…, Extend hire…, Mark returned…, Delete…; bulk `Export n`, `Delete n`; `+ New order`; footer Spend | `RecordRows` with order # as title, meta type/job/lines/`return Nd overdue`, status, total (`:~158-170`); no words/⋯/bulk/`+ New order` | different | high |
| S5 | Sub-hires tab | Rows job # · job name · order # · state; amounts charge (+ cost and margin when cost shown); ⋯ Open order / Open job | `RecordRows` title = order number, meta cost/margin always (`:~172-182`) | different | low |
| S6 | Assets tab | Rows (not detailed) | `RecordRows` tag / model / status | close | - |
| S7 | Contacts / Documents | Same as client Contacts/crew Documents (checkbox, ⋯ incl. Make primary, `+ Add contact`, `Upload`, `or drop files here`) | `people-tabs.tsx:30-34,55-72,105-139`: `AddBar` button (`Add contact`/`Add document`) + `RecordRows` + ⋯ (Edit…, Remove…; docs: Open file, Edit…, Remove…); **no Make primary**, no Email | different | medium |
| S8 | Page ⋯ | Edit supplier…, New order…, Add contact…, Upload document…, ─, Suppliers (list), ─, Archive supplier… / Restore, Delete supplier… | `:~96-112`: New order, Email supplier, Reactivate, Archive…, Delete… (when archived and no orders); no Add contact / Upload document in ⋯ | different | low |

### Supplier order
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| O1 | Lines tab | Lines as rows (not detailed in the page, `order:lines`) | `orders/[orderId]/page.tsx:~92-175`: `Panel` + `<Table>` `Description · Model · Asset · Qty · Unit price · Line total`, plus a second `Linked assets` table | different | medium |
| O2 | Files tab | Rows with kind word (PO, docket, supplier invoice); ⋯ Open/Download/Remove… | `OrderFilesPanel` + a separate `InvoiceSection` (sidebar-style `Upload invoice` / `Replace invoice` full-width button, `:~230-290`) | different | medium |
| O3 | Overview | Overline `Hire`/type, headline `On hire · 14 units` or `Returned 14 Nov · 14 units`, lead `Picked up … · return due … · $… incl GST`; three columns Dates (with `Return due` red when late) · Payment (Subtotal, GST, Total, **Terms, Supplier invoice**) · Order (Type, PO, Supplier link, Job link, `#2341 Equipment ›`); Lines section; Notes + Files; Recent | `:~308-345`: headline OK (`state.word · n units`, sub return due + total); Dates · Order · Money columns; no Terms, no Supplier invoice, no PO number fact, no `Equipment ›` link, no Lines/Files summary rows, no Recent | different | medium |
| O4 | Health rows | `Return 3d overdue · was due Fri…, still needed on #2341 until Fri 14 Nov` + `Extend hire ›`; `Supplier invoice not attached` + `Attach ›` | late row matches but without the "still needed on job until" clause; invoice row has no `Attach` action (`:~302-304`) | different | low |
| O5 | Page ⋯ | Edit order…, Extend hire… / Mark returned… (on hire) or `Receive the gear…` (ordered), Attach/Replace supplier invoice…, **Duplicate order**, job Equipment/Overview links, Delete order… | Extend hire…, Mark returned…, Delete… only (`:~306-309`); no Receive, Attach invoice, Duplicate order, job links | missing | medium |
| O6 | Header | Identity line `type · supplier link · job link · dates · total` | meta `type · job number · supplier name` (not links); no total | different | low |
| O7 | Delete flow | Delete order uses the row/record confirm naming consequences | Separate `DeleteDialog` with generic copy (`:~91-98`) | copy | low |

### Accepted deviations (People)
- `Disputed` time-entry state reads **Queried** via its one label source (Overseer ruling Phase 15, `ux-build-status.md:~101`). Prototype says `Disputed`.
- Delete behind Archive / Inactive, supplier delete gated while orders exist (D74): crew `canDelete && inactive` (`crew/[id]/page.tsx:777-781`), supplier `canRemove` (`suppliers/[id]/page.tsx:~100`).
- Pay and rates ABSENT (never zero) below `canSeeCrewPay`; job-cost/spend absent below `canSeeJobCost` (owner 2026-11-24 two money lines; `crew/[id]/page.tsx:~848`, supplier Spend `:147`).
- Crew documents visible only to the member or `crew:update` on a user session; Documents tab absent otherwise (owner ruling B2, `FEATUREDOCS/31:1137`).
- Merge, Xero and Archive confirms name what stays (D73).

### Matches (brief)
- `RecordShell`: DetailHeader (name · dot-word · identity line), controlled `?tab=` tabs with Overview fallback, rail on every tab except Overview, banner strip (Archived / Merged into…).
- Tab sets: Client Overview·Jobs·Quotes & invoices·Contacts·Files·History; Crew Overview·Calls·Timesheets·Availability·Documents·History (+Calendar extra); Supplier Overview·Orders·Sub-hires·Assets·Contacts·Documents·History; Order Overview·Lines·Files·History.
- Client headline `$X outstanding`; supplier/order overdue-return health row + `Extend hire` / `Mark returned` with Undo; order `On hire`/`Returned` derived word.
- People edit as URL-driven sheets (`?edit=1`) (D62); Client Merge dialog; crew document expiry health row feeds Overview.

---

## 4. Gear records: Location, Kit, Maintenance job, Test & tag, Category (§9n)

Summary: Maintenance, T&T and Category are on `RecordShell` and reasonably close on structure; Location and Kit are the old pages.

Live: `app/(app)/locations/[id]/page.tsx` (738 lines), `app/(app)/kits/[id]/page.tsx` (1223), `components/maintenance/record/*`, `components/test-tag/record/test-tag-record.tsx`, `components/assets/category/category-record.tsx`, `src/lib/row-actions/{location,maintenance,test-tag,category-record}.ts`.

### Location
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| L1 | Page structure | DetailHeader: name · derived dot-word `69% full` · identity `Warehouse · address · 11 bins`; one primary `Edit`, ⋯; Overview first (`n of m checks clear` rows, three facts, Identity), tabs **Contents · Bins · Jobs · History · Files** (bin: Contents·History·Files), rail | `locations/[id]/page.tsx:292-355` bordered hero card (`border-2`), breadcrumb inside, `StatusIndicator` type pill + `Default` pill, **Edit as `Button variant="line"`**, ⋯; `DetailLayout` main + sidebar (`:401-...`) with `Place`, `Notes`, `Inventory`, `Sub-locations (n)`, `Activity` sections. No Overview, no health. Builder-logged: `FEATUREDOCS/08-assets.md:147` | missing | high |
| L2 | Tabs | Contents · Bins · Jobs · History · Files | `Tabs defaultValue="assets"`: `Stored here (n)` · `Jobs` · `Files` (`:401-411`). No Bins tab (sub-locations are a sidebar list `:128-147`), no History tab | different | high |
| L3 | Contents list | Search, words `All Serialised Bulk Kits Cases No bin`, `Bin: B2 ✕` filter, rows tag · name · kind · bin · in case · job · status word; ⋯ Open / Move to a bin… / Print label…; bulk `Move n to…`, `Print n labels`; `Start a count ›` | `:423-494` table `Asset tag · Name / model · Type · Status`; no search/filters/bulk/⋯/bin or case columns | missing | high |
| L4 | Bins tab | Rows `A1 · 17 / 40 · last move …` + `%` + `no label` dot-word, ⋯, bulk `Print n labels`, `Move contents of n…`, `Delete n bins`, `+ Add bin…` | None (sidebar list) | missing | high |
| L5 | Jobs tab | Rows job # · name · dates · `n assets from here` · status; ⋯; bulk `Print n pick lists` | table `Job # · Name · Client · Status · Created` (`:502-511`) | different | medium |
| L6 | Page ⋯ | Scan to put away… (`/`), Print bin labels…/Print label…, Move contents…, Add bin…, Start a count…, Set as default location, ─, Delete location…/Delete bin… | `buildLocationActions` (`row-actions/location.ts:24-35`): Open, Edit, Move contents…, Print bin label, Delete…; no Scan put-away, no Add bin, no count, no Set default | different | medium |
| L7 | Phone | Sticky `Scan`; header name + `% full` + `n assets` | none | phone | medium |
| L8 | Capacity/fill | Header dot-word `% full`, Warehouse A `412 assets, 11 bins, 3 assets with no bin` | `FEATUREDOCS` says `locations.detail` returns capacity/fill/lastMovement/labelState (`:143`) but the page header shows a type pill, not fill | different | medium |

### Kit
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| K1 | Page structure | DetailHeader name · derived dot-word (`Incomplete / Reserved / Available / In maintenance`) · identity `K-0042 · Audio · Warehouse A / B2 · 14 items`; primary Edit + ⋯; Overview (`Can't go out` headline, `1 item missing … needed for #2341, truck Tue 11 Nov 06:30`, facts, Identity), tabs **Contents · Checks · History · Files**, rail | `kits/[id]/page.tsx:464-510`: `StatusIndicator` + tag `Badge`, **three header buttons** (`Mark complete`, `Check in`/out, `Edit`, `Duplicate`, delete), no tabs - one scrolling page of cards/tables (assets table `Asset tag · Model · Position · Condition`, bulk table `Model · Quantity · Position`, allocation panel, jobs table `Job · Status · Out · Returned`, scans table), sidebar `Status`. Not logged as deferred anywhere (`FEATUREDOCS/09-kits.md:12` says Duplicate/Archive "arrive with the kit record") | missing | high |
| K2 | Contents list | Words `All Missing Serialised Bulk`; rows tag · name · serial · ×qty · position + `Present`/`Missing` dot-word; ⋯ Open, Mark missing/present, Book a repair or replacement…, Remove from kit; bulk `Mark present n`, `Mark missing n`, `Remove n from kit`; `Check by scanning ›` | two plain tables with per-row icon buttons (`:303,344`) | missing | high |
| K3 | Checks tab | `Check mode` words (`One check for the case` / `Check each item`), kit check rows with ⋯ (Move up, Remove from kit), runs list | `kit-checks-tab.tsx` exists but is embedded in the single page, not a tab | different | medium |
| K4 | Page ⋯ | Check by scanning…, Print label…, Book a repair…, New kit like this… (Duplicate), Force return… (disabled, deployed only), ─, Retire kit… / Reinstate | header buttons only (`:478-510`) | different | high |
| K5 | Notes | Dropped (D79): text is a sheet field, discussion is a History note | `NotesEditor` still on the page (`:802-807`) | different | medium |
| K6 | Phone | Sticky `Scan` | none | phone | medium |

### Maintenance job
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| J1 | Primary action | `Complete` is the sticky/primary for an open job (`primaryOf`: `Complete` open, `Edit` when completed/cancelled); header acts show `Edit` + ⋯ on desktop | `maintenance-record.tsx:195`: `Edit` primary always; `Complete…` in ⋯. Phone: no sticky `Complete` | phone | medium |
| J2 | Tabs | Overview · Assets · Parts · History · Files (Overview: head word, `n of m checks clear`, rows, three facts) | Same set (`:179-183`) | match | - |
| J3 | Assets / Parts / Files lists | Checkbox rows, ⋯, bulk bars, words, `Show n more` | Assets = `RecordRows` (tag · customName · model, no status/⋯/bulk) (`:176`); Parts has its own tab with row ⋯ (`parts-tab.tsx`); Files = `FilesPanel` | different | medium |
| J4 | Page ⋯ | `Complete…`, **Start work, Send to QA, Mark parts arrived**, Print job sheet…, ─, **Cancel job…**, Delete job… (Reopen for completed/cancelled) | `buildMaintenanceRecordActions` (`row-actions/maintenance.ts:80-100`): Complete…, Reopen (completed only), Delete… | missing | medium |
| J5 | History | Discussion with note composer | `ActivityTimeline` (`:182`) | different | medium |

### Test & tag record
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| T1 | Tabs | Overview · Tests · History · **Files** | `test-tag-record.tsx:282-284`: Overview · Tests · History; **no Files tab** | missing | medium |
| T2 | Header | `TT-402`, derived word `18d overdue`, identity `TT-402 · Class I`, primary `Edit` (desktop) / sticky `Record test` (phone), ⋯ | primary = `Record test` (`:230`) with Edit as second button; word and identity line OK | different | low |
| T3 | Page ⋯ | Record test…, Print tag…, Book a test…, Open asset, Quick test in Scan, ─, Retire… / Delete permanently… (after retire) | `row-actions/test-tag.ts`: Schedule…, Retire / Reactivate, Print label, Export report, Delete (post-retire). No Open asset / Quick test in Scan | different | low |
| T4 | Tests tab | Readings against limits rows, `Record test` dialog with live Pass/Fail line, fail raises a repair job | `TestsTab` `RecordRows` of tests (`:163`); Record test navigates to `/test-and-tag/quick-test?id=` (`:229`), not a dialog on the record | different | medium |

### Category
| # | Area | Prototype | Live (file:line) | Kind | Severity |
|---|---|---|---|---|---|
| G1 | Tabs | Overview · Models · Kits · Subcategories (no History) | `category-record.tsx:144-148`: adds `History` (extra) | extra | low |
| G2 | Page ⋯ | Add subcategory…, Models list, Kits list, ─, Delete category… | `row-actions/category-record.ts:19-32`: Delete… only | missing | medium |
| G3 | Header word | `2 models without rates` / `Rates set` | `:50` `No rate` word - close | close | - |
| G4 | Lists | `Including subcategories` word, checkbox rows, ⋯, bulk | `ModelsPanel` with the `Including subcategories` control; kits/subcategories plain `RecordRows` | different | medium |

### Accepted deviations (gear)
- Kit state derived with the stored `INCOMPLETE` kept as the human-cleared "reported missing" marker (D75 amended 2026-11-24, `ux-unification-2026-10.md:2002`).
- Notes tabs dropped (D79) on records that were rebuilt (maintenance, T&T, category).
- Maintenance cost derived = parts + labour; absent below the job-cost line (D76, owner 2026-11-24).
- T&T record has a real Edit sheet (D80); a failed test's next due follows "Next due after repair" (owner D52).
- Category default T&T profile inherited by models (D77).

### Matches (brief)
- Maintenance, T&T and Category records use `RecordShell` with derived head word, `n of m checks clear` health, three fact columns, `Complete…`/`Reopen` with exact Undo, parts rows (D76), `Including subcategories`.
- Location edit/new/sheets are URL-driven (`?edit=1`); kit sheet likewise (`KitSheetHost`).

---

## Counts

| Surface | High | Medium | Low |
|---|---|---|---|
| Asset detail + sheets | 3 (A1, A2, A3) | 8 | 8 |
| Model detail + sheet | 5 (M1-M5) | 7 | 2 |
| People: shared | 1 (P1) | 4 | 1 |
| Client | 2 (C7, C8) | 6 | 3 |
| Crew | 3 (W4, W5 + shared P1) | 6 | 1 |
| Supplier | 1 (S4) | 4 | 3 |
| Order | 0 | 4 | 3 |
| Location | 4 (L1-L4) | 3 | 0 |
| Kit | 3 (K1, K2, K4) | 3 | 0 |
| Maintenance | 0 | 4 | 0 |
| T&T | 0 | 2 | 2 |
| Category | 0 | 2 | 1 |
