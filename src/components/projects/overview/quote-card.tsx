"use client";
// use-client: Convex subscriptions (R-8.1.1)

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../../convex/_generated/api";
import { formatCurrency, formatDateDayMonth, formatWeekdayDayMonth } from "@/lib/formatters";
import { daysUntilValidUntil } from "@/lib/quote-validity";
import { diffSnapshotEntries, type SnapshotEntryLike } from "@/lib/project-snapshot-diff";
import { summarizeDrift, describeDrift } from "@/lib/quote-drift";
import { CardTextButton } from "@/components/ui/record-cards/card";

/**
 * The Overview's quote reads (was the #1061 Quote card, then the UX Phase 7 quote line): ONE place that turns
 * `quotes.revisionStateForProject` + `quotes.listForProject` into what the Now card and the Money fact print.
 * Every quote verb beyond the Now card's one next step stays in the Finance tab's `ProjectQuoteRail`, the single
 * owner of the revision workflow; the dialogs the Now card opens are the SAME components that rail uses.
 */

/** The live (SENT/ACCEPTED/…) revision, as `revisionStateForProject` returns it. */
type LiveQuote = {
  id: string;
  version: number;
  status: string;
  sentAt: number | null;
  validUntil: number | null;
  snapshotId: string | null;
} | null;

export interface QuoteView {
  live: LiveQuote;
  /** `effectiveStatus` (EXPIRED is derived, never stored), or `DRAFT` with no live quote. */
  status: string;
  amount: number | null;
  revision: number;
  /** When the client accepted, and the reference they gave (the PO), from the live row. */
  acceptedAt: number | null;
  acceptanceRef: string | null;
  /** A DRAFT revision is already open, so `New version` would be a second one. */
  hasOpenDraft: boolean;
}

/**
 * What the Overview displays, derived from the two reads. `null` while either is still loading.
 *
 * The amount rule is the load-bearing one: a live quote shows its FROZEN snapshot total, never current project
 * pricing (that freeze is the whole point of sending, FEATUREDOCS/66). Only a never-sent draft shows the
 * project's live total, because that IS what sending would freeze.
 */
type QuoteRow = { id: string; snapshot?: unknown; acceptedAt?: number; acceptanceRef?: string };

function resolveAmount(live: LiveQuote, liveRow: QuoteRow | undefined, projectTotal: number | null): number | null {
  if (!live) return projectTotal;
  const frozenTotal = (liveRow?.snapshot as { total?: number } | null | undefined)?.total;
  return frozenTotal ?? null;
}

function deriveQuoteView(
  revisionState: { revision: number; liveQuote: LiveQuote; draftQuoteId?: string | null } | undefined,
  quotes: QuoteRow[] | undefined,
  projectTotal: number | null,
): QuoteView | null {
  if (revisionState === undefined || quotes === undefined) return null;
  const live = revisionState.liveQuote;
  const liveRow = live ? quotes.find((q) => q.id === live.id) : undefined;
  return {
    live,
    status: live?.status ?? "DRAFT",
    amount: resolveAmount(live, liveRow, projectTotal),
    revision: revisionState.revision,
    acceptedAt: liveRow?.acceptedAt ?? null,
    acceptanceRef: liveRow?.acceptanceRef ?? null,
    hasOpenDraft: revisionState.draftQuoteId != null,
  };
}

/** The job's quote, read once for the whole Overview (the Now card and the Money fact share it). `null` while loading. */
export function useQuoteView(projectId: string, orgId: string | undefined, projectTotal: number | null, now: number, enabled: boolean): QuoteView | null {
  const args = orgId && enabled ? { orgId, projectId, now } : "skip";
  const revisionState = useAuthedQuery(api.quotes.revisionStateForProject, args);
  const quotes = useAuthedQuery(api.quotes.listForProject, args);
  return deriveQuoteView(revisionState, quotes as QuoteRow[] | undefined, projectTotal);
}

/** `EXPIRED` is derived, never stored — always word it from `effectiveStatus`. */
const STATUS_WORD: Record<string, string> = {
  SENT: "sent",
  ACCEPTED: "accepted",
  DECLINED: "declined",
  EXPIRED: "expired",
  RECALLED: "recalled",
  SUPERSEDED: "superseded",
};

type QuoteWordsInput = Pick<QuoteView, "live" | "status" | "revision" | "acceptedAt" | "acceptanceRef">;

/**
 * Where the quote stands, after its version: `sent 4 Nov · valid until 4 Dec` (`· expires today` on its last day),
 * `accepted Thu 6 Nov · PO 77812`, `not sent yet`. Day and month only, as the Finance tile prints them.
 */
function quoteStateTail(view: QuoteWordsInput, now: number): string {
  const { live, status } = view;
  if (!live) return "not sent yet";
  const word = STATUS_WORD[status] ?? status.toLowerCase();
  if (status === "ACCEPTED") {
    const on = view.acceptedAt ? ` ${formatWeekdayDayMonth(new Date(view.acceptedAt))}` : "";
    const ref = view.acceptanceRef ? ` · PO ${view.acceptanceRef}` : "";
    return `${word}${on}${ref}`;
  }
  if (status !== "SENT") return word;
  const sent = live.sentAt ? ` ${formatDateDayMonth(live.sentAt)}` : "";
  const valid = live.validUntil ? ` · valid until ${formatDateDayMonth(live.validUntil)}` : "";
  const today = daysUntilValidUntil(live.validUntil, now) === 0 ? " · expires today" : "";
  return `sent${sent}${valid}${today}`;
}

/** `v3 sent 4 Nov · valid until 4 Dec`, `v3 accepted Thu 6 Nov · PO 77812`, `v2 · not sent yet`. */
export function quoteStateWords(view: QuoteWordsInput, now: number): string {
  if (!view.live) return `v${view.revision} · not sent yet`;
  return `v${view.live.version} ${quoteStateTail(view, now)}`;
}

/**
 * The Now card's quote line (the approved mockup): `v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan`.
 * Cents, as the stored PDF prints them; a null amount is absent, never `$0`.
 */
export function quoteDetailWords(view: QuoteView, now: number): string {
  const version = `v${view.live ? view.live.version : view.revision}`;
  const amount = view.amount != null ? `${formatCurrency(view.amount)} incl. GST` : null;
  return [version, amount, quoteStateTail(view, now)].filter(Boolean).join(" · ");
}

/**
 * "This job no longer matches v<N>" as one quiet line. Same pipeline as `project-quote-rail.tsx`'s inline copy
 * (R-3.1: one diff/summarize/describe pipeline, two thin renderers).
 */
export function QuoteDriftLine({
  projectId,
  orgId,
  snapshotId,
  version,
  onSeeWhatChanged,
}: {
  projectId: string;
  orgId: string;
  snapshotId: string;
  version: number;
  onSeeWhatChanged: () => void;
}) {
  const snapshotEntries = useAuthedQuery(api.projectLocksRead.snapshotEntries, { snapshotId, orgId });
  const currentEntries = useAuthedQuery(api.projectLocksRead.currentEntries, { projectId, orgId });

  if (snapshotEntries === undefined || currentEntries === undefined) return null;
  const rows = diffSnapshotEntries(snapshotEntries as SnapshotEntryLike[], currentEntries as SnapshotEntryLike[]);
  const summary = summarizeDrift(rows);
  if (!summary.hasDrift) return null;

  return (
    <p className="text-ui-text text-muted">
      <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full bg-warn align-middle" />
      {describeDrift(summary)} since v{version} ·{" "}
      <CardTextButton onClick={onSeeWhatChanged}>see what changed ›</CardTextButton>
    </p>
  );
}
