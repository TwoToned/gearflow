"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Download,
  Eye,
  FileText,
  History,
  Send,
} from "lucide-react";
import { quoteStatusLabel } from "@/lib/quote-status-label";
import { quoteFactsLine } from "@/lib/quote-row-facts";
import { useClientContacts } from "@/hooks/use-clients";
import { StatusWord } from "@/components/ui/status-word";
import { ownerOnlyQuoteRowActions, quoteRowFlags, standardQuoteRowActions } from "@/lib/row-actions/quote-row";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../convex/_generated/api";
import { useQuoteWrites } from "@/hooks/use-quote-writes";
import { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { generateQuoteArtifact } from "@/server/finance-documents";
import { diffSnapshotEntries, type SnapshotEntryLike } from "@/lib/project-snapshot-diff";
import { summarizeDrift, describeDrift } from "@/lib/quote-drift";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { chaseSummary } from "@/lib/finance-chase";
import { quoteStatusIntent, intentStyles, intentBorderClass } from "@/lib/status-colors";
import { daysUntilValidUntil, QUOTE_EXPIRING_SOON_DAYS } from "@/lib/quote-validity";
import { useCanDo, useIsOwner } from "@/lib/use-permissions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { ActionMenu } from "@/components/ui/action-menu";
import type { ActionItem } from "@/lib/primitives/types";
import { CanDo } from "@/components/auth/permission-gate";
import { SendQuoteDialog } from "@/components/projects/finance/send-quote-dialog";
import { AcceptQuoteDialog } from "@/components/projects/finance/accept-quote-dialog";
import { DeleteRecalledDialog } from "@/components/projects/finance/delete-recalled-dialog";
import { QuoteRevisionViewerDialog } from "@/components/projects/finance/quote-revision-viewer-dialog";
import { useStableNow } from "@/hooks/use-stable-now";

/**
 * The Finance tab's QUOTE section (#989) — the structured workflow that
 * replaces "press the Documents button and hope". One row per revision over
 * the project's single `revision` counter (#986), with the five verbs, a send
 * dialog that captures quote date / validity / recipient (no money — R-9.3), a
 * read-only revision viewer + diff, and the reprice-from-revision forward-only
 * undo (§8.1).
 */

/** Rows beyond this are collapsed behind "Show N earlier revisions" — a haggled
 *  job reaching v7 would otherwise push invoices below the fold. */
const INITIAL_VISIBLE_REVISIONS = 3;
/** In the Finance tab's Ledger only the newest revision shows; the rest fold under `Show n earlier`. */
const initialVisibleRevisions = (inLedger: boolean | undefined) => (inLedger ? 1 : INITIAL_VISIBLE_REVISIONS);

interface QuoteRevisionDoc {
  id: string;
  version: number;
  /** DERIVED — `EXPIRED` is never stored (convex/lib/quoteState.ts). Always
   *  branch on this, never on the raw `status` column, which can still read
   *  `PUBLISHED` on a row the backfill hasn't reached. */
  effectiveStatus: string;
  sentAt?: number;
  /** DEPRECATED pre-#986 name — a row only the backfill hasn't reached yet
   *  can carry this instead of `sentAt`. Checked alongside it wherever "was
   *  this ever sent" matters (deleteDraft vs. deleteRecalled eligibility),
   *  mirroring `convex/quotesWrites.ts`'s own check. */
  publishedAt?: number;
  quoteDate?: number;
  validUntil?: number;
  validityDays?: number;
  snapshot?: unknown;
  snapshotId?: string | null;
  /** The STORED document for this revision (#987) — the bytes the client was
   *  given. Null on a never-sent draft, and on a sent revision whose render
   *  failed (which is what the retry action is for). */
  pdfFileId?: string;
  /** #1080/#1097 — internal name for the version, editable from the row.
   *  Printed on the document only when `labelOnDocument` was stamped at send. */
  label?: string;
  /** Who the send went to, and how it was accepted (spec §8b row facts). */
  recipientContactId?: string;
  acceptedAt?: number;
  acceptanceRef?: string;
  /** Set while a sent revision is recalled (status DRAFT again; cleared by the re-send). */
  recalledAt?: number;
  /** #1233 (Phase 6) — the REAL `projectVersions` row this revision's snapshot
   *  was built from. Absent on every pre-#1233 row (treated as targeting the
   *  live version, same fallback `convex/lib/quoteState.ts` uses server-side).
   *  Used only to resolve a project-version "v{N}" tag for display — never to
   *  gate a verb, which stays keyed on `effectiveStatus` exactly as before. */
  versionId?: string;
}

/** A single project version, the subset `ProjectQuoteRail` needs for display
 *  and for targeting a send (#1233 Phase 6 UI follow-up). Mirrors
 *  `ProjectVersionSummary` (`project-version-context.tsx`) rather than
 *  importing it directly, so this file doesn't have to know about the
 *  context's full shape (R-3.6) — the one caller that has a real
 *  `ProjectVersionSummary` (`ProjectFinancePanel`) narrows it down. Not
 *  exported — only used inside this file; `QuoteRailVersionContext` below
 *  (which IS exported, `ProjectFinancePanel` builds one) carries the same
 *  shape out to callers structurally, so a second exported name for it would
 *  be redundant (R-4.2 — knip flags an unused exported type). */
interface QuoteRailProjectVersion {
  id: string;
  number: number;
  label?: string;
}

/**
 * #1233 (Phase 6) UI follow-up — threaded down by the ONE caller under
 * `ProjectVersionProvider` that needs it (`ProjectFinancePanel`, the Finance
 * tab). `undefined` (every other embed site: the Overview tab's `QuoteMoneyLine`/
 * `QuoteManagerDialog`) behaves EXACTLY like `{ versions: [], viewing: null }`
 * — always targets the live version, byte-identical to every pre-follow-up
 * caller. FEATUREDOCS/78: Overview is deliberately live-only, same as every
 * other Overview card, so it doesn't opt in.
 */
export interface QuoteRailVersionContext {
  /** Every real `projectVersions` row for the project (live + non-live) —
   *  used only to resolve a quote's own `versionId` to a human "v{N}" so a
   *  second SENT quote on another version is never ambiguous with THIS row's
   *  own quote-revision number (a different counter — FEATUREDOCS/78's "two
   *  numbering schemes" note). */
  versions: QuoteRailProjectVersion[];
  /** Non-null only while the page is viewing a NON-live version. */
  viewing: QuoteRailProjectVersion | null;
}

/** The lineage subset of an invoice this rail needs (#1080/#1097) — `sourceRevision`
 *  is stamped once at CREATE and never updated (design §3.6). Not exported:
 *  `ProjectFinancePanel` passes its `invoices.listForProject` rows straight
 *  through, which structurally satisfies this shape without importing it. */
interface InvoiceLineageDoc {
  id: string;
  invoiceNumber?: string;
  kind: string;
  status: string;
  total: number;
  sourceRevision?: number;
}

type ReasonVerb = "recall" | "decline";
export interface ReasonTarget {
  id: string;
  version: number;
  verb: ReasonVerb;
}

interface ProjectQuoteRailProps {
  projectId: string;
  orgId: string | undefined;
  projectNumber: string;
  clientId?: string | null;
  projectStatus?: string | null;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
  /** #1080/#1097 — for the per-version invoice lineage line. Loaded once by
   *  the parent (`ProjectFinancePanel` already queries `invoices.listForProject`
   *  for its own ledger) and passed down rather than a second query (R-3.1). */
  invoices?: InvoiceLineageDoc[];
  /** #1233 (Phase 6) UI follow-up — see `QuoteRailVersionContext`'s own doc. */
  versionContext?: QuoteRailVersionContext;
  /**
   * Embedded in the Finance tab's document list (the Ledger layout): the money line above
   * already says what to do next, so the rail drops its explainer sentence, its `Send quote vN`
   * (the next step offers it), the "can't be confirmed until accepted" sentence, and shows only
   * the newest revision with the rest folded under `Show n earlier revisions`.
   */
  inLedger?: boolean;
}

/** The quote row at `liveRevision`, if any — pulled out to a plain function
 *  (rather than inline in `ProjectQuoteRail`) purely to keep that component's
 *  own branch count down (R-3.6). */
function findLiveQuote(quotes: QuoteRevisionDoc[], liveRevision: number): QuoteRevisionDoc | null {
  return quotes.find((q) => q.version === liveRevision) ?? null;
}

interface QuoteRailDerivedVersionState {
  viewingVersion: QuoteRailProjectVersion | null;
  allProjectVersions: QuoteRailProjectVersion[];
  /** The viewed version's OWN quote row, if any (Phase 6's `quotes.versionId`). */
  viewedVersionQuote: QuoteRevisionDoc | null;
  /** Mirrors `assertSendTargetIsWritable` server-side exactly
   *  (`convex/quotesWrites.ts`): writable only when there's no existing row
   *  for the target version, or that row is still a DRAFT — computed here so
   *  the header never offers a click the server would just reject. */
  viewedVersionQuoteWritable: boolean;
  sendCurrentLabel: string | undefined;
  /** #1233 (D19) — count of quotes currently SENT/EXPIRED/ACCEPTED, across
   *  every version. `quotes` already lists EVERY row regardless of target
   *  version (R-3.1 — no new query), so nothing is hidden by construction;
   *  this only drives whether `MultipleVersionsQuotedNotice` renders. */
  outWithClientCount: number;
}

/**
 * #1233 (Phase 6) UI follow-up — every version-aware derived value
 * `ProjectQuoteRail` needs, computed in ONE place so the component's own body
 * stays a straight line of prop-passing (R-3.6 — the same reason
 * `findLiveQuote`/`quoteRowFlags` are already standalone functions in this
 * file rather than inlined into the component, which was already at its
 * complexity budget before this follow-up).
 */
/** #1233 — the viewed version's own quote row, if any, plus whether a send
 *  targeting it is writable. Split out purely to keep
 *  `resolveQuoteRailVersionState` (and transitively `ProjectQuoteRail`)
 *  within complexity budget (R-3.6). Mirrors `assertSendTargetIsWritable`
 *  server-side exactly (`convex/quotesWrites.ts`) — writable only when
 *  there's no existing row for the target version, or that row is still a
 *  DRAFT — so the header never offers a click the server would just reject. */
function resolveViewedVersionQuote(
  quotes: QuoteRevisionDoc[],
  viewingVersion: QuoteRailProjectVersion | null,
): { quote: QuoteRevisionDoc | null; writable: boolean } {
  if (!viewingVersion) return { quote: null, writable: false };
  const quote = quotes.find((q) => q.versionId === viewingVersion.id) ?? null;
  return { quote, writable: quote == null || quote.effectiveStatus === "DRAFT" };
}

/** #1233 (D19) — count of quotes currently SENT/EXPIRED/ACCEPTED, across
 *  every version. Split out for the same complexity-budget reason as
 *  `resolveViewedVersionQuote` above. */
function countOutWithClientQuotes(quotes: QuoteRevisionDoc[]): number {
  return quotes.filter((q) => {
    const flags = quoteRowFlags(q);
    return flags.isHeldByClient || flags.isAccepted;
  }).length;
}

function resolveQuoteRailVersionState(
  quotes: QuoteRevisionDoc[],
  versionContext: QuoteRailVersionContext | undefined,
  liveQuoteForPromote: QuoteRevisionDoc | null,
): QuoteRailDerivedVersionState {
  const viewingVersion = versionContext?.viewing ?? null;
  const allProjectVersions = versionContext?.versions ?? [];
  const { quote: viewedVersionQuote, writable: viewedVersionQuoteWritable } = resolveViewedVersionQuote(quotes, viewingVersion);
  const sendCurrentLabel = viewingVersion ? (viewedVersionQuote?.label ?? viewingVersion.label) : liveQuoteForPromote?.label;
  const outWithClientCount = countOutWithClientQuotes(quotes);
  return { viewingVersion, allProjectVersions, viewedVersionQuote, viewedVersionQuoteWritable, sendCurrentLabel, outWithClientCount };
}

/** Every embed site (`ProjectFinancePanel`, `QuoteManagerDialog`) must assign a
 *  client before rendering `<ProjectQuoteRail>` — checked at the call site
 *  rather than inside the rail itself, which is already at its complexity
 *  budget (R-3.6). Shared here so the message can't drift between sites. */
export const ASSIGN_CLIENT_FOR_QUOTES_MESSAGE = "Assign a client to this job to generate quotes.";

export function ProjectQuoteRail({ projectId, orgId, projectNumber, clientId, projectStatus, subtotal, taxAmount, total, invoices, versionContext, inLedger }: ProjectQuoteRailProps) {
  // Frozen at mount: `now` only drives the DERIVED expiry read, and a value that
  // changed every render would re-subscribe the queries on every render.
  const now = useStableNow();
  const invoiceWrites = useInvoiceWrites();
  const [reasonTarget, setReasonTarget] = useState<ReasonTarget | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [acceptTarget, setAcceptTarget] = useState<QuoteRevisionDoc | null>(null);
  const [viewerTarget, setViewerTarget] = useState<QuoteRevisionDoc | null>(null);
  // `Compare with the job now` opens the viewer already on its "vs the job now" side.
  const [viewerMode, setViewerMode] = useState<"current" | undefined>(undefined);
  const openViewer = (quote: QuoteRevisionDoc, mode?: "current") => {
    setViewerMode(mode);
    setViewerTarget(quote);
  };
  const [deleteRecalledTarget, setDeleteRecalledTarget] = useState<QuoteRevisionDoc | null>(null);
  const [labelTarget, setLabelTarget] = useState<QuoteRevisionDoc | null>(null);
  const [showAll, setShowAll] = useState(false);

  const quotes = useAuthedQuery(api.quotes.listForProject, orgId ? { orgId, projectId, now } : "skip");
  const revisionState = useAuthedQuery(
    api.quotes.revisionStateForProject,
    orgId ? { orgId, projectId, now } : "skip",
  );
  const quoteWrites = useQuoteWrites();
  const contacts = useClientContacts(clientId ?? undefined, orgId);
  const contactNames = Object.fromEntries((contacts ?? []).map((c) => [c.id, c.name || c.email || ""]));

  const newVersionMutation = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });

  if (quotes === undefined || revisionState === undefined) {
    return <p className="t-micro text-faint">Loading quotes…</p>;
  }

  const { revision, liveRevision, hasAcceptedQuote, draftQuoteId, liveQuote } = revisionState;
  const hasOpenDraft = draftQuoteId != null || quotes.length === 0;
  const visibleQuotes = showAll ? quotes : quotes.slice(0, initialVisibleRevisions(inLedger));
  const hiddenCount = quotes.length - visibleQuotes.length;
  const liveQuoteForPromote = findLiveQuote(quotes, liveRevision);

  // #1233 (Phase 6) UI follow-up — `viewingVersion` is non-null ONLY while
  // the Finance tab is showing a non-live `projectVersions` row (threaded in
  // via `versionContext`; every other embed site omits it, so this is always
  // null there — see `QuoteRailVersionContext`'s own doc).
  const {
    viewingVersion,
    allProjectVersions,
    viewedVersionQuoteWritable,
    sendCurrentLabel,
    outWithClientCount,
  } = resolveQuoteRailVersionState(quotes, versionContext, liveQuoteForPromote);

  return (
    <div className={inLedger ? "flex flex-col gap-2" : "space-y-2"}>
      {/* In the Ledger the header's verb sits UNDER the revisions (`order-last`), not floating above them. */}
      <div className={inLedger ? "order-last" : undefined}>
        <QuoteRailHeader
          revision={revision}
          liveRevision={liveRevision}
          hasOpenDraft={hasOpenDraft}
          onSend={() => setSendOpen(true)}
          onCreateNextVersion={() => newVersionMutation.mutate(undefined)}
          creatingNextVersion={newVersionMutation.isPending}
          viewingVersion={viewingVersion}
          viewedVersionQuoteWritable={viewedVersionQuoteWritable}
          inLedger={!!inLedger}
        />
      </div>

      <MultipleVersionsQuotedNotice count={outWithClientCount} />

      {orgId && (
        <InlineQuoteDrift
          projectId={projectId}
          orgId={orgId}
          revision={revision}
          liveQuote={liveQuote}
          quotes={quotes}
          onSeeWhatChanged={(quote) => openViewer(quote)}
        />
      )}

      <QuoteRevisionList
        quotes={quotes}
        visibleQuotes={visibleQuotes}
        hiddenCount={hiddenCount}
        showAll={showAll}
        onShowAll={() => setShowAll(true)}
        revision={revision}
        liveRevision={liveRevision}
        invoices={invoices}
        projectId={projectId}
        now={now}
        contactNames={contactNames}
        allProjectVersions={allProjectVersions}
        sendableQuoteId={viewingVersion ? null : draftQuoteId}
        onSend={() => setSendOpen(true)}
        onAccept={setAcceptTarget}
        onDecline={(quote) => setReasonTarget({ id: quote.id, version: quote.version, verb: "decline" })}
        onRecall={(quote) => setReasonTarget({ id: quote.id, version: quote.version, verb: "recall" })}
        onView={(quote) => openViewer(quote)}
        onCompare={(quote) => openViewer(quote, "current")}
        onDeleteRecalled={setDeleteRecalledTarget}
        onEditLabel={setLabelTarget}
        onChase={(quote) => {
          void navigator.clipboard.writeText(chaseSummary(projectNumber, quote, { subtotal, taxAmount, total }, now));
          toast.success("Follow-up copied");
        }}
        onRaiseInvoice={
          clientId
            ? (quote) =>
                void invoiceWrites
                  .create(projectId, clientId, { kind: "BALANCE" }, quote.version)
                  .then(() => toast.success(`Draft invoice raised from v${quote.version}. Find it under Invoices.`))
                  .catch((e) => toast.error(convexErrorMessage(e, "Couldn't raise the invoice")))
            : undefined
        }
      />

      <UnacceptedLiveQuoteNotice liveQuote={liveQuote} hasAcceptedQuote={hasAcceptedQuote} hidden={inLedger} />

      <ReasonDialog target={reasonTarget} onClose={() => setReasonTarget(null)} />

      <EditLabelDialog target={labelTarget} onClose={() => setLabelTarget(null)} />

      {deleteRecalledTarget && (
        <DeleteRecalledDialog
          open={!!deleteRecalledTarget}
          onOpenChange={(open) => !open && setDeleteRecalledTarget(null)}
          quoteId={deleteRecalledTarget.id}
          label={`${projectNumber} v${deleteRecalledTarget.version}`}
        />
      )}

      <SendQuoteDialog
        open={sendOpen}
        onOpenChange={setSendOpen}
        projectId={projectId}
        projectNumber={projectNumber}
        orgId={orgId}
        clientId={clientId}
        revision={liveRevision}
        currentLabel={sendCurrentLabel}
        subtotal={subtotal}
        taxAmount={taxAmount}
        total={total}
        projectStatus={projectStatus}
        targetVersion={viewingVersion}
      />

      <QuoteRailTargetDialogs
        projectId={projectId}
        orgId={orgId}
        quotes={quotes}
        acceptTarget={acceptTarget}
        onCloseAccept={() => setAcceptTarget(null)}
        viewerTarget={viewerTarget}
        viewerMode={viewerMode}
        onCloseViewer={() => setViewerTarget(null)}
      />
    </div>
  );
}

