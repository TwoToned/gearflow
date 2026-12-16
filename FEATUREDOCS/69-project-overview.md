# Project Overview Tab (the job's home)

> _Owner: Jayden Nawotka · Last reviewed: 2026-12-11 (review quarterly — POLICY.md R-5.5)_

#1061 — the project detail's **home tab**. You land here, read the job's
state, then pick a tab to work in. Since 2026-12-11 it is **"Verdict and one next
step"** (the owner's approved direction A, mockups `Overview-A` and
`Overview-Phone`; DESIGN.md "a surface answers, it never dumps" names the job
Overview as an example to fix): a **Now** card that says where the job is in one
sentence and offers its one next step, **Before the gear leaves** (the readiness
checklist), four facts (**When · Where · Who · Money**) and **Recent** folded to
one line. No tiles, no margin. Red appears once (a blocker), amber only as a dot
or a count. Width is capped at 1080px.

**On the record-card kit, one size smaller (2026-12-11).** Every piece here is the shared kit
(`src/components/ui/record-cards/`, DESIGN.md "Record cards, one size smaller"): the Now card is a `lead`
`RecordCard` with a 22px `CardHeadline` (was `t-display` 32px, `border-2`, 26 × 28px padding) and small verbs;
Before the gear leaves is the kit's `ChecksCard` (`readiness-section.tsx` only maps the verdict onto its rows);
When · Where · Who · Money are `FactGrid` / `FactCard` (15px values, was 18px); the quiet links are `CardTextButton` /
`CardTextLink` (the old `overview-parts.tsx` is gone). Behaviour, words and gates are unchanged.

## History

- **#1061** made Overview the landing tab: a Readiness panel, Quote and
  Invoicing cards, a four-tile money strip and four context cards.
- **#1244** replaced the Readiness panel with a Work card; **`6bbdee8`
  (2026-10-17)** then deleted the work layer and the card with it, leaving the
  readiness rules and the Convex query with no UI consumer.
- **UX Phase 7** restored readiness, added the blocking-discussions
  and incidents rows, and replaced the cards and tiles with §6b's lines.
- **Direction A (2026-12-11, this doc)**: the lines read as an info dump (two money lines with nine text links,
  three fact columns, four Recent lines, all at one weight). Rebuilt as a Now card with ONE next step, a readiness
  card, four facts and a folded Recent. See "Keep · move · remove (direction A)" below.

## Layout

```
Job header (DetailHeader: status word · lock glyph · progress line)   ← page-level (every tab), unchanged
└── DetailLayout
     ├── TabStrip: Overview · Equipment · Packing n/m · Logistics · Finance · Tasks n/m · Notes · Files n · Versions n
     │    └── Overview  (overview/overview-tab.tsx, max-w 1080)
     │         ├── Now                    `Now` · one sentence · the facts it rests on · primary (+ one quieter verb)
     │         ├── Before the gear leaves  `· n to sort` · `6 of 7 ready` · failing rows · `n checks clear ▸`
     │         ├── When │ Where │ Who │ Money   four cards (phone: one `label … value` list)
     │         └── Recent                 `Recent · last change 1h ago by Mel ▸` · All activity ›
     └── Rail + drawer (Readiness · Schedule · Location · Team · Activity)   ← every tab EXCEPT Overview
```

**Every read happens ONCE, in `OverviewTab`**, and is handed down: readiness (`useProjectReadiness` →
`readinessVerdict`), the quote (`useQuoteView`: `quotes.revisionStateForProject` + `quotes.listForProject`) and the
invoicing (`useInvoicingView`: `invoices.listForProject` + `clients.getById` → `deriveInvoicingState` →
`invoicingMoneyWords`). The Now card and the facts render the same objects, so they cannot disagree, and the one-shot
double-booking read runs once per mount however many blocks show readiness.

## The Now card

`overview/now-card.tsx`, its words from **`jobNow`** (`src/lib/job-now.ts`, pure, unit-tested in
`src/lib/job-now.test.ts`). `jobNow` owns NO rule: it only decides, by the job's phase, which existing words come
first, and its verbs are existing writes and dialogs.

