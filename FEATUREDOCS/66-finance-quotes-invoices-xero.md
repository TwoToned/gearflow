# Finance — Quotes, Invoices, Client Payment Profiles, Xero Integration

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-31 (review quarterly — POLICY.md R-5.5)_

> **#1160** — sending a quote now also advances the project to `QUOTED` by
> itself (org-configurable, on by default). `sendNative` returns
> `autoStatusChange` when it acted and the pre-#1160 `offerStatusChange` only
> when the org opted out, so the two are never both set. Accept/decline are
> unchanged: `CONFIRMED`/`CANCELLED` stay offers. See
> [76 — Project Status Automation](./76-project-status-automation.md).

> **#1236** — the finance verbs now drive the lifecycle. Accepting a quote or
> issuing an invoice moves the project to the new `AWAITING_PAYMENT` status;
> recording a payment that settles an invoice **in full** moves it to
> `CONFIRMED`. `markAcceptedNative` reports `autoStatusChange` when it acted and
> keeps the old `offerStatusChange: "CONFIRMED"` only for an opted-out org.
> "Deposit invoice sent" and "deposit paid" are NOT statuses — they are derived
> from these very rows. See
> [77 — The Money Phase](./77-money-phase-lifecycle.md).


WS1 of #934 (#940) — the finance model. **RVLT Flow owns quote + invoice
generation; Xero owns the ledger, payment collection, and reconciliation.**
This reverses the earlier "no Flow-side finance" stance recorded in
`docs/designs/app-cleanup-unification.md` (P8/P9 — see that doc's reversal
note); `docs/ROADMAP.md` ("Finance repositioned") is the up-to-date decision
record. RVLT Flow still does **not** collect payments, run AU GST/BAS
reporting, or email documents to clients — those stay Xero's job.

## Architecture

```
Project (recalc-owned pricing) → Quote revision (snapshot, versioned) → PDF
                                → Invoice (Flow-numbered) → InvoiceLine (resolved Xero coding)
                                     → Xero draft invoice (push)
                                     → Payment (Flow-recorded, against an ISSUED invoice)
```

- **Quote revision** (`quotes` table) — see "Quote revisions (#986)" below.
  Sending freezes the project's CURRENT server-computed pricing (never trusts
  client-supplied money — R-9.3) into an immutable row.
- **Invoice** (`invoices` table) — `kind`: `FULL | DEPOSIT | BALANCE |
  CREDIT`. Created as `DRAFT`; `invoiceNumber` is assigned only at `issueNative`
  (the ONE numbering moment — drafts stay unnumbered). Immutable once
  `ISSUED` — a correction is `VOID` + reissue, or a `CREDIT` invoice.
  `paymentStatus` (`UNPAID | PARTIALLY_PAID | PAID`) and `amountPaid` are
  DERIVED by `paymentsWrites.recomputeInvoicePaymentState` from this invoice's
  own non-voided `payments` rows (#1055) **and** the invoice-level state the
  Xero payment sync reads back (`xeroStatus`, `xeroAmountPaid`,
  `xeroAmountCredited`, `xeroAmountDue` — FEATUREDOCS/82 "Xero payment sync"):
  paid = max(Flow paid, Xero paid), so one payment recorded in both counts
  once; Xero `PAID`, or paid + credited ≥ total, reads `PAID`.
- **InvoiceLine** (`invoiceLines` table) — snapshot rows under an invoice.
  `PARENT_JOIN` for org-export (no `organizationId` column — joined via
  `invoiceId` into the already org-scoped `invoices` row, same pattern as
  `supplierOrderItems`/`subHireItems`). Carries the RESOLVED
  `xeroAccountCode`/`xeroTaxType` per line, frozen at push time — an issued
  invoice's coding never changes retroactively when a model/kit/category
  mapping is edited later.
- **Payment** (`payments` table, #1055) — a bookkeeping record against an
  `ISSUED` invoice: amount, method, reference, date received, notes. Not a
  client-facing document (no PDF), so the "never delete a finance artifact"
  rule below doesn't apply to it directly — but it's still never hard-deleted,
  only voided (`paymentsWrites.ts voidNative`), so the audit trail never loses
  a record of money that was recorded in error. Voiding a payment recomputes
  the parent invoice's `amountPaid`/`paymentStatus` in the same mutation.

### Money is never hand-typed

`convex/lib/financeSnapshot.ts` `buildFinanceLines` is the SINGLE shared
line-breakdown builder behind both `Quote.snapshot` and `Invoice`/
`InvoiceLine` — it mirrors `recalcProjectTotals`'s own revenue-counting
rules (priced groups bill as one line, unpriced-group extras only when
`isCustomItem`/sub-hire, etc.) so a quote/invoice's lines always sum to the
totals `recalc.ts` already stored on the project. This is the DATA-MODEL
snapshot, not the PDF's own line structuring (`structure-line-items.ts`,
unchanged) — that pipeline stays presentation-only.

**A line's DESCRIPTION resolves the same way the PDF pipeline already
does.** Live bug: a pushed Xero invoice showed an equipment line simply as
"Line item" instead of e.g. "USB Pro DI". Equipment/kit lines are usually
added by picking a model/kit, not by typing a description — `projectLineItems.
description` is commonly unset, and the model/kit's OWN name is the
canonical source (`structure-line-items.ts` already resolves `model?.name ??
description` for exactly this reason). `buildFinanceLines` used to check
only `description`/`groupName`, so any model-linked line with no hand-typed
description fell straight through to the literal fallback string. It now
resolves the line's `modelId` (or, for a kit-PARENT line — `kitId` set,
`isKitChild` false — its `kitId`) to that doc's `name` as an ADDITIONAL
fallback, ahead of `groupName`: `description || modelOrKitName ||
groupName || "Line item"`. A hand-typed `description` still always wins
(unchanged) — this only fixes the case that was silently broken.
`buildFinanceLines` now takes `orgId` (both call sites already had a
`project`/`fields.organizationId` in scope) so the model/kit lookup —
`by_cuid`, a GLOBAL index — is org-checked before its name is trusted
(R-8.4.3); a cross-org id falls through to the same "Line item" default
rather than leaking a foreign org's model name.

- **FULL** invoice: the project's full `subtotal`/`taxAmount`/`total`, full
  line breakdown. Offered as "Remaining balance" the first time anything is
  invoiced on a project (nothing raised yet).
- **DEPOSIT** invoice — user-facing label **"Partial balance"** (renamed when
  the rigid deposit-then-balance sequencing was dropped, see "Invoice menu:
  partial + remaining balance" below; the Convex `kind` value is unchanged):
  either a % of the tax-**inclusive** total (matches the pre-#940 display
  math, still the default), or — #1055 — a fixed dollar amount. `depositMode`
  (`"%" | "$"`) records which one was entered; absent = `"%"` (every
  pre-#1055 row, same "absent means the only mode that existed" convention
  `discountMode` established). Both compute the SAME proportional GST
  fraction from the project's tax rate — a real tax invoice either way, not a
  placeholder line. **Not capped at one per project** — a project can carry
  several partials before the remainder is raised. Both `$` and `%` modes are
  capped at what's actually LEFT to invoice (project total minus every prior
  non-VOID DEPOSIT/BALANCE invoice's total, `priorPartialTotal` in
  `invoicesWrites.ts`), not the full project total again — rejected
  server-side if the entered amount/percentage would push the running total
  past the project's worth. % defaults to the client's `profileDepositPercent`
  (or 25) when not overridden at creation; `depositAmount` has no such
  default — it must be entered.
- **BALANCE** invoice — user-facing label **"Remaining balance"**: server-
  computed as `total - Σ(non-VOID DEPOSIT/BALANCE invoices)`, never a
  client-supplied figure. This nets against every prior partial's `total`
  regardless of whether it was entered as `%` or `$` — no special-casing
  needed for the mix. Rejected server-side (`INVALID_STATE`) when nothing is
  left to invoice, rather than creating a pointless $0 invoice.
- **CREDIT** invoice: negates an already-`ISSUED` invoice's amounts
  (`creditForInvoiceId` back-reference).

`depositPaid`/`invoicedTotal` on the **project** are DERIVED in
`recalcProjectTotals` (summed from this project's `ISSUED` invoices — see
"Derive, don't hand-type" below), not the invoice-level fields above.

**The PDF a DEPOSIT/BALANCE/CREDIT invoice renders is THIS invoice's own
snapshot, not the live project.** A pre-existing bug (fixed alongside the
invoice-menu redesign above) meant the render pipeline had no concept of an
individual invoice row — every "invoice" PDF, preview or stored artifact,
showed the whole project's total/breakdown regardless of kind. See
FEATUREDOCS/13's "`invoice` rendering is keyed to a SPECIFIC invoice" for the
fix (`invoiceId` threaded through `generatePdf`/`buildDocumentData`,
`convex/financeArtifacts.ts invoiceArtifactContext`).

### Invoice lines are tax-EXCLUSIVE: `sum(lineTotal) === the taxable base`

Every invoice kind holds one invariant: **the lines add up to the amount Xero
charges tax on** — the invoice's TAXABLE BASE, `total - taxAmount` — with
`taxAmount` sitting on top of it.

Deliberately not `subtotal`. For `DEPOSIT`/`BALANCE`/`CREDIT` the two are the
same number by construction, but for a `FULL` invoice `subtotal` is the
**pre-discount** project subtotal: `recalc.ts` applies `discountPercent` after
summing the rows (`taxableAmount = subtotal - discountAmount`) and `invoices`
has no discount column, so on a discounted project `subtotal + taxAmount ≠
total` on the row itself. `assertLinesReconcileWithTaxableBase`
(`src/server/xero.ts`) holds the lines against the taxable base for that
reason — see "The project discount" below for what checking `subtotal` would
have waved through.

**Live bug fixed (reported 2026-09-15 against INV-260901).** `DEPOSIT`/`BALANCE`
(`createNative`) and `CREDIT` (`createCreditNative`) wrote their single summary
line at the tax-**inclusive** `total` instead of the ex-tax `subtotal`. Nothing
threw; two things went wrong quietly:

- **Flow's own PDF contradicted itself** — a deposit invoice printed a `$330.00`
  line above a `$300.00` Subtotal, with `$30.00` GST and a `$330.00` Total. The
  line simply didn't reconcile with the subtotal beneath it.
- **The Xero push overbilled by the tax rate.** Xero's `LineAmount` is
  tax-exclusive, so it added 10% GST on top of an already-inclusive figure: the
  same invoice posted to Xero as **$363.00 with $33.00 GST**, against a Flow
  invoice reading **$330.00 with $30.00 GST**.

The deposit **basis** is unchanged — still a percentage (or a dollar amount) of
the tax-**inclusive** project total, which is what an operator means by "25%
deposit", and still what the description prints (`Deposit (25% of project
total)`, `Deposit ($550.00)`). Only the stored line is ex-tax, because that is
what a line amount means everywhere else in the system.

Two structural guards now stand behind it, because this class of defect is
silent by nature — the numbers are all plausible, they just describe different
tax bases:

1. `upsertXeroDraftInvoice` declares **`LineAmountTypes: "Exclusive"`**
   explicitly rather than relying on Xero's default. The default happens to be
   the right reading of Flow's data, but a vendor default is not where a
   billing contract should live.
2. `pushInvoiceToXero` calls `assertLinesReconcileWithTaxableBase` and
   **refuses the push** when the lines and the invoice row disagree. A silent
   10% overbill is worth failing a push over. Three details, each one an
   adversarial-review catch on the first cut of this guard:
   - It compares in **integer cents, exactly** — no tolerance. Every
     contributing figure is already rounded to the cent before it is stored
     (`computeLineTotal`, `recalc.ts`'s `round`, and `createNative`'s
     `subtotal = total - taxAmount` splits), so a correctly-built invoice
     lands on zero difference. A 1-cent tolerance guarded against dust that
     cannot occur here while letting a real cent of overbill through.
   - It runs **after** the connection check but **before** the contact block,
     which creates or links a Xero contact and commits it onto the client row.
     A rejection after that point would leave the Xero tenant and Flow both
     mutated for a push that never happened.
   - A rejection is recorded through `markXeroPushFailedNative` +
     `logSyncEvent(... "FAILED")` like any Xero-side failure. Left to escape to
     the outer catch it produced a toast and nothing else: the invoice kept its
     previous `xeroSyncStatus` (`SYNCED` on a re-push) with no `lastSyncError`
     and no sync-log entry.

#### Two ways the invariant was already broken

Enforcing it surfaced two pre-existing defects that had been silently mis-billing
Xero for as long as the push has existed. Both are fixed here, because shipping
the detector without them would have turned a silent underbill into an
unpushable invoice.

**A sub-hire line inside a PRICED group.** `recalc.ts`'s `subHireGroupedRevenue`
counts it (it filters on `groupId != null && subHireId != null` with no
priced-group exclusion — a sub-hire carries its own client charge independent of
the host group's bundle price, pinned by `recalc.test.ts` "counts a sub-hire line
placed inside a priced project group (issue #8)"), but `buildFinanceLines`
dropped it with the rest of the priced group's members. The snapshot sat
permanently below `projects.subtotal`, so Xero **under-billed** by the sub-hire's
charge — and once the guard landed, every such invoice became unpushable with a
"void and reissue" remedy that regenerates the same short lines.

**The project discount.** `projects.discountPercent` reached neither the invoice
row (no discount column) nor the snapshot, so the lines summed to the
**pre-discount** figure. The Xero push sends them as tax-exclusive
`LineAmount`s: a $1000 project at 10% that Flow issues at $990 arrived in Xero
at **$1100** — a bigger overbill, in dollars and as a share of the bill, than
the INV-260901 case that started this. `buildFinanceLines` now emits the
discount as its own trailing negative line, so the lines land on the taxable
base. Same reasoning for `createCreditNative`, which now negates the taxable
base rather than `subtotal` — crediting the pre-discount figure would refund a
discount the client never paid.

Neither changes any PDF: `FULL` renders the live structured breakdown
(`usesLiveBreakdown`) and `DEPOSIT`/`BALANCE` write their own summary line, so
`invoiceLines` for a `FULL` invoice is read by the Xero push and nothing else.

**Invoices drafted before this fix still carry the bad line.** They are not
backfilled — an `ISSUED` invoice is immutable and its stored PDF may already be
in the client's hands (see "A client-facing finance document is STORED BYTES").
Guard 2 stops such an invoice from being pushed or re-pushed; the remedy, named
in the error message, is **void and reissue**, which rebuilds the lines
correctly. Already-pushed Xero invoices need correcting in Xero.

### The deposit/balance rows on an invoice PDF describe THAT invoice

Reported in the same report as the bug above, and the reason a deposit invoice
"looked like the deposit was already paid": the PDF's `Deposit Paid` /
`Balance Due` rows read the **live project's** `depositPaid` and `total`, no
matter which invoice was being rendered. Issuing a `DEPOSIT` invoice recalcs
the project (`recalcProjectTotals` step 6b sets `projects.depositPaid` to the
sum of `ISSUED` `DEPOSIT` invoices), so the invoice **deducted itself from
itself** — `Total $330.00` immediately above `Deposit Paid -$330.00` and a
`Balance Due $990.00` lifted from the project's position, flatly contradicting
the Total it sat under.

`resolveInvoiceAmountDue` (`src/lib/pdfme/build-document-data.ts`) is now the
single place that decision is made: when the render represents a **specific**
invoice, the amount owed is that invoice's own `total` and the deposit row is
suppressed — every kind is already netted correctly at creation time, so any
deduction here is a double-count. The project-level fallback survives only for
the watermarked DRAFT PREVIEW (`?type=invoice&preview=1`), which has no invoice
row to speak for.

That surviving row is also **relabelled "Deposit invoiced"**, matching the
in-app financial summary (R-3.10): `projects.depositPaid` is derived from
`ISSUED` `DEPOSIT` invoices, and Flow has no payment-collection signal at all —
Xero owns that — so "paid" was never what the number meant.

## Quote revisions (#986 — Phase A of #985)

WS1 shipped `quotes.version` as a number bumped inside `publishNative` by
scanning existing rows: no draft state, no send, no dates, no recall, and a
`DRAFT` literal nothing ever wrote. #986 replaced that with a real revision
model. The program-level design is
[`docs/designs/finance-first-class-version-control.md`](../docs/designs/finance-first-class-version-control.md).

### One counter, three tables

```
projects.revision : number         ← the authority (starts at 1 on create)
  quotes.version  = the revision it was cut from   (exactly one quote row per revision)
  projectSnapshots.revision                        (the frozen entity state for that revision)