/**
 * #1233 (Phase 6) UI follow-up — while viewing a non-live version
 * (`viewingVersion` non-null), the header offers exactly one thing: send
 * THAT version's own quote, labelled unambiguously with the PROJECT version
 * number ("Send v{N}'s quote") rather than the quote-revision "v{N}" the live
 * branch below uses — the two are different counters (FEATUREDOCS/78's "two
 * numbering schemes" note), and reusing the same word for both here is
 * exactly the ambiguity a version-aware label exists to avoid. The live-only
 * "Create quote v{revision+1}" verb doesn't apply to a specific non-live
 * version at all (there's no per-version revision lineage to advance — see
 * `versions.createNative`/the Versions panel for how a NEW `projectVersions`
 * row gets made), so it's never offered here. When the viewed version
 * already has a non-draft quote (SENT/ACCEPTED/…), no button is shown at all
 * — the row's own actions (Recall, Accept, Decline) are the way forward, the
 * same way the live branch relies on row actions once nothing is "the open
 * draft" left to send.
 */
const LEDGER_HEADER_VERB = { variant: "ghost", className: "px-0" } as const;
const RAIL_HEADER_VERB = { variant: "line" } as const;

function QuoteRailHeader({
  revision,
  liveRevision,
  hasOpenDraft,
  onSend,
  onCreateNextVersion,
  creatingNextVersion,
  viewingVersion,
  viewedVersionQuoteWritable,
  inLedger,
}: {
  revision: number;
  liveRevision: number;
  hasOpenDraft: boolean;
  onSend: () => void;
  onCreateNextVersion: () => void;
  creatingNextVersion: boolean;
  viewingVersion: QuoteRailProjectVersion | null;
  viewedVersionQuoteWritable: boolean;
  inLedger: boolean;
}) {
  // In the Ledger the next step already offers `Send quote vN`: the header would only repeat it.
  if (inLedger && !viewingVersion && hasOpenDraft) return null;
  // In the Ledger the verb is a quiet text button under the revisions (it is not the next step), never
  // a lone outline button floating on its own line above them.
  // No side padding on the text button, so its icon lines up with the list's left edge.
  const verb = inLedger ? LEDGER_HEADER_VERB : RAIL_HEADER_VERB;
  return (
    // Phone: the verb goes under the explainer, right-aligned, instead of pushing off the screen edge.
    <div className={inLedger ? "flex" : "flex items-center justify-between max-md:flex-col max-md:items-end max-md:gap-2"}>
      {/* No `Quotes` heading: the Finance tab's Quotes word and the dialog's title already name it. */}
      {!inLedger && (
        <div className="min-w-0 max-md:self-stretch">
          <p className="t-micro text-faint">Sending freezes pricing at that revision. Flow generates the PDF; it does not email the client.</p>
        </div>
      )}
      <CanDo resource="invoice" action="publish">
        {viewingVersion ? (
          viewedVersionQuoteWritable && (
            <Button type="button" {...verb} size="sm" onClick={onSend}>
              <Send className="h-3.5 w-3.5" /> Send v{viewingVersion.number}&rsquo;s quote
            </Button>
          )
        ) : hasOpenDraft ? (
          // #1080/#1097 — sends whatever is LIVE, not necessarily the
          // allocator's high-water mark (a promote can leave them apart).
          <Button type="button" variant="line" size="sm" onClick={onSend}>
            <Send className="h-3.5 w-3.5" /> Send quote v{liveRevision}
          </Button>
        ) : (
          <Button type="button" {...verb} size="sm" loading={creatingNextVersion} onClick={onCreateNextVersion}>
            <FileText className="h-3.5 w-3.5" /> Create quote v{revision + 1}
          </Button>
        )}
      </CanDo>
    </div>
  );
}