| Phase (status) | Headline | Under it | Primary · secondary |
|---|---|---|---|
| Enquiry, Quoting, Quoted · nothing sent | `Send Brag the quote` | `v1 · $337.15 incl. GST · not sent yet` | `Send quote` (`SendQuoteDialog`) |
| … quote sent | `Waiting on Brag to accept the quote` | `v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan`, the drift line when the job no longer matches it | `Mark accepted` (`AcceptQuoteDialog`) · `Copy a chase` (copy-only, D54; `chaseSummary` with the frozen total) |
| … expired / declined | `The quote to Brag has expired` / `Brag declined the quote` | the quote line | `New version` (the rail's `quoteWrites.newVersion`), or `Send the new version` while a draft is open · `Copy a chase` (expired) |
| … no client | `Add a client to quote this job` | | `Add a client` (the job edit sheet) |
| Awaiting payment, or an accepted quote | `Waiting on Brag to pay` / `Issue the draft invoice` / `Invoice Brag the deposit` / `Invoice Brag the balance` | `invoicingMoneyWords` (`$5,000.00 outstanding · INV-0041 due 20 Nov`) | `Record payment` / `Open Finance` / `Raise the deposit` · `Invoice in full` / `Raise the balance` (the existing `RecordPaymentDialog`, `CreatePartialInvoiceDialog`, `invoices.create` draft) |
| Confirmed, Prepping | `readinessVerdict`'s headline (`Prep is held` in red, `Not ready for prep yet`, `Ready for prep`; `Prep is under way` while Prepping and clear) | the blockers' lead when held, else `Gear goes out Thu 31 Dec` | the first failing check's own `fix` (`Open the discussion`, `Equipment`, …), or `Open in warehouse` when everything is clear |
| Out, On site | the state sentence (`Out — the gear has left the warehouse.`) | `Due back Fri 1 Jan` | a failing check's fix, else `Open in warehouse` |
| Returned, Completed, Invoiced | gear still out first (`Completed — but some gear is still out.`), then any money left (as above), else the state sentence | the money's own words (`Paid in full · $23,880.00 of $23,880.00`) | the warehouse / the money verb, or none |
| Cancelled | the state sentence | | none |

A verb is ABSENT for a caller whose role the server would refuse (`CanDo`: `invoice:create` to send, revise or raise,
`invoice:update` to accept or record a payment, `project:update` to edit); never disabled. While an input the phase
needs is loading, the card says `Working out where this job is…`, never a guess. `unknown` readiness never reads as
Ready (the verdict decides). The money in the card is the quote's FROZEN snapshot total for a sent quote, the
project's live total only for a never-sent draft, to the cent.

**The context rail + drawer (UX fidelity L1, prototype `renderRail()`).** On every tab
except Overview, from `md` (800px) up, `JobContextRail` is a sticky 40px icon rail
(Readiness · Schedule · Location · Team · Activity; 36px buttons with `aria-label`,
`aria-pressed`) and a 300px drawer beside it. The drawer is CLOSED by default so
the Equipment table keeps the full width (the old always-open 340px sidebar pushed
Disc./Total/⋯ out of view at 1440); clicking an icon opens its panel, clicking the
active icon closes it. The open panel is remembered per tab in component state, not
storage. The drawer bodies are the existing `ScheduleSection` / `LocationSection` /
`TeamSection` / `ActivitySection`. **Readiness** reads the Overview's own inputs
(`useProjectReadiness`, `readinessVerdict`): its icon carries a red dot only when a
check is `blocking` or `warning`; an `unknown` check shows no dot, is listed with the
things to sort and never counts as clear; rows route through `useReadinessFix` to the
tab that owns the fix. A template offers only Location and Team. On a
phone (< 800px) it renders NOTHING (mobile audit 2026-12-13): the old stacked sections
repeated Overview's facts under every tab and left a blank band before the content. The
"put gear on the job" coaching tip now sits above the tab panel (it lived in the sidebar).
`src/lib/job-rail.ts` holds the panel list and the dot rule.

**Phone header (L3).** `DetailHeader`'s opt-in `phone` prop renders back chevron · title ·
one meta line (`#no · Status · dates · vN live`) · ⋯, then the tab pills (hosted by the header
on a phone, `JobHeader` `phoneTabs`); the progress line and the full-width primary render only
on the Overview tab, under the pills; Documents, Edit and Set status fold into the ⋯ (`jobPhoneMenuSpec`,
gating unchanged from `src/lib/job-header.ts`). The tab strip becomes pills below `md`
(`TabStrip phonePills`). Desktop is unchanged.

**The context lives in the rail, not a sidebar, on every tab except Overview** (#1063). On Overview
that same content IS the page (When · Where · Who and Recent); rendering both
would show the same facts twice. The facts are shaped once in
`src/lib/project-context.ts` (`projectScheduleRows`, `directionsHref`) and shared
by both renderings (R-3.1). The rail's Schedule prints the rental span through
`rentalSpanText`: `Not set` with no start, ONE date for a single-day job (never `5 Dec – 5 Dec`)
or a missing end, otherwise `from – to`.

**The header's progress line and lock glyph stay above the tabs** (FEATUREDOCS/10
"Project Detail Page Layout"): they change what you can do in every tab.

**Overview is the landing tab, but `?tab=` still wins** (#992). The tabs are
CONTROLLED because a failing readiness row navigates you to the tab that fixes
it; the keys and aliases live in `src/lib/job-tabs.ts`. A template shows only
its facts (Where, Who): no readiness, money or activity.

## Readiness

`overview/readiness-section.tsx`, given the verdict `OverviewTab` computed from `useProjectReadiness`
(`src/hooks/use-project-readiness.ts`). The rules are
`src/lib/project-readiness-checks.ts`; how they read is
`src/lib/job-readiness-verdict.ts` (its `failing` list is every failing check worst first, blockers included, and
`total` is how many ran).

**Before the gear leaves** (Enquiry → Prepping), one card:

- **Head** — `Before the gear leaves · 1 to sort` (the count red when a blocker holds prep, amber otherwise;
  `· all clear` in green), and on desktop a mono `6 of 7 ready` (passing checks of all that ran: an `unknown`
  check is never counted ready).
- **Rows** — every failing check, worst first (blocking, unknown, warning; fixed order within a severity): a
  severity dot, the finding, and its fix as a link on the right (`Open Packing ›`); the whole row is one button to
  the surface owning the fix (on a phone a `›`). Three shown; `and n more ›` expands.
- **Clear** — `6 checks clear ▸`, folded: opened, the passing checks by name.

The verdict's headline (`Prep is held` / `Not ready for prep yet` / `Ready for prep`) and the blockers' lead are
the Now card's words while the job is Confirmed or Prepping, so they are not repeated in this card.

**From Out onward** (Out, On site, Returned, Completed, Invoiced, and
Cancelled) the checklist has done its job: the Now card says the state sentence
(`Out — the gear has left the warehouse.`), and this card lists only a failing
**incidents**, **blocking discussions** or **gear still out** row, titled `Still open · n to sort`; it is ABSENT
when none fail. A job at Returned / Completed / Invoiced with lines still out never says
`closed out` or `the gear is back`: it reads `Completed — but some gear is still out.`
with the `n lines still out` row (closing never returns gear; it stays an overdue return).

| Check | Source | Severity | Fix (link) | Dropped when |
|---|---|---|---|---|
| Gear short / would be short | `projectReadiness.forProject` | `blocking` (hard) / `warning` (pencilled) / `unknown` (no dates) | Equipment; no dates → edit page | never |
| Assets double-booked | `reservationConflicts.projectConflicts` (ONE-SHOT) | `blocking`; `unknown` until it answers, on failure, or with no dates | Equipment (the swap); no dates → edit page | never |
| Blocking discussions hold prep (from Out onward: "n blocking discussions open", holds further send-out) | `collaboration.getProjectBlockingSummary` (the header's subscription) | `blocking`; `unknown` while the count loads (never dropped, so it can't read "Ready" early) | the comments panel | never |
| Services not confirmed / short of crew | `forProject` | `warning` | Logistics | no active services |
| Crew unconfirmed | `forProject` | `warning` | Logistics | no crew assigned |
| Lines unpriced (the rows the Equipment tab marks `Unpriced`: a blank price, or one forced to $0 under a price lock; one rule, `convex/lib/unpricedLine.ts`, so the Overview can never say "Every line is priced" beside an `n unpriced` category; `$0` is a price) | `forProject` | `warning` | Equipment | never |
| Lines not planned (no container) | `forProject` | `warning` | Packing | no plannable equipment |
| Open incidents on this job's gear | `forProject` (`incidents`, bounded) | `warning` | the job's warehouse page | never |
| Gear still out (`gearOut`) | `forProject` (`gearOut`: `gearStillOutCount`, the close-out heads-up's own count, read only at Returned / Completed / Invoiced) | `warning` (`57 lines still out`); `pass` `All gear is back` | the job's warehouse page | any status before Returned (`gearOut: null`) |
| Overdue tasks (UX Phase 10) | `forProject` (`tasks`, bounded, needs the caller's clock: `useReadinessArgs`) | `warning`; `unknown` with no clock or a truncated scan with none | the `Tasks & notes` tab | never |
| Paperwork (owner decision 2026-12-02) | `forProject` (`paperwork`: `{ required, onFile, truncated }`, bounded) | `warning` (`Missing: Risk assessment`); `unknown` when not read yet or the scan was cut with something missing; `pass` reads `Risk assessment and Contract · PO on file` | the Files section of `Tasks & notes` (`ReadinessFix` `{ kind: "files" }`) | the job's TYPE has no required categories, or the job has no type |

**Paperwork is a per-job-type checklist, stored as the LIST and derived as the verdict.** Settings →
Operations → **Job paperwork** (`/settings/job-paperwork`, one row in `settings-registry.ts`) lists, per
existing job type, the existing FILE categories (`ProjectMediaType`: floor plan, site map, client brief,
risk assessment, contract · PO, CAD, photo; never `OTHER`, and never `QUOTE`/`INVOICE`, which Finance stores
itself) that type needs on file. The list lives in the small `jobTypePaperwork` table (one row per org and
type; `convex/lib/jobPaperwork.ts` owns the allow-list, the canonical order and `readPaperwork`). The write,
`jobTypePaperwork.setNative`, is `orgSettings:update`, records one `recordFieldEdit` audit row, and its exact
Undo `undoSetNative` takes ids only (author, server window, once, compare-and-set on `categories`, and the
restored list re-passes the allow-list). A file only counts when its stored file still exists, as in the Files
list. Never store a per-job "paperwork complete" flag.

**Phase 10 must not build the blocking-discussions row again** — it moved into
Phase 7 (overseer ruling Q4).

### Rules that are load-bearing, not cosmetic

- **`unknown` never counts as clear.** A dateless job can't be checked for gear
  or double-booking; an unanswered or failed one-shot detection is "not checked
  yet", never "No assets double-booked".
- **Hard vs pencilled get different sentences** ("Gear short for this window"
  vs "would be short if you confirm").
- **A row that doesn't apply doesn't render at all** (no services, no crew,
  nothing to plan). Don't conflate "N/A" with `unknown`.
- **Services and crew are separate rows** (#1063): the WORK vs the PEOPLE.
- **`DECLINED`/`CANCELLED` are settled-no**, not unconfirmed; a service is "not
  confirmed" only while `PLANNED`.
- **Every failing row carries its `fix`** (`ReadinessFix`: a tab, the edit page,
  the warehouse page, or the discussion). The section never fixes anything.

### The reads

- `projectReadiness.forProject` is a **live subscription** (bounded,
  referenced-only reads, R-9.8). Its `incidents` section (UX Phase 7) reads
  `maintenanceRecords` through the existing `by_projectId` index (the project is
  already org-checked; the index is global, so any row whose `organizationId`
  isn't the caller's org is dropped), NEWEST first (`.order("desc")`), takes at
  most 201 rows and returns `{ openCount, truncated }`. A truncated scan with
  open incidents prints `n+` (e.g. `3+`, `200+`); a truncated scan with NONE
  open in the newest 200 is `unknown` ("Open incidents not fully checked"),
  never `0+` and never a pass. No schema change. Open = `incidentType` set, status neither
  `COMPLETED` nor `CANCELLED`. This replaced the `OpenIssuesBadge`, which
  subscribed to the org's whole `maintenanceRecords.list`.
- `reservationConflicts.projectConflicts` is **one-shot** (a `convex.query` in
  an effect, once per job per mount): it scans the org's booking graph
  (`loadOrgGraph`), the R-8.3.3 exception in `docs/exceptions.md`, renewed to
  2027-02-21.
- The blocking count is the same `getProjectBlockingSummary` subscription the
  header ⋯ holds (same args, one subscription).
- The section waits only on `forProject`; the other two may lag and their rows
  say so.

`forProject` reports the job's **real** status; `overbookingBoard.confirmImpact`
keeps owning "what would break if I confirmed" (it simulates `CONFIRMED`). Both
read the same aggregation core.

## Money

_Direction A: the money is the Now card's line while it is the next step, and the `Money` fact always (below).
The quote and invoicing READS are `overview/quote-card.tsx` (`useQuoteView`, `quoteStateWords`,
`quoteDetailWords`, `QuoteDriftLine`) and `overview/invoicing-card.tsx` (`useInvoicingView`); the two lines and their
text links described next were the UX Phase 7 layout and are gone from Overview (every verb they offered beyond
the next step lives on the Finance tab; see the keep · move · remove table). The money rules below still hold._

The UX Phase 7 lines printed **exactly what the #1061 cards printed**, to the cent (a sent
$1,240.50 matches its stored PDF), with "inc GST" on the quote, the outstanding
figure whatever it is (`$0.00` and `$0.40` included), and the derivation's own
"Fully invoiced" / "Job total not set" reason when nothing can be raised. "Fully invoiced"
needs at least one issued invoice: a $0 job with none reads `Nothing invoiced yet` and no
next line (the Finance tab's Invoiced tile says `nothing to raise`), never both at once.

- **Quote** — `$23,880.00 inc GST · v3 sent 4 Nov · valid until 4 Dec` (day and month only, no
  year; `· expires today` on its last day; or `v3 accepted`,
  `v2 · not sent yet`, …), a drift line when the job no longer matches the sent
  version (`see what changed ›` → Finance), then text links: the next move
  (`Send quote` for a never-sent draft, `Record accept` for a sent one, never
  both), `PDF` (only when stored bytes exist, #987), `All revisions`
  (`QuoteManagerDialog`), `Finance ›`. A sent quote's amount is the **frozen
  snapshot total**, never live pricing; only a never-sent draft shows the live
  total.
- **Invoicing** — exactly what `deriveInvoicingState` says: its headline label
  and outstanding (`Awaiting payment · $5,000.00 outstanding`), then invoiced to
  date, paid (when non-zero) and not yet raised (past half a cent), then the last
  invoice out (`Last: INV-0041 deposit issued 8 Nov`); nothing raised reads
  `Not started · Hilton's partial invoices default to 25%. Nothing raised yet.`
  Then `+ Invoice ▾` (partial / remaining
  balance, only while something is left to raise), `Record payment`,
  `All invoices` (`InvoiceManagerDialog`), `Finance ›`. No client → "Assign a
  client to this job to raise quotes and invoices."
- **Merged in Phase 10 (slice A):** `computePaymentProgress` now calls
  `deriveInvoicingState` (one derivation: a credit note folds into the total and is never
  "an invoice sent"). `deriveInvoicingState` gained `Deposit paid` (a paid DEPOSIT with the
  rest still to raise) and `Overdue` (D56: outranks Partially paid; needs the optional `now`
  argument, the card passes `useStableNow()`). The per-invoice word is
  `invoicePillState` in `convex/lib/invoiceOverdue.ts`.
- **No invented gates**, and these lines are not a second quote rail: recall,
  correction, reprice, issuing, voiding, crediting and Xero all stay on Finance;
  the dialogs here are the SAME components `ProjectQuoteRail` uses.

## When · Where · Who · Money · Recent

`overview/context-cards.tsx` (`OverviewFacts`, `OverviewRecent`). On desktop four quiet cards in a row from `xl`, 2 × 2 below it (never 3 + 1 with
Money orphaned; a label, ONE bold value, one muted line, one link); on a phone one bordered `<dl>` of `label … value` rows (the link is dropped
except where the value IS the fix: `Add venue`, `Set dates`). A template shows only Where and Who.

- **When** — `Thu, 31 Dec – Fri, 1 Jan` (`rentalDatesLabel`), then `2 days · no separate job window` (or the job
  window rows, `projectScheduleRows`), `Edit dates` (the job edit sheet). No dates: `No dates yet` · `Set dates`.
- **Where** — the venue, then address · access note, `Directions ›` (`directionsHref`) or `Edit venue` with no pin.
  No venue: `No venue yet` · `The docket prints it once set` · `Add venue`.
- **Who** — the client (a link to the client), then `PM Jayden Cole · crew 5 · 2 unconfirmed · Site Priya Shah 0412…`
  (crew from `forProject`, the same subscription), `Logistics ›`. PMs are edited in the job edit sheet (the inline
  `ProjectManagersPanel` toggle is gone from Overview; the rail on other tabs keeps it).
- **Money** — the quote's figure to the cent (a sent quote's frozen total; a never-sent draft's live total; `No total
  yet` when there is none, never `$0`), then `invoicingMoneyWords`' line (`Nothing invoiced yet · Brag pays 25% up
  front`, `$5,000.00 outstanding · INV-0041 due 20 Nov`), `Finance ›`. No client: `No client to invoice yet`.
- **Recent** — folded to ONE line: `Recent · last change 1h ago by Mel ▸` with `All activity ›` beside it (phone:
  `Last change 1h ago ▸` · `Activity ›`); opened, the newest four lines and `Discussion ›`. Absent on a job with no
  history. It is the AUDIT LOG, not the sidebar's Activity (that is the
  collaboration feed): `activityLog.recentForProject` (bounded: `by_organizationId_projectId`,
  newest first, `take(limit ≤ 20)` — never `listByEntity`, which collects a
  project's whole history). It reads 12 and shows at most four LINES: consecutive identical rows fold into one
  (`· 4 times`), a status enum reads as its label, `line(s)` is pluralised, and the job calls itself `the job`
  (`src/lib/recent-activity.ts`, also used by every record's `RecentBlock`; the stored summary is untouched). `All activity ›` (→
  `/activity?entityType=project&entityId=…`) shows only when the NAV would show
  `/activity` (the `reports` gate, `useNavItems`), so it is never a dead link.
  `Discussion ›` opens the header's comments panel, lifted to the page so both
  open the ONE panel.
- **Phone:** every text link carries `.tap-area` (globals.css), a ≥ 44×44px hit
  box that doesn't change the line (`mobile-compliance.test.ts` pins it); readiness rows and disclosures are 44px.

## Keep · move · remove (direction A, 2026-12-11)

| Was on Overview (UX Phase 7) | Now |
|---|---|
| Readiness verdict headline + lead | the Now card's headline while Confirmed / Prepping; the card's head says `· n to sort` |
| Readiness rows (three, `and n more`) + micro clear line | `Before the gear leaves` rows (all failing, three shown) + `n checks clear ▸` folded |
| Quote line: amount, state words, drift | the Now card's line in the quote phase (with the drift line), the Money fact's figure always |
| Quote links: `Send quote` / `Record accept` | the Now card's primary (`Send quote` / `Mark accepted`) |
| Quote links: `PDF`, `All revisions`, `New version` | Finance tab (`ProjectQuoteRail`); `New version` is also the Now card's step for an expired / declined quote |
| Invoicing line (outstanding, next) | the Now card's line in the money phase, the Money fact's line always |
| Invoicing links: `+ Invoice ▾`, `Record payment`, `All invoices` | the Now card's money step (`Raise the deposit` / `Invoice in full` / `Raise the balance` / `Record payment`); everything else on Finance (`ProjectInvoiceLedger`) |
| When / Where / Who columns, `Edit`, PM `Change` | the four facts; Edit via `Edit dates` / `Add venue` and the header's `Edit`; PMs in the edit sheet |
| Site contact email | the rail's Team panel and the edit sheet (the Who line keeps name + phone) |
| Recent (four lines) | folded to one line; the four lines when opened |

**One red verb per screen (owner ruling, 2026-12-11).** The header's `Advance to …` is still there on every tab
(the phone needs it inline under the progress line), but on Overview, while the Now card shows its own red primary,
it renders as the quiet `line` button. The Now card says so through `NowCard`'s `onPrimaryShown`: a tiny marker
mounted beside the primary INSIDE its permission gate reports `true` on mount and `false` on unmount, so a primary
the caller can't use (absent) never quiets anything. `OverviewTab` passes it up as `onNowPrimaryShown`; the page keeps
the flag and hands `advanceQuiet={activeTab === "overview" && nowPrimaryShown}` to `JobHeader`, which sets
`DetailHeader`'s additive `primary.quiet`. It reads the same `jobNow` result the card renders, never a second
derivation. Every other tab, and an Overview whose Now card has no primary (a cancelled job, a closed-out one), keeps
the red Advance.

**Not changed:** the rest of the job header (`job-header.tsx` / `DetailHeader`); the job context rail on every other
tab; every readiness rule and read.

## Keep · move · remove (UX Phase 7, history)

| Was on Overview | Now |
|---|---|
| Readiness panel (deleted in `6bbdee8`) | restored as the readiness section, + blocking discussions, + incidents |
| Open-issues badge (top of Overview after slice A) | the incidents row; badge deleted with its org-wide subscription |
| Quote card (amount, revision, sent, valid until, drift, Send / Record accept, View PDF, All revisions) | the quote line, same facts and the same dialogs as text links |
| Invoicing card (outstanding, invoiced, paid, not yet raised, last issued, + Invoice ▾, Record payment, All invoices) | the invoicing line, same derivation and dialogs |
| Tile **Equipment** (equipment revenue) | Finance tab › Financial summary "Equipment"; the line totals on Equipment's footer (Subtotal · Discount · Tax · Total) |
| Tile **Services** (charge · cost) | Logistics tab footer: `On quote`, and with show cost `Cost` + `Margin` |
| Tile **Crew** (labour cost · count) | Finance › Financial summary "Labour"; crew count on Overview's Who line and on Logistics |
| Tile **Total** | the quote line's amount; Equipment footer `Total`; Finance summary |
| Margin (never on Overview by default, §6b) | Equipment `Show margin` (Cost column), Logistics show cost (`Margin` line), Finance summary margin bar |
| Schedule / Location / Team / Activity cards | When / Where / Who / Recent; the sidebar on other tabs unchanged |

## Architecture

```
convex/lib/projectReadiness.ts      — pure aggregation (no ctx.db), incl. computeProjectIncidentReadiness
convex/projectReadiness.ts          — the `forProject` query (bounded reads, R-9.8)
src/lib/project-readiness-checks.ts — severity / wording / fix target per row (plain module)
src/lib/job-readiness-verdict.ts    — verdict, lead, rows, failing, clear, state sentence (plain module)
src/lib/job-now.ts                  — the Now card's sentence, line and verbs by phase (plain module, no rule of its own)
src/lib/project-invoicing-state.ts  — invoicing position + next step
src/hooks/use-project-readiness.ts  — fans three sources into one check list; the one-shot conflicts read
src/lib/project-context.ts          — schedule rows + directions, shared by BOTH renderings
src/components/projects/job-context-rail.tsx — icon rail + drawer (every tab but Overview; md and up, nothing on a phone)
src/components/projects/project-context-rail.tsx — the Schedule / Location / Team / Activity sections
src/lib/job-rail.ts                 — rail panels + the Readiness dot rule
src/components/projects/overview/{overview-tab,now-card,readiness-section,quote-card,invoicing-card,context-cards,overview-parts}.tsx
```

Tests: `convex/projectReadiness.test.ts` (incidents through `by_projectId`,
org-mismatch rows dropped), `convex/lib/projectReadiness.test.ts`,
`src/lib/__tests__/project-readiness-checks.test.ts`,
`src/lib/job-readiness-verdict.test.ts`, `src/lib/job-now.test.ts` (every phase, `unknown` never Ready), and the jsdom
`overview/__tests__/overview-tab.smoke.test.tsx`, which clicks every Now verb (Mark accepted, Copy a chase, Send
quote, Record payment, Raise the deposit, Invoice in full, Open the discussion, Open in warehouse), the readiness rows
and `and n more ›`, every fact link, and proves the double-booking read runs once for the whole tab. `src/app/(app)/projects/[id]/__tests__/page-size.test.ts`
keeps the page at or under 800 lines.

### One rule, one home (R-3.1)

The readiness query does **not** re-implement a check that already has a home:
double-booking stays `reservationConflicts.projectConflicts`, blocking
discussions stay `getProjectBlockingSummary`. Stale auto-pricing stays the
Finance tab's `StalePricingBanner` and is deliberately not a readiness row.

## Code-split tabs

The job page (`src/app/(app)/projects/[id]/page.tsx`) ships with Overview, the header and
the rail. Every other tab (Equipment, Packing, Logistics, Finance, Tasks & notes, Versions)
and the `?edit=1` sheet come from `src/components/projects/job-tab-panels.tsx`, each a
`next/dynamic` chunk with a `Skeleton` placeholder. Before this the page imported all of
them, about 4 MB of source (Equipment alone 2.7 MB), so a phone downloaded and parsed every
tab before it could show Overview: Android soft navigations to a job measured p50 1.65 s
against 0.25 s on desktop (PostHog, Dec 2026).

`usePreloadJobTabs` fetches all those chunks once the job has loaded and the browser is
idle (skipped under Save-Data), so switching tabs rarely waits. The edit sheet mounts only
while `?edit=1` is on the URL. Overview stays static because it is the default tab.

## Related

### UX fidelity pass (2026-11-30)

- The quote line prints `v3 accepted Thu 6 Nov · PO 77812` (the live quote row's `acceptedAt` / `acceptanceRef`) and
  offers `New version` (the Finance rail's own `quoteWrites.newVersion`, absent while a draft is open).
- `rentalDatesLabel` is `Thu, 12 – Sat, 14 Nov · 3 days` (month once when shared). The start is the locale's own
  weekday-day-month pattern with the month cut out (`formatWeekdayDay`), so both ends punctuate alike: never
  `Thu 12 – Sat, 14 Nov`.
- **Where access note** (backend lane BK-J): `projects.accessNote` (optional, ≤ 500 chars; also on `projectVersions`
  and in `PLAN_FIELDS`, so a version carries it), edited in the job edit sheet's Where section and shown under the
  address in Overview's Where column.
- **Move the services and crew calls with the dates**: the job edit sheet shows a switch (on by default) when the edit
  was a WHOLE move (`wholeMoveDays`, the same calendar-day delta `shiftWindowWithRental` uses; a one-sided change such
  as an extension offers nothing). The move is ONE write, `projectRetimeWrites.retimeNative` (live-version services,
  every crew call and its per-day shifts, shifted by whole UTC days). It sends NO crew mail, leaves each call's status
  alone and never moves logged time entries. Its exact Undo (`undoRetimeNative`, ids only) reads the forward audit row
  (author, server window, once, and every moved row still exactly where the move left it). The sheet's one toast
  Undo reverses the retime and then the date edit.
- **Invoicing words** are `invoicingMoneyWords` (`src/lib/project-invoicing-words.ts`), read-only over
  `deriveInvoicingState` (`Deposit paid` is its `DEPOSIT_PAID` headline; nothing is stored). The strip's
  `computePaymentProgress` already calls the same derivation: there is ONE.
  An invoice past its due day reads `INV-0042 overdue (due 20 Nov)` (the state's own `overdueInvoices`, so the line
  agrees with Home's `invoices overdue`); before then it reads `INV-0042 due 20 Nov`.
- Still not built: a paperwork readiness row (which documents a job requires is not defined: owner question in the
  hand-back), an Overview margin toggle (§6b keeps margin off Overview), and the dedicated Edit-dates sheet (Edit dates
  opens the job edit sheet).

- [10 — Projects](./10-projects.md) · [62 — Lifecycle locks](./62-project-lifecycle-locks.md)
- [64 — Incident reporting](./64-incident-reporting.md) — the incidents the row counts
- [65 — Overbookings & Gaps board](./65-overbookings-gaps-board.md) — the org-wide sibling
- [66 — Finance: quotes, invoices, Xero](./66-finance-quotes-invoices-xero.md)