```

Project v2 == Quote v2 == the snapshot taken at v2. There is deliberately **no
second counter** (R-3.1) and **no quote document number** — a quote is referred
to everywhere as `<projectNumber> v<version>` (`RVLT-2026-0087 v2`), because the
project number is already the shared reference with the client.
`src/lib/project-number.ts` and `src/lib/invoice-number.ts` are untouched.

`projects.revision` is **server-owned**: written only by `createNative` (seeded
to 1; templates carry none) and `quotesWrites.newVersionNative`, and stripped
from every generic client patch alongside `PROJECT_MONEY_ANCHORS`
(`PROJECT_SERVER_OWNED` in `convex/projectWrites.ts`). Absent reads as 1 via
`projectRevision()` — one coalesce, not one per call site.

### `projects.liveRevision` — the pointer, split from the allocator (#1080/#1085)

`projects.revision` above does two jobs at once historically: "the highest
version number ever handed out" AND "which version is current". `liveRevision`
(NEW, Phase 1 of the project-version-switching program,
[`docs/designs/project-version-switching.md`](../docs/designs/project-version-switching.md))
splits them:

```
projects.revision      : number   ← the ALLOCATOR. Highest version number ever handed out.
projects.liveRevision  : number   ← the version projected onto the live tables.
                                    Absent ⇒ equals `revision` (every pre-#1085 project).
```

Phase 1 never decoupled them by itself — `saveVersionNative` and
`newVersionNative` bump both together, every time, so `liveRevision ===
revision` throughout that phase alone. Phase 2's `promoteRevisionNative`
(`convex/projectVersionsWrites.ts`, merged) is the mutation that actually
points `liveRevision` at an OLDER number than `revision`, which is the entire
point of the split: "make an older version live" has nowhere to go while one
field tries to mean both things. Both fields are server-owned, coalesced via
`projectRevision()`/`projectLiveRevision()` (`convex/lib/quoteState.ts`) —
never read directly off the document. **Full promote/projection/UI story:
[`FEATUREDOCS/70`](./70-project-version-switcher.md)** — this section stays
scoped to the counter split and the two creation-path mutations.

**`saveVersionNative`** (`convex/projectVersionsWrites.ts`) is the explicit
"Save version" creation path, reachable from ANY live-revision state (including
a never-sent `DRAFT` — unlike `newVersionNative`, which requires the current
revision to already be sent): it captures the live state as a `VERSION_SAVED`
`projectSnapshots` row on the current live revision, points that revision's
`quotes.snapshotId` at the fresh capture, then allocates the next number and
moves `liveRevision` there with a fresh `DRAFT`. **The live tables are never
touched** — saving a version freezes a copy of where you are and carries on; it
is not a checkpoint you restore from. Optional `quotes.label` (≤60 chars,
bounded server-side, also editable after the fact via `setQuoteLabelNative`,
#1097) names the version internally; `labelOnDocument` (stamped at send)
prints it on the PDF header's `project_number` line as a `v2 · <label>` suffix
(`FEATUREDOCS/70`). `newVersionNative` gained the same capture step onto the
revision it moves past, so a revision that's about to stop being live always
has a fresh snapshot behind it.

**The invariant changed.** Before: "at most one `DRAFT` quote per project,
always at `projects.revision`." Now: "at most one **live** `DRAFT`, always at
`projects.liveRevision`." Calling Save Version while the current live revision
is itself a never-sent draft deliberately leaves that row behind — an orphaned,
non-live, saved-but-never-sent version, not a bug. Every existing call site that
scanned for "the draft" project-wide (not scoped to `liveRevision`) had to be
found and fixed: `quotes.revisionStateForProject`'s `draftQuoteId`,
`financeOrg.ts`'s "Never sent" org dashboard section, and
`quotesWrites.deleteDraftNative` (which now refuses to touch anything but the
live draft — deleting an orphaned saved version is `deleteVersionNative`,
#1097). `deleteRecalledNative`'s revision-counter rollback is similarly
now conditional on the deleted quote being the live revision, so erasing an
older, already-superseded sent-then-recalled row never corrupts the counters
of whatever IS currently live.

Phase 1 also added a backfill (`convex/backfillProjectLiveRevision.ts`)
stamping `liveRevision` onto every pre-existing project (belt-and-braces; the
coalesce already makes it correct without one), and two new
`projectSnapshots.reason` values, `VERSION_SAVED` and `PRE_PROMOTE` (the
auto-capture immediately before a promote overwrites the live state) — both
had to be added to `convex/projectLocksRead.ts`'s `listSnapshots` return
validator too, since it's a closed union that would otherwise throw the moment
any project produced one of these new reasons.

### State machine

```
  v1 DRAFT ─ send ─▶ v1 SENT ─ accept ─▶ v1 ACCEPTED ─▶ project may CONFIRM
       ▲               │ │ │  ◀── unaccept ──┘
       └─ recall ──────┘ │ └─ decline ─▶ v1 DECLINED
                         └─ new version ─▶ v2 DRAFT   (v1 → SUPERSEDED on v2's send)
```

`QuoteStatus`: `DRAFT | SENT | ACCEPTED | DECLINED | SUPERSEDED | EXPIRED`.

**Supersede fires on SEND, not on draft.** v1 stays `SENT` while v2 is a draft,
so there is always exactly one row representing "what the client currently has",
and cutting a draft never invalidates it. That is the difference between version
control and a delete button. **Recall reverses it**: un-sending v2 restores the
row it superseded to `SENT`, because v1 is then the last thing actually sent.

**Unaccept reverses Accept** (`unacceptNative`, #1032): `ACCEPTED → SENT`,
clearing the acceptance fields and the `protected` flag Accept auto-set, in one
step. For the "accepted too soon" case that Recall can't reach (Recall only
lands on `SENT`/`EXPIRED`) — a client verbally agreed then asked to change
something, or a PM clicked the wrong row. Same `invoice:publish` audience as
Accept itself (not the narrower owner-only bar Protect/Correct use — this
undoes the very action that audience just took, not a separate "mutate a
document a client may hold" decision), and reachable even while `protected:
true` for the same reason. Does not touch project status: `hasAcceptedQuote`
simply reads false again, same as when a new version supersedes an accepted
revision (below).

Supersede applies to an `ACCEPTED` revision as well, which has a consequence
worth stating outright: **acceptance does not survive a re-quote.** Accept v1,
then send v2, and `hasAcceptedQuote` goes false — the client agreed to v1's
price, not v2's, so the project needs v2 accepted (or an admin override) before
it can advance to `CONFIRMED` again. Cutting the v2 *draft* changes nothing; only
sending it does. A project that is ALREADY `CONFIRMED` stays confirmed — the gate
fires on transitions, not continuously.

**`EXPIRED` is derived on read**, never stored — `validUntil < now && SENT`
(`convex/lib/quoteState.ts` `effectiveQuoteStatus`). No cron, no clock skew, no
stale row, same precedent as the derived readiness chips below. Consumers MUST
branch on `effectiveStatus`, not the raw `status` column.

**`PUBLISHED` is deprecated** and normalises to `SENT` on read, so behaviour is
identical before, during and after the migration. It stays declared in the
validator until a backfill run confirms zero live rows carry it — strict Convex
schema validation rejects a push where an existing document has a value the
validator no longer declares (the `depositPercent` incident below is the
standing precedent).

### Server-enforced invariants (each has a test)

- Exactly one quote row per `(projectId, revision)` — `by_projectId_version` is
  the uniqueness guard.
- At most one LIVE `DRAFT`, always at `projects.liveRevision` (#1085 — see
  above; a non-live never-sent draft, left behind by Save Version, is a
  legitimate saved version). Cutting v2 while v1 is still the live draft is
  refused; edit the draft instead.
- At most one live (`SENT`/`ACCEPTED`) row — the document the client is holding.
- `projects.revision` is monotonic. Never decremented, never reused — a
  recalled-then-re-sent revision keeps its number.

### The five verbs (`convex/quotesWrites.ts`)

| Verb | Behaviour |
|---|---|
| **Send** (`sendNative`) | Freezes the revision: `buildFinanceLines` money snapshot + a `QUOTE_SENT` `captureProjectSnapshot` at the same revision, stamps `quoteDate`/`validUntil`/recipient, sets `SENT`, supersedes the previous live row, offers `ENQUIRY/QUOTING → QUOTED`. Creates the `DRAFT` row when the revision has none yet. |
| **Recall** (`recallNative`) | `SENT`/`EXPIRED` → `DRAFT` on the same revision, with a bounded reason. Restores the row this send superseded. The attached artifact is **retained, never deleted** — moved to `recalledPdfFileIds` and unlinked from `pdfFileId`, so a resend of the same revision is forced through a real render instead of `attachQuoteArtifact`'s "already attached" guard silently keeping the pre-recall bytes (#1027). Until the re-send, the recalled revision takes **no** new artifact (`QUOTE_RECALLED` in `attachQuoteArtifact`, refused before rendering in `generateQuoteArtifact`): it is a draft again, so its row offers `Preview draft`, prints no frozen total, and its facts read `sent <date> · recalled <date>`. |
| **New version** (`newVersionNative`) | Increments `projects.revision` (and `liveRevision`, #1085) and inserts a `DRAFT` at the new number, after capturing the outgoing revision as a `VERSION_SAVED` snapshot. The previous live row is untouched until the new one sends. A draft carries `snapshot: null` — its figures are the project's live totals until it is sent. |
| **Save version** (`projectVersionsWrites.saveVersionNative`, #1085) | The same "freeze and move `liveRevision` forward" shape as New version, but reachable from ANY live-revision state, including a never-sent draft. See the `liveRevision` section above. |
| **Accept** (`markAcceptedNative`) | `SENT`/`EXPIRED` → `ACCEPTED` + acceptance date + optional reference (PO number, email subject). Expiry is advisory (2026-09) — an `EXPIRED` revision can still be accepted as-is; re-sending is only needed to offer a NEW price. Unblocks `CONFIRMED`. |
| **Decline** (`markDeclinedNative`) | `SENT`/`EXPIRED` → `DECLINED` + bounded reason. Offers `CANCELLED`, never forces it. |

All five (and the Delete/Protect follow-ups below) take the standard 4-guard
browser-direct shape (FEATUREDOCS/54) plus org-checked reference loads and
`writeActivityLog`. `sendNative` and `newVersionNative` keep
`assertLifecycleGuard(…, { kind: "financial" })`, so a hard-locked project
can't emit a quote out of band.

**Every verb writes its own `action` string** (`QUOTE_CREATED`/`QUOTE_SENT`/
`QUOTE_RECALLED`/`QUOTE_DELETED`/`QUOTE_ACCEPTED`/`QUOTE_DECLINED`/
`QUOTE_UNACCEPTED`/`QUOTE_PROTECTED`/`QUOTE_UNPROTECTED`/`QUOTE_CORRECTED`, plus
`QUOTE_DOCUMENT_STORED` for the PDF-store step) rather than a generic
`CREATE`/`UPDATE`/`DELETE` — see FEATUREDOCS/24's "Finance events" section for
the full vocabulary shared with invoices/Xero/project locks, and
`src/app/(app)/activity/page.tsx`'s `actionLabels` for the UI label of each.
Recall/Decline's bounded reason is stored in `metadata.reason`, read back by
the activity log's Reason/Justification column.

**"Send" does not email anyone.** Flow records the send, freezes pricing and
(Phase B, #987) stores the PDF for the user to attach to their own mail. The UI
says so outright — naming a button "Send" in a product that doesn't deliver mail
is otherwise a trap. This holds the #934 "no client-facing emails" line.

**Money never originates from the client** (R-9.3). `sendNative`'s only client
inputs are `quoteDate`, `validityDays`, `recipientContactId` and `notes`.

### Permissions (split)

- **Send / new-version / accept / decline / unaccept** → `invoice:publish`
  (owner/admin/manager — the existing audience, unchanged).
- **Recall** → additionally `isHardLockOverrideAllowed` (org admin/owner, or a
  member of the project's `projectManagers` set). Un-sending a document the
  client may already be holding is trust-sensitive in a way the other four verbs
  are not.

No new permission resource is introduced — both checks already existed.

### Delete and Protect (#1026 follow-up program — extends, doesn't modify, the five verbs above)

Two more mutations sit alongside the five verbs, covering operational gaps found
using the model: undoing a mistaken action, and locking down an accepted
revision. Design: `docs/designs/quote-version-management-extensions.md`.

- **`deleteDraftNative`** (#1028) — deletes a `DRAFT` that has **never** been
  sent (`sentAt`/`publishedAt` both unset). Rolls `projects.revision` (and
  `liveRevision`, #1085) back to the highest revision that was ever actually
  sent (or `1` if none was) — the one deliberate exception to "never
  decremented, never reused": that invariant protects *sent* revisions, not a
  number a discarded draft merely reserved. Same `invoice:publish` audience as
  Send/New version. Refuses anything that was ever sent, even a quote
  currently `DRAFT` via Recall — that needs the (separate, stricter)
  recall-then-delete flow, #1029. **May only ever target the LIVE draft**
  (#1085) — a non-live never-sent draft (one Save Version left behind) is a
  saved version, not a fat-fingered mistake, and rolling the project's counters
  back over an unrelated deletion would orphan whatever IS currently live.
- **`setQuoteProtectedNative`** (#1030) — a soft lock independent of quote
  status. **Owner-only** (`requireQuoteOwnerOnly` in `convex/lib/quoteState.ts`
  — stricter than Recall's audience; a resource/action permission check can't
  express "owner only" because `hasPermission` always passes owners regardless
  of the resource, so this is a direct role check). While `protected: true`,
  Recall refuses (`QUOTE_PROTECTED`); Correction (not yet built) will refuse
  the same way. New Version is unaffected — it never touches the protected
  row. **Auto-set on Accept**: a client has committed to those exact numbers,
  so `markAcceptedNative` protects the revision by default; an owner can still
  explicitly unprotect if a genuine correction is later needed.
- **`deleteRecalledNative`** (#1029) — the one deliberate reversal of "a sent
  quote's document is never truly deleted" (reversal recorded, not silent, in
  the design doc). A two-step flow BY DESIGN: only reachable once Recall has
  already put the row in `DRAFT` with send history — there's no path that
  skips it. **Owner-only**, **blocked while `protected: true`**, and requires
  a server-validated typed confirmation (`confirmLabel` must match the
  revision's label EXACTLY — R-8.6.4, mirrors the client dialog so a direct
  mutation call can't skip the "type the version to confirm" step). Unlike
  every other path in this file, it actually calls `ctx.storage.delete` on
  `pdfFileId` and every entry in `recalledPdfFileIds` — a genuine, accepted-
  risk erase, not an unlink. The audit log entry is written BEFORE the delete
  and carries the erased artifact ids, since it is the only record left once
  this returns.
- **`correctQuoteNative`** (#1031) — an audited in-place fix to a
  `SENT`/`ACCEPTED` revision's `quoteDate`/`validUntil`. No version bump, no
  price/structure change. **Never touches `sentAt`** — that stays the system's
  true record of when the send actually happened; only the date PRINTED ON
  THE DOCUMENT is correctable. Same unlink-not-discard shape as Recall for the
  attached artifact (pushed onto `recalledPdfFileIds`), so the next render is
  forced fresh. **Owner-only**, **blocked while `protected: true`** — same bar
  as recall-then-delete, since this too mutates a document a client may
  already hold.

  **Deliberately no reissue watermark.** `correctedAt`/`correctedById` are
  recorded on the row and in the activity log alongside the old/new date
  values, but the reissued PDF itself carries no visible marker distinguishing
  it from the original — a corrected document reads exactly like any other
  sent quote. `use-quote-writes.ts`'s `correct()` calls `generateQuoteArtifact`
  immediately after the mutation, same `artifactReady`-never-throws shape as
  `send` (a render failure doesn't undo the already-committed date fix; the
  existing "Document missing — generate" retry affordance covers it, since
  `pdfFileId` is genuinely null in that state).
- **`unacceptNative`** (#1032) — `ACCEPTED → SENT`, the reverse of Accept.
  Clears `acceptedAt`/`acceptedById`/`acceptanceRef` and the `protected` flag
  Accept auto-set, all in one step — no separate unprotect required, since
  protection only exists here because of the acceptance being undone. Same
  `invoice:publish` audience as Accept (not owner-only), no reason collected
  (it reverses the same action, not a new business decision the way Recall/
  Decline are). Never touches project status — see "acceptance does not
  survive a re-quote" above; the same logic applies here.

### UI (`src/components/projects/project-quote-rail.tsx`)

The five #1026-follow-up actions are row-level, keyed off each revision's
`effectiveStatus`/`sentAt`/`protected` — no header-level buttons, so a job with
several revisions shows the right action per row rather than one ambiguous
control. `useIsOwner()` (`src/lib/use-permissions.ts`) is the CLIENT-side half
of `requireQuoteOwnerOnly` — hides rather than disables, so a non-owner never
sees a button that would only 403 — while the server re-checks unconditionally
regardless of what the UI shows.

- **Delete draft** — `invoice:publish` audience (`CanDo`, same as every other
  verb), shown only on a `DRAFT` row with no send history. Plain confirm
  dialog, no typed input.
- **Delete permanently** — owner-only, shown only on a `DRAFT` row WITH send
  history (i.e. sitting there because of a prior Recall) and not `protected`.
  `DeleteRecalledDialog`'s confirm button stays disabled until the typed input
  matches the revision's label character-for-character — client-side UX only,
  `deleteRecalledNative` re-validates the exact match server-side.
- **Protect / Unprotect** — owner-only, shown on `SENT`/`ACCEPTED` rows. A
  direct toggle button, no dialog (there's no reason field to collect either
  direction).
- **Correct date** — owner-only, shown on `SENT`/`ACCEPTED` rows that aren't
  protected. `CorrectQuoteDialog` mirrors `AcceptQuoteDialog`'s date-input
  pattern.
- **Recall** — gained one more condition: hidden while `protected: true`
  (existing `CanDo`-gated button, just extended).
- **Unapprove** (#1032) — `invoice:publish` audience, shown only on an
  `ACCEPTED` row (regardless of `protected`, since it clears that flag itself).
  Plain confirm dialog, no reason field — `UnacceptDialog` in
  `project-quote-rail.tsx`, same "are you sure" shape as `DeleteDraftDialog`.

`QuoteRevisionRow`'s conditions are split into `standardQuoteRowActions()` (the
`invoice:publish` cluster) and `ownerOnlyQuoteRowActions()` (protect/correct/
delete-permanently) — pure functions sharing one `quoteRowFlags()` helper,
kept the row's own cyclomatic complexity down without duplicating the
status-derivation logic (R-3.1). jsdom smoke tests: `correct-quote-dialog.smoke.test.tsx`,
`delete-recalled-dialog.smoke.test.tsx` (CLAUDE.md's standing "new overlay UI
needs a render-it smoke test" rule).

**Row actions are one Document button + one overflow menu, not a button wall
(#1038)** — a `SENT`, unprotected, owner-viewed revision used to render up to
six separate `Button`s (Document, Mark accepted, Declined, Recall, Correct
date, Protect), which wrapped across 2-3 lines on mobile and read as visual
noise even on desktop (Mobbin review against Jobber/Wave/Square's own quote
and invoice list rows — DESIGN.md §10 Mobbin Research Protocol). Both clusters
above now return `RowAction[]` (`{ key, label, icon, onClick, destructive?,
loading? }`) instead of JSX, combined into one array and handed to
`<RowActionsMenu>` (`src/components/ui/row-actions-menu.tsx`) — a shared
Radix `DropdownMenu` wrapper (`asChild` trigger, `touch-target` 44px hit area
per DESIGN.md §15) that renders nothing when the array is empty. `QuoteRowActions`
reads `useCanDo("invoice","publish")`/`useIsOwner()` directly (same permission
checks `<CanDo>`/the old owner gate used, just read as booleans up front so
both clusters can merge into one list) — the server-side gates are unchanged,
this is UX only. The invoice list (`project-finance-panel.tsx`'s `InvoiceRow`)
uses the same component: Document + the one contextual "next step" action
(Issue on a draft, Push to Xero on an unsynced issued invoice) stay visible,
Delete draft/Void move into the menu via `invoiceRowMenuActions()`. Unit tests
for the action-list logic: `quote-row-actions.test.ts`, `invoice-row-actions.test.ts`;
smoke test for the shared menu: `row-actions-menu.smoke.test.tsx`.

**Chase (#1225, Q2 of the QOL sweep)** — one more `standardQuoteRowActions()`
entry, shown whenever `isHeldByClient` (a `SENT` or `EXPIRED` revision — the
same condition that already gates Decline/Recall). Copies a follow-up summary
to the clipboard: project number + version, subtotal/GST/total, the sent date,
and days remaining (or days overdue if expired) — same grammar as
`SendQuoteDialog`'s own `copySummary`, extracted here as the pure, testable
`chaseSummary()` so the two can't drift in wording. **Flow still never emails
the client itself** (decision 7 of #989, unchanged) — this hands the operator
text for their own mail client, exactly like `copySummary` already does. See
FEATUREDOCS/17 for the companion server-side nudge (`quote_expiring` bell +
email) this pairs with — the bell tells the operator a quote needs chasing,
this is what they paste once they open it.

**Phase 4 additions (#1097, full story in `FEATUREDOCS/70`):** a "Make live"
button next to any non-live revision with captured state (opens
`PromoteVersionDialog`); a "Rename version" action in the `invoice:publish`
cluster (`setQuoteLabelNative`, reachable on any revision); a "Live" pill and
the row's `label` in `RevisionMeta`; and a per-row invoice-lineage line
(`InvoiceLineageNote`) filtering the `invoices` prop — passed down from
`ProjectFinancePanel`'s existing query, not a second fetch — by
`sourceRevision === quote.version`. `standardQuoteRowActions()`'s
"Delete draft" entry now routes to `deleteVersionNative` instead of
`deleteDraftNative` when the target isn't the live revision (`DeleteDraftDialog`
picks based on `target.version === liveRevision`) — the retired old ⋯ Versions
panel is gone; this rail is now the project's one version list.

### Acceptance gate on CONFIRMED

`projectWrites.updateStatusNative` refuses a transition landing on `CONFIRMED`
unless a revision is `ACCEPTED`. Org admins/owners and the project's PMs
override with a bounded justification, reusing #792's audience and #793's bounds
(`requireJustification` in `convex/lib/projectLocks.ts` — the bounds were
already duplicated inline there, so #986 collapsed them to one definition).

Only an actual transition INTO `CONFIRMED` is gated, so re-saving an
already-confirmed project never re-prompts. A re-crossing IS gated again,
matching `crossesIntoSnapshotStatus`'s own re-crossing rule — pricing may have
moved while the project was reverted.

### Validity and expiry

`src/lib/quote-validity.ts` is the SINGLE definition of the default (30 days),
the bounds (1–365) and the day-boundary maths; `convex/lib/quoteDates.ts` mirrors
it byte-for-byte (the Convex bundler can't resolve `@/`), pinned by
`convex/quoteDates.test.ts`. Before #986 the default was hand-copied into
`document-settings.tsx` and `build-document-data.ts` and the bounds into
`org-settings.ts` — three copies of two constants.

`validUntil` is the **end of its calendar day in the ORG's timezone**, resolved
two-pass so it survives DST in both hemispheres and half/quarter-hour offsets. A
quote must not expire a day early for a PM in another state. It is stamped ONCE,
at send, and only read back — the pre-#986 PDF computed validity from `now` at
render time, so re-opening a quote silently extended how long it was valid.

### Backfill

`convex/backfillQuoteRevisions.ts` + `scripts/convex-backfill-quote-revisions.ts`.
Production has effectively no live quote data, so this is a simple forward
migration: `revision ← max(quotes.version)` else 1; `PUBLISHED → SENT`;
`publishedAt/ById → sentAt/ById`; `quoteDate`/`validUntil` derived on the org's
calendar day; and a `DRAFT` v1 inserted for every project with no quote row.

Pre-existing sent quotes get **no artifact** — retro-rendering one from today's
project state would manufacture a document that was never sent, which is the
exact defect this program removes. Their rows show the retry action rather than a
download; taking it renders from current state, which is a deliberate,
user-initiated choice and not something the migration does behind their back.

"Effectively none" is a basis for choosing the simple path, not a licence to skip
verification. The driver counts first, **halts** on a mismatch against
`--expect-quotes` before writing anything, and fails the run unless
`verifyQuoteRevisions` reads zero un-migrated rows afterwards.

### Not in Phase A

The unified status × quote-state lock tier (shipped — #988), the real Finance
tab with its send and invoice-issue dialogs and drift indicator (shipped —
#989, see "The Finance tab" below), lock UX (shipped — #990), and the
org-level Finance section (shipped — #992, see "Org-level Finance section"
below) remained.

## Immutable documents (#987 — Phase B of #985)

A quote's money was already frozen at send and an invoice's row was already
immutable once ISSUED — but the **document** was live-rendered on every click,
so both guarantees stopped at the database boundary. Now the PDF is rendered
once, at the freeze moment, and the bytes are kept:

```
sendNative / issueNative  (Convex transaction — the row)
        └─▶ src/server/finance-documents.ts  (server action — the document)
              generatePdf() ─▶ uploadToS3() [Convex _storage] ─▶ storageId
                    └─▶ convex/financeArtifacts.ts attach*Artifact
                          └─▶ quotes.pdfFileId / invoices.pdfFileId
```

Chosen over "reconstruct the document from the snapshot on demand" because it is
the only option that is actually immutable: a reconstruction path re-executes
~1,400 lines of `build-document-data.ts` plus the composer against a snapshot
that would have to grow to carry every token, and any future change to that code
would silently rewrite historical documents. Storing bytes makes the guarantee
structural rather than disciplinary — the same reasoning as `withValidatedBody`.

### The rules

- **Attach once, never overwrite.** `attachQuoteArtifact` / `attachInvoiceArtifact`
  return `{ attached: false, pdfFileId }` when one is already there instead of
  replacing it. That is what makes exposing a retry button safe: a retry racing a
  slow first attempt loses harmlessly, and the server action bins its orphan
  upload.
- **Nothing deletes one** — with two accepted-risk exceptions, both gated hard
  enough that "nothing deletes one" stays true for every ordinary path. A
  superseded, declined or voided row otherwise keeps its artifact on
  `pdfFileId` untouched — the client may be holding that copy, so destroying
  ours makes the record worse. The rail badges the state next to the download.
  **Recalling** the *same* revision is a related-but-different case that
  unlinks (not deletes) `pdfFileId` (moved to `recalledPdfFileIds`) —
  deliberately, so a resend forces a fresh render rather than the attach guard
  silently keeping pre-recall bytes attached under a since-corrected revision
  (#1027). The two genuine erases are `quotesWrites.ts deleteRecalledNative`
  (#1029, "Delete and Protect" below) and `invoicesWrites.ts
  deleteVoidNative` (#1055, "Delete voided invoice" below).
- **A draft has no artifact**, and the mutations refuse to give it one. Its only
  document is the watermarked preview, which is never stored.
- **Dates come from the row.** The render is handed the stamped
  `quoteDate`/`validUntil` (or an invoice's `issuedAt`), never `now`.
- **No regeneration path on read.** `/api/finance/{quote,invoice}/…/pdf` streams
  the stored bytes or 404s. A route that can regenerate is a route that can hand
  the client a different document under the same name.

### Failure handling

The render runs after the Convex transaction commits, so it can fail on its own.
A `SENT` quote (or `ISSUED` invoice) with a null `pdfFileId` is therefore a real
state, and it is never silent: the row renders "Document missing — generate", and the
retry is only reachable while `pdfFileId` is null. The send/issue itself is never
rolled back for a render failure — the money is frozen either way.

### Surfaces

| Surface | Behaviour |
|---|---|
| Quote revision row | Download (stored artifact) · Preview draft (watermarked) · Document missing — generate. Exactly one of the three, always — the wording covers a failed render and a pre-#987 row alike, neither of which is a state the user should have to guess at. |
| Invoice row | Same three states, keyed on `issuedAt` instead of `sentAt`. |
| Header **Documents ▾** | Warehouse artifacts only. "Quote / proposal" and "Invoice" are gone — that dropdown was the rogue path. |
| `/api/documents/[projectId]?type=quote` | 400 without `preview=1`; with it, requires `invoice:read` and stamps DRAFT PREVIEW — NOT SENT on every page. |
| `…?type=quote&preview=1&versionId=` | Draft preview of a specific (non-live) project version: that version's own rows + freshly computed totals (`financeArtifacts.versionPreviewContext`, service-gated). |
| `…?type=quote&preview=1&combineServices=1` | Preview with services printed rolled-up (listed, unpriced, combined price on the heading). |

Permissions: `invoice:read` to download or preview, `invoice:publish` to
generate/retry a quote artifact, `invoice:issue` for an invoice one — the same
audiences that can send and issue in the first place. Both routes carry explicit
cross-org tests (`quotes.by_cuid`/`invoices.by_cuid` are GLOBAL indexes,
R-8.4.3).

### Delete voided invoice (#1055)

The invoice-side counterpart to quotes' recall-then-delete (#1029, "Delete and
Protect" above) — `invoicesWrites.ts deleteVoidNative` mirrors its shape
rather than inventing a separate deletion path:

- Reachable only from `status === "VOID"`. Unlike a quote's `DRAFT` (which can
  mean either "never sent" or "recalled from sent"), `VOID` is only ever
  reached from `ISSUED` (`voidNative`), so a `VOID` row inherently means "this
  was actually issued" — no separate recall step is needed first.
- **Gated on the ordinary `invoice:delete` permission** (owner + admin — same
  audience `deleteDraftNative` already uses), not the stricter owner-only bar
  `requireQuoteOwnerOnly` uses for quotes. A deliberate divergence from the
  quote precedent, not an oversight.
- **Blocked while the invoice has any non-voided `payments` row.** The
  operator must void those first (`paymentsWrites.ts voidNative`) — nothing
  about a recorded payment is ever silently cascaded away by an invoice
  delete.
- Requires a server-validated typed confirmation: `confirmLabel` must match
  the invoice number exactly (R-8.6.4, same "type the label to confirm"
  pattern as `DeleteRecalledDialog`/`deleteRecalledNative`).
- The audit log entry is written FIRST (it's the only record left once this
  returns), then `ctx.storage.delete` actually erases the stored PDF
  (`pdfFileId`) — a genuine erase, not an unlink — then the `invoiceLines`
  and the `invoices` row itself.
- No `recalcProjectTotals` call: a `VOID` invoice was never counted in
  `depositPaid`/`invoicedTotal` (those only sum `ISSUED`), so deleting it
  changes nothing there. No numbering-counter rollback either — unlike a
  quote's revision counter, invoice numbers are never reused.

UI: `DeleteVoidInvoiceDialog` (`src/components/projects/finance/`), a
near-verbatim port of `DeleteRecalledDialog`, reachable from a `VOID` row's
overflow menu (`invoiceRowMenuActions` in `project-invoice-ledger.tsx`).

## The Finance tab (#989 — Phase D of #985)

> **#1061 update — the Finance tab is now the LEDGER, not the front door.**
> The project's Overview tab carries a paired **Quote** / **Invoicing** card
> pair showing the CURRENT position with only the single next action each
> (send the open draft / record the client's answer; raise an invoice / record
> a payment). Everything else — the full revision rail, recall, correction,
> delete, reprice, the revision viewer and diff, issuing, voiding, crediting,
> Xero push, the invoice and payment lists, `FinancialSummary` and
> `ProjectCostsPanel` — stays here, and this tab remains the single owner of
> those workflows. The Overview cards open the SAME dialog components
> `ProjectQuoteRail` uses, never reimplementations.
>
> **Invoices manager modal work (2026-08) — "All revisions" / "All invoices"
> now open a manager dialog, not the Finance tab.** `QuoteManagerDialog` and
> `InvoiceManagerDialog` (`src/components/projects/finance/`) are `Dialog`
> shells around the exact same `<ProjectQuoteRail>` / `<ProjectInvoiceLedger>`
> the Finance tab renders (`ProjectInvoiceLedger` is the invoice half,
> extracted out of `ProjectFinancePanel` for this reuse — R-3.1: one
> component, two embed sites, never two copies). This is a deliberate,
> product-decided duplication of ENTRY POINT, not of logic: a PM working from
> Overview can now send/accept a quote or issue/void an invoice without
> switching tabs, and the Finance tab keeps its full ledger unchanged for
> anyone who wants it there instead.
>
> Two rules the Overview cards (and these modals) inherit from this doc: a
> sent quote's displayed amount is the **frozen snapshot total**, never live
> project pricing (only a never-sent draft shows the current total, because
> that IS what sending would freeze); and **issuing an invoice now requires
> its linked quote revision to be ACCEPTED** (below) — draft creation stays
> ungated.
>
> **Accepted-quote gate on issuing (2026-08).** `invoicesWrites.ts`'s
> `issueNative` used to have no quote-state check at all — any DRAFT invoice
> could be issued regardless of where the project's quote stood. It now
> resolves the quote at the invoice's own `sourceRevision` (stamped once at
> creation, never updated) via `findQuoteAtRevision`, and rejects with
> `QUOTE_NOT_ACCEPTED` unless that quote's `effectiveQuoteStatus` is
> `ACCEPTED`. Because at most one quote is ever live-`ACCEPTED` per project at
> a time (supersede-on-send, above), this is equivalent to "only the project's
> currently accepted quote can be turned into a real invoice" — a draft
> invoice created against an older or newer revision than the one that ends up
> accepted simply can't be issued until it's recreated against the accepted
> revision. Draft creation, editing and deletion are completely unaffected.
>
> **Invoice menu: partial + remaining balance (replaces the old rigid
> deposit-then-balance sequencing).** A client's `paymentProfile` used to
> FORCE the sequence: `DEPOSIT_BALANCE` clients could only ever raise a
> deposit, then (once it was issued) a balance, in that order, nothing else
> offered; `FULL_UPFRONT` clients got exactly one invoice. That's gone. Both
> the nudge chip here and the Overview card now render an **"Invoice ▾"
> menu** offering, independently, whenever there's anything left to invoice:
> - **Partial balance…** — any % or $ slice the operator chooses
>   (`CreatePartialInvoiceDialog`, kind `DEPOSIT`), offered any number of
>   times — a project can carry several partials before the remainder is
>   raised.
> - **Remaining balance** — the server-computed rest (kind `FULL` the first
>   time nothing's been invoiced yet, `BALANCE` once something has), no
>   dialog needed.
>
> `paymentProfile`/`profileDepositPercent` no longer gate anything — they only
> seed the partial dialog's default %, editable per client regardless of which
> profile is selected. Both surfaces read ONE shared derivation,
> `deriveInvoicingState` (`src/lib/project-invoicing-state.ts` —
> `partialStep`/`remainingStep`), rather than two copies of the rule (R-3.1).
> The affordance is deliberately in both places — someone working in the
> ledger shouldn't have to bounce to Overview to raise an invoice — but the
> RULE cannot drift. Server-side, `createNative` bounds a partial's amount
> against what's actually LEFT (not the full project total again), and
> rejects a remaining-balance invoice when there's nothing left — see the
> invoice-kind section above.
>
> `StalePricingBanner`'s signal also moved: stale auto-pricing is now a row in
> Overview's Readiness checklist, with the same inline "Recalculate" action.
> See FEATUREDOCS/69.

The structured workflow that replaces "press the Documents button and hope."
`Finance` is now a top-level project tab (`Equipment · Labour & logistics ·
Finance · Tasks · Notes · Files`) — the old `Financials` tab's content
(`StalePricingBanner`, the unlock banner, `FinancialSummary`, `ProjectCostsPanel`)
moved in wholesale rather than being duplicated; only the tab's `value`/label
changed (`financials` → `finance`).

**Section order leads with the workflow, not the reference data (#1038).**
`src/app/(app)/projects/[id]/page.tsx`'s Finance `TabsContent` renders
`StalePricingBanner` (the one alert), then `<ProjectFinancePanel>` — quote
revisions + invoices, the tab's actual actionable content — THEN a divider,
`BillingSummaryRow`/`FinancialSummary`/`ProjectCostsPanel` (read-only reference
figures a PM checks less often). Quotes/invoices previously rendered LAST,
after three reference panels — a PM opening the Finance tab to send a quote
had to scroll past a billing summary, a financial summary, and an operational
P&L panel first. No component moved between tabs, nothing was duplicated —
only the render order within this one `TabsContent` changed.

Full UI/UX spec:
[`docs/designs/finance-workflow-ux.md`](../docs/designs/finance-workflow-ux.md).

### Send dialog (`src/components/projects/finance/send-quote-dialog.tsx`)

Replaces the bare "Send quote" button that used to call `quoteWrites.send(projectId)`
with no data at all. Captures quote date (defaults today), valid-for days
(defaults from `OrgDocumentSettings.quoteValidityDays`), a recipient — the
client's contacts via `useClientContacts` fed into the Radix `combobox-picker.tsx`
(**never** a Base UI popup — it would inherit the modal Dialog's
`pointer-events: none` body lock and swallow every click, CLAUDE.md) — and
notes. **No monetary input** (R-9.3): the read-only summary renders the
project's own recalc-owned `subtotal`/`taxAmount`/`total`. Does not close on
success — it becomes the handover state (Download PDF / Copy summary for email
/ Done), with a passive, non-forcing offer to advance the project's status
when `sendNative` returns `offerStatusChange`. Footer states outright that Flow
doesn't email the client (decision 7, #934).

### Invoice issue dialog (`src/components/projects/finance/issue-invoice-dialog.tsx`)

Same treatment on **issue** (draft creation stays one click): invoice date, due
date (defaults to invoice date + the new `OrgDocumentSettings.paymentTermsDays`,
default 14 — `src/lib/invoice-terms.ts` / `convex/lib/invoiceDates.ts`, mirrored
like `quote-validity.ts`/`quoteDates.ts`), notes, and a read-only amount
summary. **This closes a live bug**: `issueNative` always accepted a `dueDate`
argument, but the panel called `invoiceWrites.issue(id)` with none at all, so
every invoice issued before #989 has no due date. `invoices.invoiceDate` is a
new field (distinct from the `issuedAt` system timestamp) so a re-opened
invoice's printed date never depends on `issuedAt` alone.

### Revision viewer + reprice-from-revision

`src/components/projects/finance/quote-revision-viewer-dialog.tsx` reuses the
existing snapshot/diff plumbing (`convex/projectLocksRead.ts`'s
`snapshotEntries`/`currentEntries`, `src/lib/project-snapshot-diff.ts`) that
`ProjectVersionsPanel` already exercises for whole-project snapshots — scoped to
one quote revision, with a two-item compare (`vs previous` / `vs the job now`,
D5 of the UX doc — not an arbitrary-pair matrix).

**"Use vN's pricing for v(N+1)"** (`convex/quotesWrites.ts`
`repriceFromRevisionNative`, `src/components/projects/finance/reprice-from-revision-dialog.tsx`)
is the forward-only equivalent of "Restore" that every version-history pattern
studied offers and this program deliberately doesn't — rewriting a SENT quote
in place would falsify the record of what a client was given. It composes
`newVersionNative`'s "cut the next draft" behaviour with
`restoreProjectSnapshot({ scope: "FINANCIAL" })` (already used by the unlock-
session FINANCIAL discard) in ONE transaction, writing **one** audit entry for
the whole operation. Structure (gear, quantities, dates) is untouched — only
the locked money fields move. The confirm dialog discloses, before running: how
many items added since the source revision have no price in it (they'll be
unpriced), and whether the rental window has moved since (shown only when it
actually has).

### Drift indicator (`src/components/projects/finance/quote-drift-indicator.tsx`)

"This job no longer matches the document the client is holding" — nearly free
to build, because `diffSnapshotEntries` already compares a sent revision's
frozen snapshot against current live state; this buckets the resulting rows by
kind (`src/lib/quote-drift.ts`) for a one-line summary. Renders nothing on an
untouched project (zero-noise). The diff counts only what the client's document
can show: Internal rows (through `buildInternalIndex`, so a line in an Internal
group or category counts too) are skipped when they are Internal on every side
they exist on (a quoted line that BECAME Internal still counts: it left the
document), and derived / bookkeeping fields never make a row "changed"
(`NOT_A_CHANGE`: `sortOrder`, `allocatedRevenue`, `allocationBasis`,
`suggestedPrice`, timestamps). Adding an Internal stand once read as
"2 lines changed" — the stand and the re-numbered line above it. Deliberately distinct from
`StalePricingBanner`, which answers a different question ("stored prices no
longer match what current dates would derive" → offers Recalculate) — both can
be true at once and are not merged.

### Lock strip (`src/components/projects/finance/quote-lock-strip.tsx`)

Always mounted at the top of the Finance tab, reading the single
`useProjectLockStatus` subscription (now also surfacing `reason`/`revision`/
`quoteState`, extended from #988's `projectLocksRead.status`) so the tab
explains itself — "Pricing locked — quote v2 is with the client" vs. "this job
is confirmed" — instead of a bare "locked". The other five lock-legibility
surfaces (header chip, `<LockedField>`, `<GatedAction>`, list/board glyphs) are
Phase E (#990) — out of scope here; `lock-copy.ts` stays a single local
function until Phase E has a second caller to generalise it for.

### `window.confirm` is gone from the finance surface

The invoice panel's "Advance this project's status to INVOICED?" prompt (and
its quote-send equivalent, offered but never forced) are both Radix `Dialog`s
now — CLAUDE.md's "no `AlertDialog` — use `Dialog`" convention, DESIGN.md.

### `quoteStatusIntent()` (`src/lib/status-colors.ts`)

`DRAFT → neutral, SENT → info, ACCEPTED → success, DECLINED → error,
EXPIRED/RECALLED → warning`; `SUPERSEDED` renders no pill at all (plain muted
text — a dead revision doesn't earn a filled shape). `Badge` gained `info`/
`primary` variants so SENT renders in the vocabulary DESIGN.md defines (ACCEPTED was
solid red until the owner ruling of 2026-12-09 made it green: a red Accepted read as
the red Declined beside it), rather than being lossily mapped onto the
pre-existing ok/warn/overbooked set. Expiry is colour **and** words — "Valid
until 25 Aug (3 days left)" in warn inside `QUOTE_EXPIRING_SOON_DAYS`, "Expired
2 days ago" in the error tone past it — never colour alone (a11y). On its last day it says
"(expires today)", never "(0 days left)" (the job rail's `ValidityLabel` alike).

## Org-level Finance section (#992 — Phase F of #985)

Every finance surface up to this point is per-project — there was no way to ask
"which quotes are sitting unanswered" or "what expires this week" without
opening projects one at a time. A
`/finance` nav item (sidebar, `invoice` resource, green hue) renders five
bounded sections in `convex/financeOrg.ts`'s single `bundle` query:

| Section | Definition |
|---|---|
| Quotes out | `effectiveStatus === "SENT"`, oldest (longest outstanding) first. Quotes on a `CANCELLED` job are excluded (derived from the project on read, so cancel and delete can't diverge) |
| Expiring | `SENT`/`EXPIRED` with `validUntil` inside `QUOTE_EXPIRING_SOON_DAYS` (7, `convex/lib/quoteDates.ts` — the SAME threshold the per-project Finance tab uses, R-3.1), including already-expired. Excluded: quotes on a `CANCELLED` job; an expired quote once acknowledged (`quotes.expiredAcknowledgedAt`, set by `quotesWrites.acknowledgeExpiredNative` — display-only, status stays `EXPIRED`) or more than `EXPIRED_QUOTE_VISIBLE_DAYS` (7) after `validUntil` |
| Never sent | `DRAFT` revisions on active (non-template, non-`CANCELLED`) projects |
| Deposit due | Same CONFIRMED-or-later candidate set, client `paymentProfile === "DEPOSIT_BALANCE"`, no `ISSUED` `DEPOSIT` invoice — the per-project nudge chip (`project-finance-panel.tsx`) lifted to org scope |
| Outstanding | `ISSUED` invoices not `paymentStatus: "PAID"` — `paymentStatus` is now real for any org recording payments in Flow (#1055, `paymentsWrites.ts`); Xero-side payments are read back at most hourly by the Xero payment sync (Xero payment sync, below) |
| Overdue (UX Phase 11, D88) | The Outstanding invoices whose due day is over: `isInvoiceOverdue` in `convex/lib/invoiceOverdue.ts`, the ONE overdue predicate (`ISSUED`, not `PAID`, not a `CREDIT`, the due DAY is over). `dueDate` carries one of two stamps of the same day: its start in the org timezone (a date picked on issue, `startOfDayInTimezone`) or its last millisecond (the payment-terms default, `computeDueDate`); `dueDayStart` reads both (a local midnight is a multiple of 15 minutes in UTC, so a stamp 1 ms short of one is the end-of-day stamp). Every `n days overdue` (the Finance hub row, the job Finance tab, the invoice row, the client record and the Clients list's `nd overdue`) is `invoiceOverdueDays` from the same file, never a local copy of the day math. What is still owed is derived, never stored: `invoiceOutstanding` = `total − amountPaid − xeroAmountCredited`, floored at 0. `counts` returns `overdueCount`, `overdueOutstanding` and `overdueTruncated` (the ISSUED scan hit `SECTION_CAP`, so the figures are a lower bound) for Home's Needs attention line and the More sheet's Finance row. Because it returns a dollar total, `counts` checks the role's `invoice:read` (`requireOrgPermission`), not just the org match |

### Perf — bounded, not a per-project loop (the #942 lesson)

`computeFinanceBundle` (shared by `bundle` and the cheap `counts` query, same
split as `overbookingBoard.ts`) does a small, fixed number of reads: a capped
`organizationId_status` index scan per raw quote status (`SENT`, the legacy
`PUBLISHED`, `DRAFT`), one capped scan per CONFIRMED-or-later project status
(same idiom as `dashboardStats.ts`'s `OPEN_MAINTENANCE_STATUSES` loop), one
capped `ISSUED`-invoice scan that feeds Outstanding AND
Deposit-due simultaneously, then a referenced-only fan-out for any project/
client not already in scope. `SECTION_CAP` (200, exported for tests) is a
defensive ceiling, not the boundedness mechanism itself — each bucket is
bounded by *business state* (a row leaves the moment it's accepted/invoiced/
paid), the same reasoning `overbookingBoard.ts`'s date range provides for its
sections. `capped: boolean` in the response (and the dashboard/test-visible
`SECTION_CAP` export) is the signal if an org ever does exceed it.
`quotes.by_organizationId_status`, `invoices.by_organizationId_status` and
`projects.by_organizationId_status` all already existed on `main` before this
phase — no new indexes were needed.

### Deep links, not a second data model

Every row links to `/projects/{id}?tab=finance` — the project detail page
(`src/app/(app)/projects/[id]/page.tsx`) now seeds its `Tabs` from a `?tab=`
search param (falling back to `equipment`) purely so this screen has somewhere
to land; it's uncontrolled otherwise; no new tab-sync machinery. The page
itself renders nothing but what the aggregation returns — no client name
resolution, no dollar computation, nothing recomputed from `buildFinanceLines`
(R-9.3/R-3.1).

### Dashboard chips reuse the aggregation, not the logic

`useNativeOrgFinanceCounts` (`src/hooks/use-native-dashboard.ts`, mirroring
`useNativeOverbookingCounts`) backs two `NeedsAttention` chips ("N quotes
expiring", "N quotes out") that link to `/finance` — decision 9's "dashboard
chips link here rather than duplicating the logic."

### Filters — client shipped, PM and date-range deferred

The Finance page filters by client name (client-side, over the already-bounded
result set). PM and date-range were scoped out — see "Deferred" below — rather
than shipping a filter that shows raw ids or misrepresents which date it's
filtering on.

## Numbering (zero engine change)

Invoices reuse `src/lib/project-number.ts`'s template/scopeKey/counter engine
**verbatim** — same `renderProjectNumber`/`scopeKeyFor`/`datePartsInTimezone`,
same `projectNumberSequences` counter table, same
`reserveProjectNumberCounter` race-free RMW. The only addition is a namespace
prefix (`"INV:" + scopeKeyFor(...)`, see `src/lib/invoice-number.ts`
`INVOICE_SCOPE_PREFIX`) so the invoice counter and the project-number counter
never collide despite sharing a table. Default format `INV-%YYYY-%SEQ`,
`YEARLY` reset, 4-digit padding — configurable via `OrgSettings.invoiceNumberFormat`
/`invoiceNumberIncrementReset`/`invoiceNumberIncrementPadding`
(`src/lib/org-settings-types.ts`), validated the same way as
`projectNumberFormat` in `updateOrganization`. Unlike project numbers,
invoices have **no manual-entry fallback** — every issued invoice goes
through this engine.

## Derive, don't hand-type

- `clients.paymentProfile` (`FULL_UPFRONT | DEPOSIT_BALANCE`, absent =
  `FULL_UPFRONT`) + `clients.profileDepositPercent` (default 25) — the
  client payment profile now owns "how much deposit". `projects.depositPercent`
  is retired at the application layer (no reader/writer anywhere), but is
  **still declared `v.optional` in the schema** — the original hard removal
  broke the prod Convex deploy, because real pre-#940 wizard values were still
  stored on live project documents and strict schema validation rejects a push
  where an existing document has a field the validator no longer declares.
  `backfillStripProjectDepositPercent.ts` strips it from every project; once a
  run confirms zero remaining, the field can be fully deleted from the
  validator in a follow-up PR.
- `projects.depositPaid`/`invoicedTotal` — moved from "hand-typed wizard
  input, applied nowhere server-side" to recalc-OWNED
  `PROJECT_MONEY_ANCHORS` (same treatment as `equipmentRevenue`/`total`/
  `margin`): summed from this project's `ISSUED` invoices in
  `recalcProjectTotals`, stripped from every client patch regardless of
  lock tier. `issueNative`/`voidNative` call `recalcProjectTotals` directly
  so the derived figures update immediately, not on the next unrelated
  line-item edit.
- The wizard's old "Financial" edit-only block (Deposit %/Deposit
  paid/Invoiced total hand-typed inputs) is REMOVED. `financial-summary.tsx`'s
  client-side `total * depositPercent / 100` math is replaced with a real
  "Invoicing" block (Deposit invoiced / Invoiced to date / Outstanding) fed
  by the derived fields above.

## Category price rollup (FEATUREDOCS/74)

A project category set to `pricingDisplay: "ROLLUP"` prints every one of its
lines on a quote/invoice PDF with the money columns blank and ONE derived
subtotal on the section header. `buildFinanceLines` mirrors that grouping:
every line belonging to such a category folds into a single
`sourceType: "CATEGORY"` snapshot line, so the document a client holds and the
invoice they're billed from are grouped the same way.

The fold is a REGROUPING, never a repricing — the rolled-up line totals the
plain sum of the members it replaces, so the snapshot still sums to exactly
the project totals `recalc.ts` already stored, and "rolling up" can never
change what is billed. It sits where its first member would have appeared,
carries `quantity: 1` (a quantity would imply a per-unit rate the category
doesn't have), and absorbs per-item-revealed rows too — revealing a price is a
display decision, and billing that row separately as well would double it.

`resolveCategoryLineCode` (xeroPush.ts) codes the line: **category override →
org default**, two levels rather than a group's three, because a
`ProjectCategory` is per-project and has no org-level twin to inherit from.

## Lifecycle locks

Quote send/new-version go through the shared
`assertLifecycleGuard(ctx, project, { kind: "financial" })` (FEATUREDOCS/62)
— same FINANCE_LOCKED+ gate every other money-touching mutation uses. Phase C
(#988) folds quote state into the tier resolution itself (`resolveLockTier`),
so a sent revision raises the tier and "cut the next revision" becomes the
sanctioned exit; the gate sites don't change.

**Invoice `createNative`/`issueNative`/`voidNative`/`createCreditNative` do
NOT call `assertLifecycleGuard`.** They used to (create/issue did, until a
live bug: accepting a quote and confirming the project — the normal path to
raising an invoice — puts the project at FINANCE_LOCKED, and the guard's
"financial" kind requires an open unlock session, so every first invoice on a
CONFIRMED+ project failed with `FINANCIALS_LOCKED`). The guard exists to gate
edits to `LOCKED_PROJECT_FIELDS`/`LOCKED_GROUP_FIELDS`/`LOCKED_LINE_ITEM_FIELDS`
(`unitPrice`, `discount`, `taxRate`, group `price`, …) — invoice mutations
never touch those; they only snapshot already-computed totals
(`buildFinanceLines`) into the separate `invoices`/`invoiceLines` tables, which
is exactly what raising an invoice on a locked, confirmed project is supposed
to do. `voidNative`/`createCreditNative` never had the guard; `createNative`/
`issueNative` now match them. No new project status was added for "ready to
invoice" — readiness is derived (the payment-profile-driven "deposit not yet
invoiced" nudge chips on the project's Finance tab), and issuing a BALANCE/FULL
invoice offers a UI-chain prompt to advance the project to `INVOICED` (the
EXISTING project status update mutation — not a new nested mutation). Editing
a project with an issued, non-void invoice warns + requires confirmation; it
never blocks.

## Permissions

`invoice` resource (`convex/lib/permissionsCore.ts`):
`create/read/update/delete/publish/issue/void/xero_push/xero_manage/
record_payment/void_payment` (the last two added by #1055 — payments are
bookkeeping on this SAME resource, not a separate "payment" resource, mirroring
why Xero push/manage live here too). Owner/admin get everything; manager gets
`create/read/update/publish/issue/xero_push/record_payment` (not `delete`/
`void`/`xero_manage`/`void_payment` — correcting a recorded payment stays
owner/admin-only, same tier as void/delete); member gets `create/read`;
warehouse/viewer get `read` only. `xero_manage` gates connecting/
disconnecting Xero and editing coding settings — a more sensitive action
than day-to-day invoice pushing (`xero_push`). `deleteVoidNative` (permanently
deleting a `VOID` invoice, #1055) reuses the plain `delete` action — owner +
admin, not the stricter owner-only bar quotes' `deleteRecalledNative` uses (a
deliberate divergence — see "Delete voided invoice" above).

## Xero integration

### Connection (OAuth2)

`src/server/xero.ts` (the permanent server-only carve-out — external I/O +
secrets, FEATUREDOCS/54's "HMAC/crypto tokens/external API" bucket, same
bucket as `woocommerce`) + `src/lib/xero-client.ts` (the actual HTTP client,
Zod-validated responses — POLICY.md R-8.2.3). `getXeroAuthorizeUrl()` builds
the authorize URL with an HMAC-signed `state` token (`src/lib/xero-oauth-state.ts`,
keyed off `BETTER_AUTH_SECRET`, 10-minute TTL) carrying `{orgId, userId}` —
the **public** callback route (`/api/integrations/xero/callback`, added to
`src/middleware.ts` `publicRoutes`) verifies the state instead of relying on
the session cookie surviving the external redirect through Xero's servers.
The refresh token is encrypted via `src/lib/crypto/secret-vault.ts`
(AES-256-GCM) before it ever touches `xeroIntegrations.refreshTokenEncrypted`;
no access token is persisted — it's minted from the refresh token on demand
and the ROTATED refresh token Xero returns is persisted immediately
(Xero invalidates the old one on every refresh).

**Scopes are granular, not the broad legacy set** — Xero split `accounting.transactions`
into granular scopes on 4 March 2026, and any Xero app created after that date is issued
ONLY the granular set, so `XERO_OAUTH_SCOPES` (`src/lib/xero-client.ts`) requests
`accounting.invoices` (covers invoices/credit notes/quotes — everything this integration
pushes), not the deprecated broad scope.

**The callback route's post-exchange redirect is built from `env.NEXT_PUBLIC_APP_URL`,
never `request.url`** — behind the prod reverse proxy, `new URL(path, request.url)`
resolves off whatever `Host` header Next's Node process sees internally, which isn't
guaranteed to be the public hostname (this shipped once, sending users to
`http://localhost:3000/settings/xero?xero_connected=1` after an otherwise-successful
token exchange). `xeroRedirectUri()` (same file, used to build the Xero-side
`redirect_uri`) already used the trusted env var; the callback's own redirect now
matches it.

### Account-coding cascade

`convex/lib/xeroAccountCascade.ts` — pure resolver functions, unit-tested at
every level:

**Equipment/kit line** (first non-null wins):
1. `projectLineItems.xeroAccountCode` (per-line override)
2. `models.xeroRentalAccountCode`/`xeroSaleAccountCode` (by line kind) OR
   `kits.xeroAccountCode` (kit-parent lines — a kit isn't a model)
3. `categories.xeroAccountCode`
4. `xeroIntegrations.defaultAccountCode` (org default)

**Service** (first non-null wins): line override → per-service-type default
(`xeroIntegrations.serviceAccountDefaults[LABOUR|DELIVERY_TRANSPORT|MISC]`) →
org default. **Tax type**: per-line override → `xeroIntegrations.defaultTaxType`.

**Group** (a priced `projectGroups` row bills as its own invoice line —
`convex/lib/financeSnapshot.ts` "priced groups bill as ONE line"): group
override → `projectGroups.categoryId`'s category default → org default. A
group isn't a model/kit, so it has no level-2 equivalent — reuses
`resolveEquipmentAccountCode` with `modelOrKitCode: null` rather than a
bespoke 2-level function (`resolveGroupLineCode` in `convex/xeroPush.ts`).

Resolved server-side at PUSH time (`convex/xeroPush.ts` `resolveCodingForInvoice`
— one Convex query, all the DB reads through model/kit/category/service-type/
org-default) and snapshotted onto `invoiceLines` — never re-resolved after
push. A variance note surfaces on the push result when a line's Xero tax type
diverges from the org default, so a coding override that implies a different
effective rate than Flow's own project-rate math is never silently invisible.

**Ambiguity resolved, then wired up (2026-08):** WS11/#950 shipped the SALE
line-item workflow; `resolveEquipmentLineCode` now branches `lineKind` on
`projectLineItems.type === "SALE"`, so a SALE line resolves via
`models.xeroSaleAccountCode` instead of the RENTAL branch. A kit-parent line
is unaffected either way (kits aren't sellable — see FEATUREDOCS/67 — so
`isKitParent` and `type === "SALE"` never coincide).

### Line amounts reconcile against Quantity × UnitAmount at the Xero boundary

**Live bug #1 (fixed):** a discounted line's discount never reached Xero.
`pushInvoiceToXero` (`src/server/xero.ts`) used to send only `Quantity`/
`UnitAmount` per line — the Xero `/Invoices` endpoint computes `LineAmount`
itself as `Quantity × UnitAmount` when it isn't supplied, which knows nothing
about `projectLineItems.discount`/`projectGroups.discount` already netted
into `invoiceLines.lineTotal` (`convex/lib/lineTotal.ts` `computeLineTotal` —
`unitPrice · quantity · duration − discount`). A discounted (or multi-day
`duration`-rated) line therefore posted to Xero at its pre-discount gross,
overstating the client's actual charge. The first fix populated
`XeroInvoiceLineInput.lineAmount` from `lineTotal` and sent it as Xero's
`LineAmount` alongside the unchanged `Quantity`/`UnitAmount` — on the
(wrong) assumption that a supplied `LineAmount` overrides Xero's own calc.

**Live bug #2 (fixed):** Xero does NOT treat a supplied `LineAmount` as an
override. When `Quantity`, `UnitAmount`, and `LineAmount` are all present in
one `POST /Invoices` line, Xero validates `LineAmount == Quantity ×
UnitAmount` and rejects the whole push with a 400 ("The line total X does not
match the expected line total Y") the moment they disagree — which they
routinely do, since `lineTotal` is discount- and duration-adjusted while
`quantity`/`unitPrice` on `invoiceLines` are the raw per-unit figures. This
surfaced in production on the first duration- or discount-bearing line pushed
after bug #1's fix shipped.

`buildXeroLineItem` (`src/lib/xero-client.ts`, inside
`upsertXeroDraftInvoice`) now reconciles the two at the wire-format boundary
instead of hoping they already agree:

- **`Quantity × UnitAmount == lineTotal`** (the common single-day,
  undiscounted case) — send all three as-is, nothing to reconcile.
- **`lineTotal` is LOWER** (a discount) — keep `Quantity`/`UnitAmount` as the
  gross rate and send the gap as Xero's own `DiscountAmount`, so Xero's
  internal check (`Quantity × UnitAmount − DiscountAmount`) lands on the same
  figure Flow is asserting via `LineAmount`.
- **`lineTotal` is HIGHER** (duration-multiplied, e.g. a 3-day hire) — Xero
  has no "negative discount" field, so the line collapses to `Quantity: 1`,
  `UnitAmount: lineTotal`; `Quantity × UnitAmount` then already equals
  `LineAmount` with nothing left to reconcile. This changes what the
  Quantity column shows in Xero's own ledger view, but Xero is
  bookkeeping-only here — the client-facing document is Flow's own PDF (see
  "A client-facing finance document is STORED BYTES" in CLAUDE.md), which is
  unaffected.

`lineTotal` is still the one number both a Flow document and the pushed Xero
invoice agree on (R-3.1 — no second, divergent total-calculation path); the
reconciliation only decides HOW that agreement is expressed in Xero's own
line-item shape. No schema change: `invoiceLines.lineTotal` already carried
the correct net figure.

### Per-entity coding override UI

Every level of the cascade above has a write path + form field:

- **Category default** — `categories.xeroAccountCode`, the `Xero account`
  field on the category edit sheet (`src/components/assets/category/category-sheet.tsx`,
  `categoriesEditWrites.editNative`, which sends only what changed). The old
  `category-manager.tsx` dialog (unused, and a full-replace save that cleared
  the code) was deleted in UX sweep 23.
- **Model defaults** — `models.xeroRentalAccountCode`/`xeroSaleAccountCode`,
  a "Xero coding" `SmartFormSection` on `src/components/assets/model-form.tsx`
  (rental and sale are independent — a kit-parent line reads `kits.xeroAccountCode`
  instead, since a kit isn't a model).
- **Kit default** — `kits.xeroAccountCode`, same pattern on
  `src/components/kits/kit-form.tsx`.
- **Line override** — `projectLineItems.xeroAccountCode`/`xeroTaxType`, on
  `src/components/projects/edit-line-item-dialog.tsx`. Note `lineItemWrites.patchNative`
  is a BLOCKLIST model (`LINE_IMMUTABLE_ON_PATCH`), not an allowlist, so these
  two fields technically already passed through server-side before this UI
  landed — what was missing was the client never sending them
  (`buildLineItemSetClear` in `src/hooks/use-line-item-writes.ts`) and no
  length bound (`assertLineItemFields` in `convex/lineItemWrites.ts`), both
  now added (R-8.6.2 — defense-in-depth on a blocklist mutation). Tucked
  behind a collapsed-by-default "Advanced: Xero coding" `Accordion` — this
  dialog is on the everyday line-editing path, unlike category/model/kit
  forms, so the override stays reachable without cluttering the common case.
- **Service override** — `projectServices.xeroAccountCode`/`xeroTaxType`, on
  the `ServiceDialog` in `src/components/projects/services-panel.tsx` — same
  collapsed-by-default `Accordion` treatment, same reasoning.
- **Group override** — `projectGroups.xeroAccountCode`/`xeroTaxType`, on
  `EditGroupDialog` (`src/components/projects/edit-group-dialog.tsx`) — same
  collapsed-by-default `Accordion` treatment (a group's own dialog is also on
  the everyday project-editing path). This dialog uses local `useState`, not
  React Hook Form, so the field is wired directly (`value`/`onChange`), not
  through a `Controller`. Sent as the raw string on every save, never
  `|| undefined` the way `description` is — an omitted/`undefined` key never
  reaches the Convex mutation at all (`JSON.stringify` drops `undefined`
  values), so "clear the override" would otherwise be silently lost instead
  of patching back to unset; `updateGroupNative`'s own `a.xeroAccountCode ||
  undefined` does the clear-on-empty-string itself.

Kit-parent project lines were the other explicit ask ("show up on kits...
when they [are] items on a project") — already covered by the line override
above without any extra work: a kit-parent row (`kitId` set, `isKitChild:
false`) opens the exact same `EditLineItemDialog` as any other equipment
line, with no kit-specific code path that would intercept or hide the Xero
section.

`MappedGroup` (both copies — `src/lib/project-equipment-reconstruct.ts` for
the client-safe equipment-tab bundle, `src/lib/project-line-item-read.ts` for
the server-side read path) and `GroupData`
(`src/components/projects/equipment-row-types.ts`) all needed the two new
fields threaded through explicitly — both are allowlist mappers over the raw
`projectGroups` doc, not passthrough spreads, so a new schema field is
invisible to either read path until added by hand.

All six write paths mirror `categorySchema`/`modelSchema`/etc.'s new
`.max(50)` bound server-side (`assertCategoryFields`/`assertModelFields`/
`assertKitFields`/`assertLineItemFields`/`assertServiceFields`/`assertStrLen`
calls in `updateGroupNative` — R-8.6.2, a browser-direct caller bypassing the
client Zod parse can't skip the bound).

**Shared UI**: `src/components/settings/xero-coding-fields.tsx` —
`XeroAccountCodeField`/`XeroTaxTypeField`, both self-gating on `useXeroLinked()`
(render `null` when unlinked, matching every other Xero-linked-only surface)
and sourced from the same `useXeroCodingOptions()` hook Settings → Xero's own
org-default pickers use (R-3.1 — one mapping from `xeroIntegrations.cachedAccounts`/
`cachedTaxRates` to `ComboboxPicker` options, not five copies). Every "Xero
coding" section on category/model/kit is itself conditionally rendered on
`useXeroLinked()` too — a titled section with self-gating-to-null fields
inside would otherwise show an empty section with no content, which reads as
broken.

**Codeless accounts are excluded from the picker, not just displayed oddly.**
`useXeroCodingOptions()` filters `cachedAccounts` down to `!!a.Code` before
mapping to `ComboboxPicker` options — Xero's Invoices API `AccountCode` field
takes the short account CODE, never the internal `AccountID` GUID, so an
account with no code was never a valid selection regardless. This also fixed
a real bug: the old fallback `a.Code ?? a.AccountID` only triggers on
null/undefined, not on `Code: ""` (which Xero returns for some accounts with
no code assigned) — that account's option `value` silently collapsed to
`""`, the exact sentinel every picker here uses for "nothing selected."
Every UNSET override field then matched that account by coincidence and
rendered it as if selected, which read as "every override defaults to the
first account in the list, and clearing never actually clears."

### Linked gate

`convex/lib/xeroGate.ts` `isXeroLinked(ctx, orgId)` (server) and
`src/hooks/use-xero-linked.ts` `useXeroLinked()` (client) both read the same
`xeroIntegrations.isConnected` flag via `xeroIntegrations.getForOrg` — one
definition of "linked", not two independently-drifting checks. When
unlinked, every coding field (category/model/kit/line/service forms, the
client's Xero contact card, the Settings → Xero page) is hidden but the
stored value is retained, inert.

### Deployment gate

A second, deployment-level gate sits above the org-level linked gate:
`src/server/xero.ts` `isXeroConfigured()` reports whether `XERO_CLIENT_ID`/
`XERO_CLIENT_SECRET` are set at all (unauthenticated — it reveals nothing but
a boolean). When unset, the "Xero" item never renders in the Settings nav
(`src/app/(app)/settings/layout.tsx`, `useServerQuery` — one-shot, never
invalidated, a deployment's env config doesn't change mid-session) and a
direct visit to `/settings/xero` shows a "not configured" message instead of
a "Connect Xero" button that would otherwise throw at click-time
(`requireXeroAppCredentials()` in `src/server/xero.ts`).

### "Push to Xero" both CREATES and UPDATES — same button, same Xero invoice

An issued invoice's `xeroSyncStatus` starts `NOT_SYNCED`, moves to `SYNCED`
on a successful push, or `ERROR` on a failed one. The button used to
disappear the moment it went `SYNCED` — so a correction made on the Flow
side AFTER the first push (a fixed line description, corrected account/tax
coding from the picker fix above) had no way back into Xero short of
editing the invoice there by hand.

`upsertXeroDraftInvoice` (`src/lib/xero-client.ts`, renamed from
`createXeroDraftInvoice`) leans on the fact that Xero's `POST /Invoices` is
itself an upsert: include `InvoiceID` in the body to edit that exact
invoice in place, omit it to create a new one — same endpoint, same shape,
no separate update call. `pushInvoiceToXero` (`src/server/xero.ts`) passes
`invoice.xeroInvoiceId` through when the invoice already has one, and
reports which happened via `XeroPushResult`'s new `updated: boolean` — the
button (`PushToXeroButton`, `project-finance-panel.tsx`) now renders
whenever an invoice is `ISSUED`, regardless of sync status, showing "Push to
Xero" / a filled button pre-sync and "Update in Xero" / an outline button
once `xeroSyncStatus === "SYNCED"`; the toast reads "Updated in Xero" vs.
"Pushed to Xero" from that same flag. `logXeroPushActivity`
(`convex/xeroPush.ts`) takes the same `updated` flag so the activity feed
reads correctly either way, not just "Pushed ... as a draft invoice" on
every re-push. The `activityLogs` row's `action` is `INVOICE_XERO_SYNCED` on
success or `INVOICE_XERO_SYNC_FAILED` on a caught failure (`metadata.detail`
carries the error) — distinct from the narrower, Xero-specific `xeroSyncLogs`
row (below), which isn't shown on `/activity`.

Coding re-resolves on every push, not just the first — `resolveCodingForInvoice`
runs unconditionally, so a corrected category/model account or tax-type
mapping flows into Xero on the next "Update in Xero" click without any
special-casing. This only ever edits the invoice while it's still `DRAFT`
in Xero (Flow never approves it there); if a human has since approved or
voided it in Xero, the update itself is rejected by Xero and surfaces as a
normal `XeroApiError` (via the validation-detail fix above), not a silent
no-op or a duplicate invoice.

### `pushInvoiceToXero` never throws — it returns `{ ok, ... }`

`src/server/xero.ts`'s `pushInvoiceToXero` is a real Next.js Server Action
(`"use server"`), invoked from `PushToXeroButton`
(`project-finance-panel.tsx`) via `useServerMutation`. Next.js redacts every
UNCAUGHT error thrown out of a Server Action in production to a generic
"An error occurred in the Server Components render" message plus an opaque
digest — the actual reason (invoice not ISSUED, client not found, Xero not
connected for this org, `XERO_CLIENT_ID`/`XERO_CLIENT_SECRET` unset on this
deployment, or a real Xero API failure) never reaches the browser. This was a
live bug (2026-07): every one of those precondition checks used a plain
`throw new Error(...)`, so the button failed with an unreadable 500 no matter
which one fired.

Fix: `pushInvoiceToXero`'s return type is `XeroPushResult =
{ ok: true; xeroInvoiceId; varianceNote; autoCreatedContact; updated } | { ok: false; error: string }`
and the WHOLE function body is wrapped in a top-level try/catch that returns
`{ ok: false, error }` instead of letting anything escape — the ONLY way a
Server Action's failure message survives Next's production redaction. The
existing inner try/catch around the actual `upsertXeroDraftInvoice` call
(which marks the invoice `ERROR`, logs the sync event, and writes the
activity log entry) is unchanged; its re-thrown `Error` is now just an
internal signal caught by the outer catch, not something that escapes the
function. `PushToXeroButton` checks `r.ok` in `onSuccess` and shows `r.error`
via `toast.error` when false — `onError` on the hook stays wired only as a
last-resort net for a genuinely unexpected framework-level failure. Any new
`"use server"` action that can fail in an expected way (not-found, wrong
state, integration not connected, …) should follow this same
discriminated-result pattern rather than throwing, or it will hit the exact
same production-only failure mode.

### `xeroGet`/`xeroPost` surface Xero's OWN validation detail, not just the HTTP status

Once `pushInvoiceToXero`'s message could reach the browser (above), a live
push failed with `"Xero push failed: Xero POST /api.xro/2.0/Invoices returned
400"` — technically correct, completely useless. Xero's error response for a
rejected Accounting API call carries the actual reason in the JSON body: a
top-level `Message` plus, for validation failures, an `Elements[]` array
whose `ValidationErrors[].Message` names the specific rejected field (e.g.
`"Account code '9999' is not a valid code for this document."` — a stale or
wrong-region account/tax code from the coding cascade, convex/lib/
xeroAccountCascade.ts, is the most likely real-world cause). `XeroApiError`
always captured this body in its `.body` property, but nothing ever READ
it — the thrown `.message` was always just the bare `"Xero {METHOD} {path}
returned {status}"`, so neither the toast nor the persisted
`invoices.lastSyncError`/`xeroSyncLogs.errorMessage` ever showed it.

`extractXeroErrorDetail`/`xeroErrorMessage` (`src/lib/xero-client.ts`) are the
one place both `xeroGet` and `xeroPost` build their error message now —
`Message` + every `Elements[].ValidationErrors[].Message`, best-effort and
defensive (never throws on an unexpected body shape, since this is diagnostic
text, not domain data). A future Accounting API call added to this file
automatically gets full validation detail in its error for free, as long as
it goes through `xeroGet`/`xeroPost` rather than hand-rolling its own
`!res.ok` check. The OAuth token/connections endpoints (`postToken`,
`listXeroConnections`) are deliberately NOT touched — their error body is
the OAuth2 `{error, error_description}` shape, not this Accounting-API shape,
and they're outside this bug's scope.

### The tax-type picker only offers rates valid for a SALES invoice

With Xero's own validation detail now visible (above), a real push failed
with `"The TaxType code 'INPUT' cannot be used with account code '200'."`
— an operator had picked an expenses-only GST rate (`INPUT`-family, Xero's
"GST on Expenses" side) as the org's default tax type, or as a category/
line override. This integration exclusively creates ACCREC (sales)
invoices (`upsertXeroDraftInvoice`, `Type: "ACCREC"`) — an expenses-only
rate is NEVER valid on any push, regardless of which account it's paired
with, because Xero ties every tax rate to `CanApplyToRevenue`/
`CanApplyToExpenses` flags on the rate itself. The Settings -> Xero
tax-type picker (`XeroTaxTypeField`, `xero-coding-fields.tsx`) offered
every cached rate from BOTH sides identically, with nothing in the UI
distinguishing "GST on Income" from "GST on Expenses" beyond the name —
an easy, silent misconfiguration to make, and one that only ever surfaces
downstream, at push time, on whichever invoice happens to be pushed first.

Fix, at the source rather than downstream: `taxRateSchema`
(`src/lib/xero-client.ts`) now models Xero's `CanApplyToRevenue` boolean
(previously dropped — this file's schemas only model fields the
integration actually reads), so it survives into `xeroIntegrations.
cachedTaxRates`. `revenueApplicableTaxRates()` (`xero-coding-fields.tsx`)
filters `useXeroCodingOptions()`'s `taxRateOptions` to
`CanApplyToRevenue !== false` — deliberately NOT `=== true`, so a cache
written before this field existed (every org's cache, until their next
Settings -> Xero "Refresh") still offers all its rates rather than going
empty. This is the ONE picker instance shared by the org default AND every
category/line/service override (R-3.1) — fixing it here closes the gap at
every level of the cascade in one place, not just the org default.

### Account-coding pickers are searchable, not plain `Select`s

`/settings/xero`'s org-default-account, default-tax-type, and per-service-type
account fields use `ComboboxPicker` (`src/components/ui/combobox-picker.tsx`),
not the plain Radix `Select`. A full chart of accounts commonly runs into the
hundreds of rows — a bare `Select`'s dropdown has no built-in scroll affordance
in this codebase's wrapper and can render off-screen; `ComboboxPicker` gives a
search input plus an internally-scrollable (`max-h-60 overflow-y-auto`) list,
the same component already used everywhere else in the app for name+code
pickers (e.g. the model picker in `asset-form.tsx`). `allowClear` lets a
default be reset back to "unset" (falls through to the next cascade level)
without a separate clear control.

### Client contact mapping

Lives on **Settings → Xero → "Client mapping"** (`src/components/settings/xero-client-mapping.tsx`),
not the client detail page — moved there so mapping doesn't require opening
each client individually: one searchable box (`useClientSearch`, the
indexed `api.search.clients` query, not a whole-org JS filter) lists every
client with its current mapping status, and expanding a row reveals the
actual search/link/unlink UI. That per-client UI itself is unchanged —
`XeroContactCard` (`src/components/clients/xero-contact-card.tsx`) is reused
as-is, just embedded per-row instead of standalone on the client page, so
there's one definition of "how to map a client," not two. Search Xero
contacts by name, or push an unmapped client's invoice and the push flow
auto-creates the contact. **Duplicate protection:** auto-create first tries
an exact-email match against Xero (`findXeroContactByEmail`) and LINKS
instead of creating when found — verified by `src/server/xero.test.ts`'s
mocked-boundary tests. `convex/clientXeroWrites.ts` is deliberately separate
from the general `clientWrites.ts` browser-direct mutations —
`xeroContactId`/`xeroContactName` can only change through a real Xero
search/create/link round trip, never a plain client-form save.

### Reference data cache

`xeroIntegrations.cachedAccounts`/`cachedTaxRates` — fetched on connect and
via a Settings-page "Refresh" action (`refreshXeroReferenceData`); every
account/tax-type picker reads this cache, never Xero directly per keystroke.
A stale-cache banner shows `cacheError`/`cacheRefreshedAt` when the last
refresh failed.

### Sync log

`xeroSyncLogs` (modeled on `wooCommerceOrderLogs`) — one row per
push/contact-sync/token-refresh/reference-fetch attempt, success or failure.

## Key files

| File | Purpose |
|------|---------|
| `convex/schema.ts` | `quotes`, `invoices`, `invoiceLines`, `xeroIntegrations`, `xeroSyncLogs` tables; Xero coding fields on `categories`/`models`/`kits`/`projectLineItems`/`projectServices`; `clients.paymentProfile`/`profileDepositPercent`/`xeroContactId`/`xeroContactName` |
| `convex/quotesWrites.ts` | The five quote verbs: `sendNative`/`recallNative`/`newVersionNative`/`markAcceptedNative`/`markDeclinedNative`; also `deleteVersionNative`/`setQuoteLabelNative` (#1097) |
| `convex/projectVersionsWrites.ts` | `saveVersionNative` (#1085) / `promoteRevisionNative` (#1089) — full story `FEATUREDOCS/70` |
| `convex/backfillInvoiceSourceRevision.ts` / `scripts/convex-backfill-invoice-source-revision.ts` | Best-effort forward migration for `invoices.sourceRevision` (#1097) |
| `convex/quotes.ts` | `listForProject` (with derived `effectiveStatus`) / `revisionStateForProject` |
| `convex/lib/quoteState.ts` | Derived `EXPIRED`, `PUBLISHED`→`SENT` normalisation, `hasAcceptedQuote`, org-checked quote/project loaders |
| `convex/lib/quoteDates.ts` / `src/lib/quote-validity.ts` | Validity default + bounds + timezone-correct `validUntil`/expiry (mirrored pair) |
| `convex/backfillQuoteRevisions.ts` | Forward migration + `verifyQuoteRevisions` |
| `src/hooks/use-quote-writes.ts` / `src/components/projects/project-quote-rail.tsx` | Client wiring for the five verbs + `repriceFromRevision` + the revision row's document action |
| `src/components/projects/finance/send-quote-dialog.tsx` | Quote date/validity/recipient/notes, no money — the send handover state (#989) |
| `src/components/projects/finance/issue-invoice-dialog.tsx` | Invoice date/due date/notes at issue — closes the missing-due-date bug (#989) |
| `src/components/projects/finance/accept-quote-dialog.tsx` | Acceptance date + optional reference, instead of a bare click (#989) |
| `src/components/projects/finance/quote-revision-viewer-dialog.tsx` | Read-only "as of v N" view + vs-previous/vs-current diff (#989) |
| `src/components/projects/finance/reprice-from-revision-dialog.tsx` | "Use vN's pricing for v(N+1)" confirm dialog (#989 §8.1) |
| `src/components/projects/finance/quote-drift-indicator.tsx` / `src/lib/quote-drift.ts` | "Job no longer matches the sent document" summary + banner (#989) |
| `src/components/projects/finance/quote-lock-strip.tsx` | The Finance tab's always-mounted lock explanation (#989) |
| `convex/quotesWrites.ts` `repriceFromRevisionNative` | Composes `newVersionNative` + `restoreProjectSnapshot(FINANCIAL)` in one transaction, one audit entry (#989) |
| `src/lib/invoice-terms.ts` / `convex/lib/invoiceDates.ts` | Payment-terms default + bounds + `computeDueDate` (mirrored pair, #989) |
| `convex/financeArtifacts.ts` | Attach-once artifact mutations + the org-checked context queries the download routes authorise against (#987) |
| `src/server/finance-documents.ts` | `generateQuoteArtifact` / `generateInvoiceArtifact` — render, upload, attach, bin the orphan on a lost race |
| `src/lib/finance-artifacts.ts` / `src/lib/finance-artifact-response.ts` | Artifact file naming + the shared streaming/org-check half of both routes |
| `src/app/api/finance/{quote,invoice}/[id]/pdf/route.ts` | Download the stored document — no regeneration path |
| `convex/invoicesWrites.ts` | `createNative`/`issueNative`/`voidNative`/`deleteDraftNative`/`createCreditNative`; `issueNative` gates on the linked quote (`sourceRevision`) being `ACCEPTED` (2026-08, `QUOTE_NOT_ACCEPTED`) |
| `src/components/projects/finance/project-invoice-ledger.tsx` | The invoice half of the Finance tab — invoice menu, list, issue/void/payment/document dialogs — extracted for reuse by `InvoiceManagerDialog` (2026-08) |
| `src/components/projects/finance/quote-manager-dialog.tsx` / `invoice-manager-dialog.tsx` | Overview tab entry points ("All revisions" / "All invoices") — `Dialog` shells around `ProjectQuoteRail`/`ProjectInvoiceLedger` (2026-08) |
| `convex/lib/financeSnapshot.ts` | `buildFinanceLines` — the shared quote/invoice line-breakdown builder |
| `convex/lib/xeroAccountCascade.ts` | Pure cascade resolver functions |
| `convex/xeroPush.ts` | Push-time coding resolution (in-context DB reads) + apply/fail mutations |
| `convex/xeroIntegrations.ts` / `convex/xeroSyncLogs.ts` / `convex/clientXeroWrites.ts` | Service-only CRUD (mirrors `wooCommerceIntegrations.ts`) |
| `convex/lib/xeroGate.ts` | `isXeroLinked` |
| `src/server/xero.ts` | OAuth connect/callback, reference-data refresh, coding settings, contact mapping, `pushInvoiceToXero` |
| `src/lib/xero-client.ts` | Xero REST API client (OAuth2 + Accounting API), Zod-validated |
| `src/lib/xero-oauth-state.ts` | HMAC-signed OAuth `state` token |
| `src/lib/invoice-number.ts` | Invoice-numbering constants + scopeKey namespace prefix |
| `src/lib/invoices-read.ts` | Service-token read — latest issued invoice number (PDF `invoice_number` token) |
| `src/hooks/use-xero-linked.ts` | Client-side linked gate |
| `src/app/api/integrations/xero/callback/route.ts` | Public OAuth callback route |
| `src/components/settings/xero-client-mapping.tsx` | Searchable client list + per-row `XeroContactCard` (Settings → Xero) |
| `src/components/clients/xero-contact-card.tsx` | The actual per-client search/link/unlink UI, embedded by the above |
| `src/components/ui/combobox-picker.tsx` | Searchable, scrollable account/tax-type pickers on Settings → Xero |
| `src/components/settings/xero-coding-fields.tsx` | `XeroAccountCodeField`/`XeroTaxTypeField` — shared, self-gating cascade override fields used on category/model/kit/line/service forms |
| `convex/financeOrg.ts` | The org-level Finance section's one aggregation query (`bundle`/`counts`, #992) — six bounded sections, no per-project loop |
| `src/hooks/use-native-org-finance.ts` / `useNativeOrgFinanceCounts` (`use-native-dashboard.ts`) | Client wiring for the page subscription + the cheap dashboard-chip counts (#992) |
| `src/app/(app)/finance/page.tsx` | The `/finance` page — six sections, client-name filter, deep links to `?tab=finance` (#992) |

## Testing

Version-switching tests (`deleteVersionNative`, `setQuoteLabelNative`,
`sendNative`'s `liveRevision` targeting, `invoices.sourceRevision`, the
promote dialog) live under `FEATUREDOCS/70`'s own Testing section rather than
duplicated here.

- `convex/lib/xeroAccountCascade.test.ts` — 24 tests, every cascade level +
  rental-vs-sale + service-type branches.
- `convex/xeroPush.test.ts` — 6 tests, cascade resolution IN CONTEXT (real
  DB reads through model/kit/category/service, not just the pure functions).
- `src/lib/xero-client.test.ts` — 22 tests against fixture Xero responses
  (mocked `fetch`), including one asserting a realistic `ValidationErrors`
  body surfaces its specific per-line message, not just the HTTP status;
  one pinning `CanApplyToRevenue` surviving schema parsing on both an
  income and an expenses tax rate; and one asserting `upsertXeroDraftInvoice`
  includes `InvoiceID` in the request body (an UPDATE) when supplied one.
- `src/components/settings/xero-coding-fields.test.ts` — 3 tests on
  `revenueApplicableTaxRates`, the tax-type picker's income-vs-expenses
  filter (drops `CanApplyToRevenue: false`, keeps a pre-fix cache's
  fieldless rates, empty input).
- `src/lib/xero-oauth-state.test.ts` — 5 tamper/expiry tests.
- `src/server/xero.test.ts` — 8 mocked-boundary tests on `pushInvoiceToXero`
  (auto-create-contact idempotency, the Xero-API-failure path, three
  precondition failures — not-ISSUED, not-connected, not-configured —
  asserting each resolves to `{ ok: false, error }` rather than throwing,
  and one asserting a re-push on an already-`SYNCED` invoice threads its
  `xeroInvoiceId` through as an UPDATE rather than a duplicate create).
- `convex/lib/xeroGate.test.ts` — 4 tests, the linked gate + org-scoping.
- `convex/quotesWrites.test.ts` / `convex/invoicesWrites.test.ts` — 42 tests,
  server-computed money, gapless/namespaced numbering, cross-org IDOR guards,
  RBAC, lifecycle-lock gating (including createNative/issueNative on a
  CONFIRMED, finance-locked project raising no unlock-session requirement).
  #986 added the four revision invariants,
  supersede-on-send-not-on-draft, the recall round trip (including restoring
  the superseded predecessor), derived-`EXPIRED` still being acceptable
  (2026-09 — expiry is advisory, not a hard stop), and the
  manager-can-send-but-not-recall / PM-can-recall RBAC split.
- `convex/quoteDates.test.ts` — pins the `convex/lib` ↔ `src/lib` mirror over a
  timezone × instant × validity matrix, and asserts `validUntil` lands on the
  last local instant of its calendar day across DST in both hemispheres, at
  half/quarter-hour offsets, and over month/year/leap boundaries.
- `convex/backfillQuoteRevisions.test.ts` — dry-run/apply split, every migration
  step, idempotency, template exclusion, monotonicity, SERVICE-only access, and
  zero un-migrated rows afterwards.
- `convex/financeArtifacts.test.ts` — 13 tests: attach-once (never overwrites),
  the sent/issued preconditions, service-only access, and a cross-org case per
  function including "the quote is mine but the project isn't".
- `src/server/finance-documents.test.ts` — 11 tests, led by *"a sent quote's PDF
  is byte-identical on repeat download while the live project changes underneath
  it"*: the pipeline is re-primed with different bytes between calls and the
  stored artifact does not move. Plus the invoice equivalent, stamped dates
  (never `now`), the retry path, and orphan cleanup on a lost attach race.
- `src/app/api/finance/__tests__/artifact-routes.test.ts` — 15 tests: streams
  stored bytes and never calls `generatePdf`, cross-org 404s on both routes, a
  403 when the stored file's org doesn't match, `?type=quote` without `preview=1`
  is a 400, and preview requires `invoice:read`.
- `src/lib/pdfme/document-composer.test.ts` / `plugins/gearflow-draft-watermark.test.ts`
  — the watermark reserves exactly its own height, repeats on every page, drops
  no line items, is absent from a normal render, and survives the em dash
  Helvetica can't encode.
- `convex/projectWrites.test.ts` — the acceptance gate on `CONFIRMED`: blocked
  without an accepted revision, satisfied by one, unsatisfied by a merely-SENT
  one or another org's (IDOR), the admin/PM override with its audited
  justification, and `revision` being un-forgeable and un-clearable.
- `convex/recalc.test.ts` — 4 new tests for the derived `depositPaid`/
  `invoicedTotal` fields.
- `convex/quotesWrites.test.ts` (#989) — `repriceFromRevisionNative`: seeds the
  next draft with an earlier revision's money fields leaving structure
  untouched, exactly one audit entry, rejects a source quote from another
  project / with no stored snapshot / while the current revision is still an
  open draft, RBAC and cross-org IDOR.
- `convex/invoicesWrites.test.ts` (#989) — regression: `invoiceDate`/`dueDate`
  are always stamped even when the caller supplies neither (the bug this
  closes), an explicit override wins, and the org's configured
  `paymentTermsDays` is respected.
- `convex/invoiceDates.test.ts` — pins the `convex/lib` ↔ `src/lib`
  `paymentTermsDays` mirror and the `computeDueDate` contract.
- `src/components/projects/finance/__tests__/send-quote-dialog.smoke.test.tsx`
  — jsdom smoke test that actually **opens** the send dialog and its recipient
  `combobox-picker.tsx` inside the Radix modal `Dialog` (the standing
  Radix/Base-UI-in-modal regression class), and asserts no monetary input
  exists anywhere in the form.
- `convex/financeOrg.test.ts` (#992) — 11 tests: every section's true-positive
  row against deliberate noise (an ACCEPTED quote absent from Quotes
  out/Expiring, a DRAFT on a CANCELLED project absent from Never sent, a PAID
  invoice absent from Outstanding, a client with an already-issued deposit
  absent from Deposit due); cross-org IDOR (a caller never sees another org's
  rows, and a token/orgId mismatch rejects); `counts` mirrors `bundle`'s
  section lengths; and the boundedness regression guard — a fixture with
  `SECTION_CAP + 25` SENT quotes asserts the result stays capped and
  `capped: true`, not a full collect.
- `src/app/(app)/finance/__tests__/finance-page.smoke.test.tsx` — jsdom smoke
  test rendering every section (populated and empty/zero-noise states) and the
  client-name filter, per CLAUDE.md's overlay-UI convention.

## Deferred (not built in this PR)

- ~~**Xero payment-status poll.**~~ Built by follow-up automation phase 2
  (Xero payment sync, below): `src/server/xero-payment-sync.ts` on the notification
  cron, invoice-level (Status / AmountPaid / AmountCredited / AmountDue) rather
  than Payments, merged with Flow-recorded payments as max(Flow, Xero) — never
  overwriting them.
- **Project financial tab "invoiced/paid/outstanding" summary** beyond what
  `financial-summary.tsx`'s new Invoicing block already shows.
- **Live Xero verification — partial.** The OAuth connect/callback round trip
  HAS since been exercised against Xero's live servers (a real developer app,
  post-deploy) and works end to end. A real invoice push has still only been
  exercised against fixture responses (`src/lib/xero-client.test.ts`), never
  a live Xero org's Accounting API.
  Two live-only gotchas discovered so far, both fixed: (1) Xero split the
  broad `accounting.transactions` OAuth scope into granular scopes on 4 March
  2026 — any app created after that date is issued ONLY the granular set, so
  `XERO_OAUTH_SCOPES` (`src/lib/xero-client.ts`) requests `accounting.invoices`,
  not the deprecated broad scope. (2) the OAuth callback route's post-exchange
  redirect must be built from `env.NEXT_PUBLIC_APP_URL`, never `request.url`
  — see "Connection (OAuth2)" above.
- **`/finance`'s PM and date-range filters (#992).** Client-name filtering
  shipped; PM and date-range did not. PM needs a display-name resolution for
  `projectManagerId` that doesn't exist anywhere in the app yet (see
  "Org-level Finance section" above); date-range was left out because the six
  sections don't share one meaningful date field (validity vs. rental end vs.
  due date) and a single control would misrepresent at least one section.


## Document presentation options (send-time)

- **`quotes.combineServices`** — stamped at send (Send dialog checkbox). The quote PDF
  prints billable services like a rolled-up category (FEATUREDOCS/74): every service
  still lists, its own price is blank, and the "Services" heading carries the
  "Combined price" (derived `sum(lineTotal)`, never stored). Presentation only; totals
  are unchanged.
- **Capped-rate wording** — a line priced by the weekly cap never prints
  "charged as N wk (capped)" on any document (`breakdownLabel` returns ""); the line
  total already states the charge. The in-app equipment table still shows it.
- **Draft preview for non-live versions** — the quote rail (viewing vN) and the Send
  dialog offer "Preview draft" for vN, same as v1.

### Xero payment sync (invoice payment state read-back)

Read-only, invoice-level: for every Flow invoice pushed to Xero and not yet settled, read
`Status` / `AmountPaid` / `AmountCredited` / `AmountDue` (`fetchXeroInvoiceStates`, batches of
40, `summaryOnly=true`) — never just Payments, since voids, credit-note allocations and
overpayments made in Xero never appear as one. Stored on the invoice as `xeroStatus`,
`xeroAmountPaid`, `xeroAmountCredited`, `xeroAmountDue`, `xeroCheckedAt`;
`recomputeInvoicePaymentState` reads **max(Flow paid, Xero paid)** so a payment recorded in both
counts once. Runs from the notification cron (`src/server/xero-payment-sync.ts`, at most hourly
per org via `xeroIntegrations.paymentsSyncedAt`) and on demand from **Settings → Xero →
Payments → Check now**. Token refresh is serialised by a lease on `xeroIntegrations`
(`tokenLeaseHolder`/`tokenLeaseUntil`, `src/lib/xero-token.ts`) so the sync and an invoice push
can't both spend the same rotating refresh token.

## The job Finance tab (the Ledger layout, 2026-12-10)

**On the record-card kit, one size smaller (2026-12-11).** The money line is a `lead` `RecordCard` with the kit's
`CardFigure` (28px, was 32px) and `StageStrip` (the four steps); the next step is an `inset` `RecordCard`; the
stale-pricing notice is the kit's `NoticeCard`; `Documents` is a 15px `CardTitle`. Words, verbs and gates are
unchanged (DESIGN.md "Record cards, one size smaller").

`FinanceTabSlot` (`src/components/projects/job-tab-slots.tsx`) composes, top to bottom. It replaced
UX Phase 10's four position tiles and Quotes / Invoices words-switch (`?fin=` is gone), which said
the total four times and the same "nothing invoiced yet" fact three ways.

- **The money line** (`finance/money-line.tsx`, words in `src/lib/finance-ledger.ts`, pure):
  ONE headline figure (`Quoted, incl. GST` + the FROZEN total while nothing is invoiced, or
  `Job total` with no quote out; `Outstanding` / **`Overdue`** + what is owed once invoices exist;
  `Paid in full`), a context line (`Quote v2 · sent 10 Dec · valid until 9 Jan` / `of $x invoiced ·
  $y not raised yet`) and four steps, `Quoted → Accepted → Invoiced → Paid`, each with its value
  and a bar filled by the share raised / paid; the first step not done is current. DERIVED from
  the live quote (`effectiveStatus`) and `deriveInvoicingState`, never stored. No margin here.
- **Next** — ONE sentence and at most one primary verb (`Send quote vN`, `Mark accepted`,
  `Create quote vN+1`, `Invoice ▾`, `Record payment`; while it shows, the job header's `Advance to …`
  goes quiet, as on Overview: `MoneyLine`'s `onPrimaryShown` → the page's `advanceQuiet`), with a quieter second verb only when a
  payment is due AND more is left to raise, or an expired quote (`Mark accepted` or a new version).
  Money on an invoice outranks the quote's story: an org that invoices without marking the quote
  accepted is asked for payment, never "mark it accepted". Each verb opens the SAME dialog the
  rows use (`SendQuoteDialog`, `AcceptQuoteDialog`, `RecordPaymentDialog`,
  `CreatePartialInvoiceDialog`, `useCreateRemainingInvoice`, `quoteWrites.newVersion`): a second
  entry point, never a second write path. On a phone the verbs pin above the bottom nav
  (`PinnedAboveBottomNav`). No verb while a historical version is on screen.
- **Stale-pricing notice** under Next. Given the quote the client holds (`quoteOut`), it adds
  `vN went out at the old price, so repricing means sending the client a new version.`
- **Documents** — ONE list (`FinanceDocuments`): invoices first once there are any, otherwise the
  quote first. The rows are the SAME `ProjectInvoiceLedger` and `ProjectQuoteRail` Overview's
  manager dialogs embed (R-3.1), in their `inLedger` mode: the invoice list draws no header (the
  money line owns `Invoice ▾` and the "not raised" figure); the quote rail drops its explainer
  sentence, its `Send quote vN` (the next step offers it; `Create quote vN+1` and a viewed
  version's send stay), the "can't be confirmed until accepted" sentence, and shows only the
  newest revision with the rest under `Show n earlier revisions`. A revision with no invoices says
  nothing (the old "No invoices from this revision yet." repeated on every row).
- **`What makes up $X`** — a disclosure, closed by default (`FinanceBreakdown`, `$sub + GST $tax`
  on its summary), holding the Financials card: what the client pays, what it costs us, and the
  margin. Margin and costs render by PRESENCE: `null` is absent, never `$0` (owner ruling
  2026-11-24, `jobCostVisible`).
- **Xero** as one line at the foot (`finance/xero-line.tsx`: organisation, synced / to push /
  failed from the invoices already loaded, `Check payments now`, Settings).
- **Invoice header**, outside the Ledger only (Overview's manager dialog,
  `project-invoice-ledger.tsx`): the overline, a one-line hint (`Not yet fully invoiced · $x of $y
  still to raise · <Client>'s partials default to 25% · Payment terms …`) and `Invoice ▾`
  (`finance/invoice-menu.tsx`: `Partial balance…` with `defaults to 25%`, `Remaining balance` with
  the amount).
- **Rows**: an invoice row is `status word · number (a draft: "Deposit (draft)", never the raw
  enum) · kind tag (Deposit 25% / Balance / Full / Credit note, `invoiceKindTag`) · Xero chip
  (`Xero ✓` / `Xero failed` / `not in Xero`) · dates · total right-aligned`; the dates read `from
  quote v3 · not numbered until issued` (draft), `issued 6 Nov · due 20 Nov · 3 days overdue`,
  `… · $x to go` (part paid). A quote row reads `sent 4 Nov to Priya Shah · accepted 6 Nov · ref
  PO 77812` (`quoteFactsLine`; `never sent` for a draft) with the frozen total at the right.
- **Row verbs live in ⋯** (`src/lib/row-actions/quote-row.ts`, `invoice-row.ts`; absent, never
  disabled): quote ⋯ = View, Send… (the open live draft only), Rename, Mark accepted, Chase,
  Declined, Recall, Delete permanently (owner, recalled drafts); invoice ⋯ = **Issue…** (draft),
  **Credit note…** (issued, not already credited, `invoice:create`), Delete draft, Void,
  Delete permanently. `Record payment` and `Push to Xero` deliberately stay on the invoice row. A paid invoice offers no `Record payment`. On a phone each quote and invoice row stacks: the word, the number and the total on the first line, the tags and dates under it, the verbs wrapping below. In the Ledger, `Create quote vN+1` is a quiet text button under the quote revisions, not an outline button above them.
  The page-level `Create quote vN+1` stays in the quote list's head; `Send quote vN` is the money line's next step.
- **One status word per invoice** (`invoicePillState`, `convex/lib/invoiceOverdue.ts`; D56:
  Void · Credit · Draft · Paid · **Overdue** · Part paid · Issued) as a dot and a word, with a
  date line (`issued 6 Nov · due 20 Nov`, `3 days overdue`, `paid 8 Nov`). Quote rows say Draft ·
  Sent · Accepted · ... (`src/lib/quote-status-label.ts`), never the raw enum.
- **Credit note** (`finance/credit-note-dialog.tsx`) calls the existing `createCreditNative`
  (`danger: medium`): it cuts a DRAFT credit; nothing is issued or numbered until `Issue…`. It
  has no Undo (a financial issue or void never does); an unwanted draft is removed with the
  confirmed `Delete draft`.
- **Financials card**: Revenue and Costs in two columns with ONE margin, ex GST (the operational
  P&L's net margin when loaded, else the project's), `Billed as 2 weeks 1 day · change` as the
  sub-heading, `Show group pricing`. Maintenance and labour revenue moved into the Costs column
  (with the `Maintenance records →` link); the Invoiced / Deposit lines moved to the tiles.
  Second fidelity pass: the header carries a `Pricing locked` pill (`useProjectPricingLock`) and the
  `Show group pricing` toggle (unpriced groups list as `Unpriced`); the sub-heading adds `GST 10%`;
  Services and Labour are ONE cost line (`Services & labour`) and Sub-hire reads `(confirmed orders)`;
  with job cost and a DRAFT sub-hire order (`subHires.listByProject`, `subHire:read`) a note says
  draft orders book revenue but no cost until confirmed. Not built: a `Sub-hire charged on` revenue
  row (no sub-hire revenue figure is carried on the project; needs backend).
- **Quote and invoice rows** are hairline rows, not bordered cards. The quote row menu gains
  `Compare with the job now` (opens the revision viewer on its `vs the job now` side). `Delete draft`
  for a never-sent quote stays a Versions-tab verb (#1231); `Raise an invoice from vN` and
  `Copy payment details` need backend.
  `ProjectCostsPanel` and `ProjectFinancePanel` are gone. The P&L is read only when a margin is
  present, so a zero-filled `operationalCosts` is never rendered as real.
- **One margin, ex GST.** `projects.margin` is `taxableAmount - costs` (`marginExGst` in
  `convex/lib/recalc.ts`; before this phase it was `total - costs`, which included the GST).
  The tile and the Financials card show THAT figure; the P&L's net margin (also minus
  maintenance) is not shown as a second margin.
- **Post-deploy (run once per deployment, by the owner; nothing runs it automatically).**
  Rows keep the old GST-inclusive `margin` until their next recalc. The internal,
  idempotent `backfillProjectMargin:backfillProjectMarginPage` recomputes `margin` from the
  stored buckets and patches only that field where it differs (no activity row, no
  `updatedAt`, no recalc, so locked jobs' money cannot move). Run it in pages until
  `isDone`: `pnpm exec convex run --prod backfillProjectMargin:backfillProjectMarginPage '{"cursor": null}'`,
  then repeat with the returned `cursor`. It returns `{ scanned, patched, cursor, isDone }`;
  a second full pass reports `patched: 0`.
- **Stored-bytes rules are unchanged**: every PDF action is a download of the stored artifact,
  a watermarked preview for a draft, or the explicit retry; no new live-render path.

## The org Finance hub (UX Phase 17 slice 3, spec §9j) — read side

`/finance` is now ONE list at a time on `ListPage`: the title `Finance` with no count, head words `Quotes n` /
`Invoices n` (`?tab=`; the only place the two counts print, never repeated in a sub line or after the title), four money
words that deep-link (Quoted → `?tab=quotes&seg=sent`, Awaiting payment → `?tab=invoices&seg=issued`, Invoiced
this month → `…&seg=all`, Overdue → `…&seg=overdue`), each tab's own strip (Quotes: All · Draft · Sent ·
Accepted · Expired; Invoices: All · Draft · Deposit due · Issued · Paid · Overdue), search, sort and paging in
the URL. It replaced the five stacked cards (`financeOrg.bundle` stays for the API/MCP; the page no longer reads
it). Surfaces: `src/components/finance/finance-hub.tsx`, the pure config `src/lib/list-views/finance.ts`.
A quote row is named `#num vN`; its job name is the Job column's top line on desktop, so it rides the sub-line only
on a phone (`subtitleOnPhone`). A row whose job could not be read (a deleted job's quote or invoice) says
`Quote vN` / `Job not found`, never `— vN` or a bare dash. The Job cell's client line (`jobCellLines`) drops a client
that only repeats the job's name (`clientUnderJob`, shared with the Jobs list and the Schedule): `#num` alone on an invoice.

Reads (`convex/financeHub.ts`, derived facts in `convex/lib/financeHubFacts.ts`): `quotesPage`, `invoicesPage`
and `hubCounts`, so the strip, the head counts, the money words and the table are derived from the same loaders.
- **Derived status, never the stored column.** A quote's word is `effectiveQuoteStatus` (Expired = `validUntil <
  now && SENT`, `PUBLISHED` reads as `SENT`; an expired quote is in `Expired` for 7 days or until acknowledged,
  older ones are under All only; declined and superseded are under All only after `Also show`). An invoice's word is
  the ONE pill, `invoicePillState` (D56: Overdue outranks Part paid; Paid outranks Overdue); `Issued` is Issued plus
  Part paid, `Overdue` is its own. `Deposit due` lists the JOBS still to invoice (a project row with the deposit to
  raise), and is the JOB PAGE's own rule: `depositDueForJob` (`convex/lib/invoicingState.ts`, built on
  `deriveInvoicingState`, re-exported by `src/lib/project-invoicing-state.ts`) says an agreed job whose invoicing has
  NOT started and which still has something to raise is due; the client's `paymentProfile` does not gate it (it only
  supplies the default %). An agreed job is one not yet over (`DEPOSIT_CANDIDATE_STATUSES`: Awaiting payment to On site):
  once the gear is back or the job is closed out the whole job is owed, so a finished job with no invoice in Flow is not
  nagged for a deposit (the job page still offers one). Its rows are jobs, so the first column is `Job` and the footer
  counts `jobs`. The old org-board copy (`financeOrg`'s DEPOSIT_BALANCE rule, `depositDue` /
  `depositDueCount`) is gone. Each candidate job's invoices are read through `invoices.by_projectId` (org-checked,
  from the budget); a job the budget can't cover is counted as unknown, never shown as a confident Deposit due.
- **Money is behind `canSeeJobCost`** (invoice:read and not a `noFinancials` key): totals, owed amounts, the
  deposit to raise and the four money words are ABSENT (no column, no words, never zero), and `total` is not a
  sort key for such a caller (a refused key is the default order, ascending). The role/key sentinel sweep is in
  `convex/financeHub.test.ts`.
- **Bounds, and "at least".** Each raw status is read newest-first from `by_organizationId_status` (org and order in
  the index, then the cap: 150 quotes, 300 draft/void and 1,500 ISSUED invoices), and the referenced projects and
  clients come from ONE `ReadBudget`. A paid invoice stays ISSUED, and no index reaches "unpaid" or "overdue" without
  the settled ones, so a cut ISSUED read drops the OLDEST rows: exactly the long-overdue ones. Every figure or count
  derived from a cut read is therefore a floor and the server flags it (`hubCounts.approx`): the head word prints
  `Invoices 27+`, the money words print `at least`, and the tab's strip counts are left off (a bare number
  would be a confident floor). Never a confident number that is too low.
- **Org timezone.** `Invoiced this month` starts at the first instant of the month in the ORG's timezone
  (`startOfMonthInTimezone`; invoices are stamped in it) and the row dates print in it (`timezone` is returned with
  every page), so 00:10 on 1 Dec in Sydney is December.
- A caller without invoice read (`callerMayRead`) gets empty pages and `null` counts, on top of the org match.
- A row opens the job's Finance tab, where the STORED PDF lives; the hub renders no finance document. The row ⋯
  carries `Open on the job` and, for a fresh expired quote with `invoice:publish`, `Acknowledge expired` (the
  live write the old Expiring card had). The Xero column and a one-line "Xero isn't connected" note follow the
  integration's state. Chase, Record payment, Void, bulk verbs and `+ New` land in slice 4.

### Hub actions, bulk and filters (UX Phase 17 slice 4, spec §9j.2)

Every verb calls an EXISTING write or route; the hub invents none, and a verb the caller may not do is ABSENT
(`src/lib/row-actions/finance.ts`, pure builders: a handler is passed only when the permission holds).
- **Chase is copy-only (D54).** `ChaseDialog` builds text with `src/lib/finance-chase.ts` and copies it to the
  clipboard; Flow never emails a client. Money lines appear only when the row carried money. Proved at runtime
  (no mail function is called) and structurally (`finance-no-email.test.ts` scans the hub's modules).
- **Draft previews name the exact document** (`hubPreviewHref`): an invoice by `invoiceId`, a quote by the `versionId` it was built from (a draft with none previews the live version).
- **Record payment** (`RecordPaymentDialog`), **Mark accepted** (`AcceptQuoteDialog`, its gates and
  justification), **Void** (`VoidInvoiceDialog`: a reason; the copy says exactly what `voidNative` does: the invoice goes VOID, the job's money is recounted, the number and document stay, and Xero is NOT touched. `voidNative` does not check payments, so the hub offers Void only on an invoice with no recorded payment, `hasPayments` on the row) and
  **Delete draft** run the existing mutations through `useHubActions`. Void and delete are confirmed `danger`
  verbs; none of them has an exact reverse, so none offers an Undo (documented, not omitted by accident).
- **PDFs are stored bytes.** `Open PDF` streams `/api/finance/{quote,invoice}/[id]/pdf`; `Generate PDF` uses the
  attach-once `generate*Artifact` (never overwrites); a draft only `Preview`s (watermarked, never stored).
- **Bulk** (`src/lib/finance-bulk.ts`): capped at 50 (`MAX_FINANCE_BULK`), each row checked for eligibility and then
  written by the existing mutation, which gates it server-side; a refusal is that row's skip. The toast names
  what was skipped and why. No bulk verb has an exact reverse, so none offers Undo.
- **Export** (`src/lib/finance-export.ts`) goes through `toCsv` (formula guard) and prints a money column only
  when the server sent money for the rows.
- **Filters** (Client, Kind, Issued, Xero, Show) are list-URL params on `QUOTES_SPEC`/`INVOICES_SPEC`, resolved
  server-side in `convex/lib/financeHubFacts.ts` (`quotePassesFilters` / `invoicePassesFilters`), so counts and
  pages agree. `Invoiced this month` links to `?tab=invoices&seg=all&issued=month`.
- **+ New…** opens `JobPickerDialog` (jobs via `projects.listPage`), then goes to that job's Finance tab; the hub
  creates no document itself.
- **Filter args are bounded server-side** (`assertFilterBounds` in `convex/financeHub.ts`): at most 50 values per array, 64 characters per client id, 200 per search; `sent`/`validity`/`issued` are literal unions (`7d|30d|90d`, `issued` also `month`) and `kindIn`/`xeroIn` use the schema's own enums.
- **Bulk ticks span pages.** Ticked ids resolve against every row the hook has seen (a phone's "Show more" keeps earlier pages ticked); a tick with no row data left is named in the toast ("N selected rows no longer in the list"), never dropped, and the 50-cap counts what was ticked.
- **Bulk Xero push is paced** (`XERO_PUSH_SPACING_MS`, 4 s between starts): Xero allows 60 calls a minute per organisation, a push makes up to ~4, and `xero-client` has no 429 retry. A bulk push of n therefore takes about 4n seconds. It shows a progress toast (`Pushing 12 of 50 to Xero…`) with a Cancel that stops starting new pushes and reports what ran (`cancelled, N not started`), and refuses a second batch while one is running.


## Backend lane BK-L (2026-12)

- **Raise an invoice from vN**: `invoicesWrites.createNative({ fromRevision })` bills an ACCEPTED revision's own frozen
  `quotes.snapshot` (`convex/lib/invoiceRevisionBasis.ts`, org + project checked, the revision NUMBER is the only input;
  money is never caller-supplied). The quote row ⋯ offers it on an accepted revision and raises a BALANCE draft
  (so it never double-bills a partial already raised); the invoice's `sourceRevision` is that revision.
- **Delete draft has an exact Undo**: `deleteDraftNative` records the draft + lines in its audit row (`recordRowOp`);
  `undoDeleteDraftNative` (ids only) puts them back. Refuses if the id exists again, the job/client is gone, or a
  restored partial would exceed the job.
- **Sub-hire charged on**: `projectCosts.operationalCosts.subHireRevenue` (derived on read from the live lines with a
  `subHireId`, `subHireChargedRevenue` in `convex/lib/recalc.ts`; all-zero below the job-cost line). The Financials card
  prints it as its own Revenue row and takes it off Equipment so the subtotal still adds up.
- **Copy payment details for email** (issued invoice ⋯): copies the org's own `documents.paymentDetails` plus the amount
  due (`getInvoicePaymentDetails`, `invoicePaymentText`). Copy-only: Flow never emails a client.

### Hub fidelity pass (UX mockup fidelity, ops lane)
- The four money words render in the head's sub-line slot (UNDER `Finance`, above the strip). Still absent below the job-cost line.
- Desktop cells are two-line (`src/components/finance/hub-cells.tsx`, text from the pure builders in `list-views/finance.ts`): Status + a line
  (`quoteStatusLine`: `5d left` / `expires today` / `expired 3d ago`; `invoiceStatusLine`: `18d overdue · $2,950 to go`, money only when sent),
  Date (`quoteDateLines` / `invoiceDateLines`: Sent over valid-to, Due over issued · paid; a paid or void invoice is `Issued 6 Dec`
  over `$x paid`, never the Status word again) and Job (name over client / `#num · client`).
  The phone keeps the single-line facts; `facts.status` carries the line there.
- Head ⋯ (`hubPageMenu`): `Export Quotes|Invoices (CSV)` (rows on the page, same `toCsv` guard) and `Xero settings`; Columns joins when a list has optional columns.
  Saved Views (`UrlSavedViewsMenu`, tableId `finance-quotes|invoices`) with two built-ins each. The `Deposit due` rows carry `Raise a deposit invoice…`
  and a draft invoice `Issue on the job…` (both open the job's Finance tab, where the existing writes live). Menu copy: `Chase · copy a follow-up`, `Retry Xero push`.
- `+ New ▾` is built (integration): `buildFinanceNewMenu` (`New quote…` / `New invoice…`, each absent without its permission) as `ListPage`'s menu primary; each opens the existing kind-aware job picker for that kind. Sent filter `Older` / `Never sent` is built (see below).
- Contact is an opt-in column (⋯ › Columns) on both lists: the client's `contactName`, read with the client `financeHub.loadRefs` already loads (`HubProjectRef.clientContact`).
  The PM column (BK-F) is an opt-in column too: `HubProjectRef.projectManager` is the job's `projectManagerId` resolved to a NAME by
  `financeHub.loadRefs`, only for a user who is a member of the caller's org (`members.by_org_user`, then `users`), else null; it sits behind
  the same `invoice:read` gate as every row and is bounded by the read budget. `Xero sync…` (head ⋯, invoices tab, connected + `xero_manage` or
  `xero_push`) is `XeroSyncDialog`: the organisation, `n synced · n to push · n failed` from `hubCounts.xero` (derived from the rows already read; a
  floor, `at least`, when `approx.invoices`), `Check payments now` (the SAME `syncXeroPaymentsNow` as Settings › Xero) and a link to Settings.
  There is no `Push n` in the dialog: pushing stays per row / selected rows (`Sync to Xero n`, paced, cancellable). The quotes Sent word is `Last 7 days / Last 30 days / Older / Never sent`
  (`quotePassesFilters`: older = over 30 days; never = never sent).

## Internal lines never bill
Internal gear (FEATUREDOCS/10) is stripped before any money is computed: `loadTotalsBundle` (recalc / allocation) and
`buildFinanceLines` / `financeSnapshot.ts` drop effectively-Internal lines and groups via ONE `buildInternalIndex`, so an
invoice, a quote snapshot and the Xero push never see them and a rolled-up category's subtotal excludes them. The quote and
invoice PDFs omit them (`structureLineItems` `omitInternal`, FEATUREDOCS/13); readiness never calls one unpriced. A stored
document stays stored bytes: flipping a line Internal later never rewrites a sent quote or issued invoice.