/** #1233 (D19) — cross-version visibility banner: `quotes` already lists
 *  every quote row for the project regardless of target version (project-
 *  scoped, not version-scoped, R-3.1 — no new query), so nothing is hidden
 *  by construction; this only makes "more than one is out with the client
 *  right now" impossible to miss by scanning the list. Same visual language
 *  as `VersionStrip`'s own info state (`intentStyles`/`intentBorderClass`). */
function MultipleVersionsQuotedNotice({ count }: { count: number }) {
  if (count <= 1) return null;
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-[var(--radius)] border-l-[3px] px-3 py-2 text-sm",
        intentBorderClass("info"),
        intentStyles.info.bg,
        intentStyles.info.text,
      )}
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {count} quotes are currently with the client at once, across different versions of this project — sending one
        version&rsquo;s quote never cancels another&rsquo;s (see the version tag on each row below).
      </span>
    </div>
  );
}

/**
 * "This job no longer matches v<N>" (#989 §6.5) — inlined from the deleted
 * shared `QuoteDriftIndicator` component (Project Versioning v2 Phase 5,
 * #1231: that shared component is one of the surfaces `VersionStrip`
 * absorbs, but its drift STATE isn't rebuilt into the strip this phase —
 * see FEATUREDOCS/78's Phase 5 section). `diffSnapshotEntries`/
 * `summarizeDrift`/`describeDrift` (`src/lib/quote-drift.ts`,
 * `src/lib/project-snapshot-diff.ts`) are unchanged — only the shared
 * wrapper component is gone, not the underlying logic (R-3.1: this and
 * `overview/quote-card.tsx`'s own inline copy both call the same functions).
 */
function InlineQuoteDrift({
  projectId,
  orgId,
  revision,
  liveQuote,
  quotes,
  onSeeWhatChanged,
}: {
  projectId: string;
  orgId: string;
  revision: number;
  liveQuote: { id: string; snapshotId?: string | null; version: number } | null | undefined;
  quotes: QuoteRevisionDoc[];
  onSeeWhatChanged: (quote: QuoteRevisionDoc) => void;
}) {
  const snapshotId = liveQuote?.snapshotId ?? null;
  const version = liveQuote?.version ?? revision;
  const snapshotEntries = useAuthedQuery(
    api.projectLocksRead.snapshotEntries,
    snapshotId ? { snapshotId, orgId } : "skip",
  );
  const currentEntries = useAuthedQuery(
    api.projectLocksRead.currentEntries,
    snapshotId ? { projectId, orgId } : "skip",
  );

  if (!snapshotId || snapshotEntries === undefined || currentEntries === undefined) return null;
  const rows = diffSnapshotEntries(snapshotEntries as SnapshotEntryLike[], currentEntries as SnapshotEntryLike[]);
  const summary = summarizeDrift(rows);
  if (!summary.hasDrift) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border-l-[3px] border-l-warn bg-warn-soft px-3 py-2 text-sm text-warn">
      <span>
        This job no longer matches v{version} — {describeDrift(summary)}.
      </span>
      <button
        type="button"
        className="shrink-0 font-semibold underline underline-offset-2"
        onClick={() => {
          const q = quotes.find((qt) => qt.id === liveQuote?.id);
          if (q) onSeeWhatChanged(q);
        }}
      >
        See what changed
      </button>
    </div>
  );
}

function QuoteRevisionList({
  quotes,
  visibleQuotes,
  hiddenCount,
  showAll,
  onShowAll,
  revision,
  liveRevision,
  invoices,
  projectId,
  now,
  contactNames,
  allProjectVersions,
  sendableQuoteId,
  onSend,
  onAccept,
  onDecline,
  onRecall,
  onView,
  onCompare,
  onDeleteRecalled,
  onEditLabel,
  onChase,
  onRaiseInvoice,
}: {
  /** The open live draft the strip's `Send quote vN` sends; only its row's ⋯ offers Send. */
  sendableQuoteId: string | null;
  onSend: () => void;
  quotes: QuoteRevisionDoc[];
  visibleQuotes: QuoteRevisionDoc[];
  hiddenCount: number;
  showAll: boolean;
  onShowAll: () => void;
  revision: number;
  liveRevision: number;
  invoices?: InvoiceLineageDoc[];
  projectId: string;
  now: number;
  /** contact id -> display name, for `sent … to <contact>`. */
  contactNames: Record<string, string>;
  /** #1233 — every real `projectVersions` row, for the per-row "v{N}" tag
   *  (`RevisionMeta`). Empty when the caller didn't opt in (Overview) — the
   *  tag then never renders, same as today. */
  allProjectVersions: QuoteRailProjectVersion[];
  onAccept: (quote: QuoteRevisionDoc) => void;
  onDecline: (quote: QuoteRevisionDoc) => void;
  onRecall: (quote: QuoteRevisionDoc) => void;
  onView: (quote: QuoteRevisionDoc) => void;
  onCompare: (quote: QuoteRevisionDoc) => void;
  onDeleteRecalled: (quote: QuoteRevisionDoc) => void;
  onEditLabel: (quote: QuoteRevisionDoc) => void;
  onChase: (quote: QuoteRevisionDoc) => void;
  /** Present when the job has a client to invoice. */
  onRaiseInvoice?: (quote: QuoteRevisionDoc) => void;
}) {
  if (quotes.length === 0) {
    return <p className="t-micro text-faint">No quote yet — sending creates v{revision}.</p>;
  }
  return (
    <>
      <ul>
        {visibleQuotes.map((quote) => (
          <QuoteRevisionRow
            key={quote.id}
            quote={quote}
            isLive={quote.version === liveRevision}
            invoicesForVersion={invoices?.filter((inv) => inv.sourceRevision === quote.version) ?? []}
            projectId={projectId}
            allProjectVersions={allProjectVersions}
            recipientName={quote.recipientContactId ? contactNames[quote.recipientContactId] : undefined}
            onSend={quote.id === sendableQuoteId ? onSend : undefined}
            onAccept={() => onAccept(quote)}
            onDecline={() => onDecline(quote)}
            onRecall={() => onRecall(quote)}
            onView={() => onView(quote)}
            onCompare={() => onCompare(quote)}
            onDeleteRecalled={() => onDeleteRecalled(quote)}
            onEditLabel={() => onEditLabel(quote)}
            onChase={() => onChase(quote)}
            onRaiseInvoice={onRaiseInvoice ? () => onRaiseInvoice(quote) : undefined}
            now={now}
          />
        ))}
      </ul>
      {hiddenCount > 0 && !showAll && (
        <button
          type="button"
          className="flex items-center gap-1.5 t-micro text-faint underline underline-offset-2"
          onClick={onShowAll}
        >
          <History className="h-3 w-3" /> Show {hiddenCount} earlier revision{hiddenCount === 1 ? "" : "s"}
        </button>
      )}
    </>
  );
}

function UnacceptedLiveQuoteNotice({
  liveQuote,
  hasAcceptedQuote,
  hidden,
}: {
  liveQuote: { id: string } | null | undefined;
  hasAcceptedQuote: boolean;
  /** In the Finance tab's Ledger the money line's next step already says it. */
  hidden?: boolean;
}) {
  if (hidden || !liveQuote || hasAcceptedQuote) return null;
  return (
    <p className="t-micro text-warn">
      This project can&rsquo;t be confirmed until a quote revision is marked accepted (admins and the
      project&rsquo;s PMs can override with a reason).
    </p>
  );
}

/** The three revision-scoped dialogs (accept / viewer / reprice) — each keyed
 *  off its own "target" state, so only one mounts at a time. */
/** #1231 note: "Reprice from revision" is gone — `repriceFromRevisionNative`
 *  was deleted in #1229 Phase 3, superseded by `versions.createNative`
 *  ("New version from vN"), now exclusively a Versions panel verb. The
 *  viewer dialog's own Reprice button is disabled (`canReprice={false}`)
 *  rather than removed, so its layout doesn't shift. */
function QuoteRailTargetDialogs({
  projectId,
  orgId,
  quotes,
  acceptTarget,
  onCloseAccept,
  viewerTarget,
  viewerMode,
  onCloseViewer,
}: {
  projectId: string;
  orgId: string | undefined;
  quotes: QuoteRevisionDoc[];
  acceptTarget: QuoteRevisionDoc | null;
  onCloseAccept: () => void;
  viewerTarget: QuoteRevisionDoc | null;
  viewerMode?: "current";
  onCloseViewer: () => void;
}) {
  const previousQuote = viewerTarget
    ? (quotes.find((q) => q.version === viewerTarget.version - 1) ?? null)
    : null;

  return (
    <>
      {acceptTarget && (
        <AcceptQuoteDialog
          open={!!acceptTarget}
          onOpenChange={(open) => !open && onCloseAccept()}
          quoteId={acceptTarget.id}
          version={acceptTarget.version}
          isExpired={acceptTarget.effectiveStatus === "EXPIRED"}
        />
      )}

      {viewerTarget && orgId && (
        <QuoteRevisionViewerDialog
          open={!!viewerTarget}
          onOpenChange={(open) => !open && onCloseViewer()}
          projectId={projectId}
          orgId={orgId}
          quote={viewerTarget}
          previousQuote={previousQuote}
          canReprice={false}
          initialMode={viewerMode}
          nextVersion={viewerTarget.version + 1}
        />
      )}
    </>
  );
}

/**
 * One revision in the rail. Identity is `v<version>` — a quote has no document
 * number of its own (decision 5); it is referred to everywhere as
 * `<projectNumber> v<version>`, and the project number is already on the page.
 */
/**
 * The Chase action's clipboard text (#1225, Q2) — same grammar as
 * `SendQuoteDialog`'s `copySummary`, plus the sent date and days remaining
 * so the operator has enough context to write their own follow-up. Pure so
 * it's testable without mounting the rail.
 */
function QuoteRowActions({
  quote,
  flags,
  onView,
  onCompare,
  onSend,
  onAccept,
  onDecline,
  onRecall,
  onDeleteRecalled,
  onEditLabel,
  onChase,
  onRaiseInvoice,
}: {
  quote: QuoteRevisionDoc;
  flags: ReturnType<typeof quoteRowFlags>;
  onView: () => void;
  onCompare: () => void;
  onSend?: () => void;
  onAccept: () => void;
  onDecline: () => void;
  onRecall: () => void;
  onDeleteRecalled: () => void;
  onEditLabel: () => void;
  onChase: () => void;
  onRaiseInvoice?: () => void;
}) {
  const canPublish = useCanDo("invoice", "publish");
  const isOwner = useIsOwner();

  const actions: ActionItem[] = [
    ...(canPublish ? standardQuoteRowActions(flags, { onView, onCompare, onSend, onAccept, onDecline, onRecall, onEditLabel, onChase, onRaiseInvoice }) : []),
    ...(isOwner ? ownerOnlyQuoteRowActions(flags, { onDeleteRecalled }) : []),
  ];

  return <ActionMenu spec={{ items: actions }} label={`v${quote.version} actions`} />;
}

/** #1231 note: the row's "Make live" button is gone — making a version live
 *  is now exclusively the header pill / Versions panel's job (design §5.1),
 *  not a per-quote-row action wired onto a QUOTE revision number that may no
 *  longer line up 1:1 with a `projectVersions` row's own number. */
function QuoteRevisionRow({
  quote,
  isLive,
  invoicesForVersion,
  projectId,
  allProjectVersions,
  onSend,
  onAccept,
  onDecline,
  onRecall,
  onView,
  onCompare,
  onDeleteRecalled,
  onEditLabel,
  onChase,
  onRaiseInvoice,
  now,
  recipientName,
}: {
  recipientName?: string;
  quote: QuoteRevisionDoc;
  isLive: boolean;
  invoicesForVersion: InvoiceLineageDoc[];
  projectId: string;
  allProjectVersions: QuoteRailProjectVersion[];
  /** Set only on the open draft the strip's `Send quote vN` would send. */
  onSend?: () => void;
  onAccept: () => void;
  onDecline: () => void;
  onRecall: () => void;
  onView: () => void;
  onCompare: () => void;
  onDeleteRecalled: () => void;
  onEditLabel: () => void;
  onChase: () => void;
  onRaiseInvoice?: () => void;
  now: number;
}) {
  const flags = quoteRowFlags(quote);

  return (
    <li className="flex flex-col gap-1.5 border-t border-line py-2.5 text-table-cell first:border-t-0">
      {/* Phone: the facts take the full width and the verbs go under them; side by side they crushed the facts. */}
      <div className="flex items-center justify-between gap-2 max-md:flex-col max-md:items-stretch">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={onView}>
          <RevisionMeta quote={quote} isLive={isLive} now={now} allProjectVersions={allProjectVersions} recipientName={recipientName} />
        </button>
        <div className="flex shrink-0 items-center gap-1.5 max-md:flex-wrap">
          <QuoteDocumentAction quote={quote} projectId={projectId} />
          <QuoteRowActions
            quote={quote}
            flags={flags}
            onView={onView}
            onCompare={onCompare}
            onSend={onSend}
            onAccept={onAccept}
            onDecline={onDecline}
            onRecall={onRecall}
            onDeleteRecalled={onDeleteRecalled}
            onEditLabel={onEditLabel}
            onChase={onChase}
            onRaiseInvoice={onRaiseInvoice}
          />
        </div>
      </div>
      <InvoiceLineageNote invoicesForVersion={invoicesForVersion} version={quote.version} />
    </li>
  );
}

/** Per-version invoice lineage (#1080/#1097, design §3.6) — `sourceRevision` is
 *  stamped once at CREATE and never updated, so this always reflects the
 *  version that actually produced an invoice's figures, even after a later
 *  promote moves the project's live version elsewhere. */
function InvoiceLineageNote({ invoicesForVersion, version }: { invoicesForVersion: InvoiceLineageDoc[]; version: number }) {
  // Nothing raised from this revision says nothing: the line repeated on every row and read as noise.
  if (invoicesForVersion.length === 0) return null;
  return (
    <p className="pl-1 t-micro text-faint">
      {invoicesForVersion.length} invoice{invoicesForVersion.length === 1 ? "" : "s"} from v{version}:{" "}
      {invoicesForVersion.map((inv, i) => (
        <span key={inv.id}>
          {i > 0 && ", "}
          {inv.invoiceNumber ?? inv.kind} ({formatCurrency(inv.total)})
        </span>
      ))}
    </p>
  );
}

/**
 * The document side of a revision (#987) — exactly one of three states, so the
 * absence of a document is never silent:
 *
 * 1. **Stored artifact** → download the bytes the client was given. Still
 *    offered on a superseded/recalled/declined revision: they may be holding
 *    that copy, and the record is worse without it.
 * 2. **Sent, but no artifact** → the render failed after the send committed.
 *    Retry (only ever callable while `pdfFileId` is null — the server refuses to
 *    overwrite, so this can't rewrite history).
 * 3. **Never sent, or recalled** → a watermarked DRAFT PREVIEW, which is deliberately not
 *    stored anywhere and says "NOT SENT" on every page. A recalled revision is a draft
 *    again: its document comes back with the re-send (`QUOTE_RECALLED` refuses an attach).
 */
function QuoteDocumentAction({ quote, projectId }: { quote: QuoteRevisionDoc; projectId: string }) {
  const retry = useServerMutation({
    mutationFn: () => generateQuoteArtifact(quote.id),
    onSuccess: () => toast.success(`Generated the document for v${quote.version}`),
    onError: (e) => toast.error(e.message),
  });

  if (quote.pdfFileId) {
    return (
      <Button variant="line" size="sm" asChild>
        <a href={`/api/finance/quote/${quote.id}/pdf`} target="_blank" rel="noopener noreferrer">
          <Download className="h-3.5 w-3.5" /> Document
        </a>
      </Button>
    );
  }

  // A recalled revision is a draft again: its document was unlinked on purpose and comes back with the re-send, so it
  // previews like any draft (generating here would freeze a stale document the re-send could not replace).
  if (quote.sentAt != null && quote.recalledAt == null) {
    return (
      <CanDo resource="invoice" action="publish">
        <Button
          type="button"
          variant="line"
          size="sm"
          loading={retry.isPending}
          onClick={() => retry.mutate(undefined)}
        >
          <AlertTriangle className="h-3.5 w-3.5 text-warn" /> Document missing — generate
        </Button>
      </CanDo>
    );
  }

  return (
    <Button variant="line" size="sm" asChild>
      <a href={`/api/documents/${projectId}?type=quote&preview=1`} target="_blank" rel="noopener noreferrer">
        <Eye className="h-3.5 w-3.5" /> Preview draft
      </a>
    </Button>
  );
}

/** #1233 — resolve a quote's own `versionId` to its project version's human
 *  number, for the row tag below. A quote with no `versionId` (every pre-
 *  #1233 row) is treated as targeting the live version, same fallback
 *  `convex/lib/quoteState.ts` uses server-side — so it's deliberately given
 *  no tag rather than a wrong one. */
function projectVersionNumberFor(quote: QuoteRevisionDoc, allProjectVersions: QuoteRailProjectVersion[]): number | null {
  if (!quote.versionId) return null;
  return allProjectVersions.find((v) => v.id === quote.versionId)?.number ?? null;
}

/** #1233 — split out of `RevisionMeta` purely to keep that function's own
 *  complexity within budget (R-3.6): the "only shown once there's more than
 *  one project version" decision lives here instead of an inline `&&` chain
 *  in the caller. Deliberately worded "project version" (not another bare
 *  "v{N}") — `RevisionMeta`'s own "v{N}" a few pixels to the left is the
 *  QUOTE's revision number, a different counter (FEATUREDOCS/78). */
function ProjectVersionTag({ show, number }: { show: boolean; number: number | null }) {
  if (!show || number == null) return null;
  return <span className="t-micro text-faint">for project version {number}</span>;
}

function RevisionMeta({
  quote,
  isLive,
  now,
  allProjectVersions,
  recipientName,
}: {
  recipientName?: string;
  quote: QuoteRevisionDoc;
  isLive: boolean;
  now: number;
  allProjectVersions: QuoteRailProjectVersion[];
}) {
  // A DRAFT carries no frozen money — its figures are the project's live totals
  // until it is sent, so the row deliberately shows no amount.
  // A recalled revision keeps its old snapshot, but it is a DRAFT again: no frozen figure either.
  const total = quote.effectiveStatus === "DRAFT" ? undefined : (quote.snapshot as { total?: number } | null)?.total;
  const isSuperseded = quote.effectiveStatus === "SUPERSEDED";
  const projectVersionNumber = projectVersionNumberFor(quote, allProjectVersions);
  return (
    // Phone: the line break after the total is a flex line of its own, so it adds a second row gap;
    // `gap-y-1` keeps the space under the first line at 8px, the invoice row's.
    <div className="flex min-w-0 flex-wrap items-center gap-2 max-md:gap-y-1">
      {/* A dot and a human word (D91), never the raw enum. A SUPERSEDED revision is
          an outline dot: a dead revision doesn't earn a filled shape. */}
      {/* Phone: the word, the version, Live and the total share the first line (`order-first`); the facts wrap under. */}
      <StatusWord
        status={{ label: quoteStatusLabel(quote.effectiveStatus), intent: quoteStatusIntent(quote.effectiveStatus), outline: isSuperseded }}
        className="max-md:order-first"
      />
      <span className="font-medium text-ink max-md:order-first">v{quote.version}</span>
      {/* "Live" (decision 13, design doc) — never "Latest": a promoted older
          version can sit above a newer one, so a recency word would fight
          what's on screen. */}
      {/* A dot-word, as the Versions tab draws `Live`: never a filled chip (D91). */}
      {isLive && <StatusWord status={{ label: "Live", intent: "success" }} className="text-caption max-md:order-first" />}
      <ProjectVersionTag show={allProjectVersions.length > 1} number={projectVersionNumber} />
      {quote.label && <span className="truncate text-faint">&ldquo;{quote.label}&rdquo;</span>}
      {(() => {
        const facts = quoteFactsLine(quote, recipientName, (ms) => formatDate(new Date(ms)));
        return facts ? <span className="text-faint">{facts}</span> : null;
      })()}
      {quote.effectiveStatus === "SENT" && quote.validUntil != null && <ValidityLabel validUntil={quote.validUntil} now={now} />}
      {/* The frozen total sits at the right edge, in mono. */}
      {total != null && <span className="ml-auto tabular-nums text-faint max-md:order-first">{formatCurrency(total)}</span>}
      {/* Phone: end the first line after the total, so nothing squeezes in beside it. */}
      <span aria-hidden="true" className="hidden h-0 basis-full max-md:order-first max-md:block" />
    </div>
  );
}

/** Expiry urgency — colour AND words, never colour alone (a11y): "Valid until
 *  25 Aug (28 days)" → within QUOTE_EXPIRING_SOON_DAYS "(3 days left)" in warn
 *  → past "Expired 2 days ago" in the error tone. */
function ValidityLabel({ validUntil, now }: { validUntil: number; now: number }) {
  const daysLeft = daysUntilValidUntil(validUntil, now);
  if (daysLeft == null) return null;
  const validUntilStr = formatDate(new Date(validUntil));
  if (daysLeft < 0) {
    return <span className="font-medium text-t-out">Expired {formatDate(new Date(validUntil))} ({Math.abs(daysLeft)} day{Math.abs(daysLeft) === 1 ? "" : "s"} ago)</span>;
  }
  if (daysLeft <= QUOTE_EXPIRING_SOON_DAYS) {
    // The last day says so (the Finance hub's `expires today`), never `(0 days left)`.
    return <span className="font-medium text-warn">Valid until {validUntilStr} ({daysLeft === 0 ? "expires today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`})</span>;
  }
  return <span className="text-faint">Valid until {validUntilStr}</span>;
}


/** Rename a version's internal label from the row (#1080/#1097) — a plain text
 *  field, never a monetary/structural change. Reachable on any revision. */
function EditLabelDialog({ target, onClose }: { target: QuoteRevisionDoc | null; onClose: () => void }) {
  if (!target) return null;
  return <EditLabelDialogContent key={target.id} target={target} onClose={onClose} />;
}

/** Keyed by `target.id` on the parent so each open remounts with a fresh,
 *  correctly-seeded field (React's remount-on-key-change instead of an
 *  effect to sync controlled state from a changing prop). */
function EditLabelDialogContent({ target, onClose }: { target: QuoteRevisionDoc; onClose: () => void }) {
  const quoteWrites = useQuoteWrites();
  const [label, setLabel] = useState(target.label ?? "");
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    try {
      await quoteWrites.setLabel(target.id, { label });
      toast.success(label ? `Labelled v${target.version} "${label}"` : `Cleared v${target.version}'s label`);
      onClose();
    } catch (e) {
      toast.error(convexErrorMessage(e, "Failed to rename"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Rename v{target.version}</DialogTitle>
          <DialogDescription>
            An internal name for this version — never printed on the document unless you check that box
            when sending.
          </DialogDescription>
        </DialogHeader>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Budget option" maxLength={60} />
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" loading={pending} onClick={() => void confirm()}>
            Save name
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Recall and decline both take a bounded reason, so both route through ONE
 *  Dialog rather than two near-identical ones. (Radix `Dialog` — there is no
 *  `AlertDialog` in this codebase.) #1230 deleted the top-level lock strip's
 *  own one-click "Recall to edit" exit (the quote-derived lock it existed for
 *  is gone) — this row-scoped reason form is now the only recall path. */
function ReasonDialog({ target, onClose }: { target: ReasonTarget | null; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const quoteWrites = useQuoteWrites();
  const isRecall = target?.verb === "recall";

  async function confirm() {
    if (!target) return;
    try {
      if (target.verb === "recall") {
        const result = await quoteWrites.recall(target.id, { reason });
        toast.success(
          result.restoredQuoteId
            ? `Recalled v${target.version} — the previous revision is the client's current quote again`
            : `Recalled v${target.version} — it's a draft again`,
        );
      } else {
        await quoteWrites.markDeclined(target.id, { reason });
        toast.success(`Marked v${target.version} declined`);
      }
      setReason("");
      onClose();
    } catch (e) {
      toast.error(convexErrorMessage(e, "Failed"));
    }
  }

  return (
    <Dialog
      open={!!target}
      onOpenChange={(open) => {
        if (!open) {
          setReason("");
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isRecall ? "Recall" : "Decline"} quote v{target?.version}
          </DialogTitle>
        </DialogHeader>
        <p className="t-micro text-faint">
          {isRecall
            ? "Un-sends this revision so you can edit it. The document you already sent is kept for the record — the client may still be holding it."
            : "Records that the client declined this revision. The job's status is left alone."}
        </p>
        <Textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={isRecall ? "Why is this being recalled?" : "Why did the client decline?"}
          rows={3}
        />
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            disabled={reason.trim().length < (isRecall ? 10 : 3)}
            onClick={() => void confirm()}
          >
            {isRecall ? "Recall quote" : "Mark declined"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

