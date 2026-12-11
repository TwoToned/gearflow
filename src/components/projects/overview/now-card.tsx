"use client";
// use-client: interactive — dialog state, clipboard and writes (R-8.1.1)

import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { CanDo } from "@/components/auth/permission-gate";
import { SendQuoteDialog } from "@/components/projects/finance/send-quote-dialog";
import { AcceptQuoteDialog } from "@/components/projects/finance/accept-quote-dialog";
import { CreatePartialInvoiceDialog } from "@/components/projects/finance/create-partial-invoice-dialog";
import { RecordPaymentDialog } from "@/components/projects/finance/record-payment-dialog";
import { useQuoteWrites } from "@/hooks/use-quote-writes";
import { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useOpenJobEdit } from "@/hooks/use-open-job-edit";
import { chaseSummary } from "@/lib/finance-chase";
import type { JobNow, NowVerb, NowVerbKey } from "@/lib/job-now";
import type { ReadinessFix } from "@/lib/project-readiness-checks";
import { cn } from "@/lib/utils";
import { QuoteDriftLine, type QuoteView } from "./quote-card";
import { createInvoiceDraft, payTargetFor, type InvoicingView, type PayTarget } from "./invoicing-card";

/**
 * The Overview's first card, `Now` (approved direction A): one sentence for where the job is, the facts it rests
 * on, and the one next step. What it says is `jobNow` (`src/lib/job-now.ts`, pure); this renders it and owns the
 * dialogs its verbs open, which are the SAME components the Finance tab's rail and ledger use. Each verb is
 * absent (never disabled) for a caller the server would refuse.
 */

export interface NowCardJob {
  projectId: string;
  orgId: string;
  projectNumber: string;
  clientId: string | null;
  status: string;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
}

/** The gate each verb's write already has; a verb with none here needs no permission to show. */
const GATE: Partial<Record<NowVerbKey, { resource: "invoice" | "project"; action: string }>> = {
  "send-quote": { resource: "invoice", action: "create" },
  "accept-quote": { resource: "invoice", action: "update" },
  "new-version": { resource: "invoice", action: "create" },
  "record-payment": { resource: "invoice", action: "update" },
  "raise-deposit": { resource: "invoice", action: "create" },
  "raise-invoice": { resource: "invoice", action: "create" },
  edit: { resource: "project", action: "update" },
};

type Dialog = "send" | "accept" | "deposit" | null;

function useNowVerbs(job: NowCardJob, quote: QuoteView | null, money: InvoicingView | "no-client" | null, now: number, on: { fix: (fix: ReadinessFix) => void; openFinance: () => void }) {
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [payTarget, setPayTarget] = React.useState<PayTarget | null>(null);
  const openEdit = useOpenJobEdit();
  const quoteWrites = useQuoteWrites();
  const invoiceWrites = useInvoiceWrites();
  // The Finance rail's own `New version` write, same toast.
  const newVersion = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(job.projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });
  const invoicing = money && money !== "no-client" ? money : null;

  const copyChase = () => {
    // Copy-only (D54): Flow never emails a client. The money is the quote's own frozen total.
    if (!quote?.live) return;
    void navigator.clipboard.writeText(chaseSummary(job.projectNumber, quote.live, { subtotal: null, taxAmount: null, total: quote.amount }, now));
    toast.success("Follow-up copied");
  };
  const recordPayment = () => {
    const unpaid = invoicing?.state.firstUnpaidIssued;
    if (unpaid) setPayTarget(payTargetFor(unpaid));
  };
  const raiseInvoice = () => {
    const kind = invoicing?.state.remainingStep.kind;
    if (job.clientId && (kind === "FULL" || kind === "BALANCE")) void createInvoiceDraft(invoiceWrites, job.projectId, job.clientId, kind);
  };
  const handlers: Record<NowVerbKey, (v: NowVerb) => void> = {
    "send-quote": () => setDialog("send"),
    "accept-quote": () => setDialog("accept"),
    "raise-deposit": () => setDialog("deposit"),
    "new-version": () => newVersion.mutate(undefined),
    "copy-chase": copyChase,
    "record-payment": recordPayment,
    "raise-invoice": raiseInvoice,
    "open-finance": () => on.openFinance(),
    edit: () => openEdit(),
    fix: (v) => v.fix && on.fix(v.fix),
  };
  const run = (v: NowVerb) => handlers[v.key](v);
  return { run, dialog, setDialog, payTarget, setPayTarget, invoicing };
}

function Gated({ verb, children }: { verb: NowVerb; children: React.ReactNode }) {
  const gate = GATE[verb.key];
  return gate ? <CanDo resource={gate.resource} action={gate.action}>{children}</CanDo> : <>{children}</>;
}

/**
 * Mounted only beside a primary the caller can actually see (inside its `CanDo`), so the page knows the screen's one
 * red verb is here and quiets the header's `Advance to …`. Unmounting (no primary, a refused gate, another tab) says so.
 */
function PrimaryShown({ onShown }: { onShown?: (shown: boolean) => void }) {
  React.useEffect(() => {
    onShown?.(true);
    return () => onShown?.(false);
  }, [onShown]);
  return null;
}

function NowVerbs({ now, run, onPrimaryShown }: { now: JobNow; run: (v: NowVerb) => void; onPrimaryShown?: (shown: boolean) => void }) {
  const { primary, secondary } = now;
  if (!primary && !secondary) return null;
  return (
    // Phone: the primary full width, the second verb a quiet link under it. Desktop: outline then red, right-aligned.
    <div className="flex flex-col gap-2 max-md:w-full md:flex-row md:flex-wrap md:items-center">
      {secondary ? (
        <Gated verb={secondary}>
          <Button
            variant="line"
            onClick={() => run(secondary)}
            className="max-md:order-last max-md:border-0 max-md:text-link max-md:hover:bg-transparent max-md:hover:text-link"
          >
            {secondary.label}
          </Button>
        </Gated>
      ) : null}
      {primary ? (
        <Gated verb={primary}>
          <Button onClick={() => run(primary)} className="max-md:w-full">
            {primary.label}
          </Button>
          <PrimaryShown onShown={onPrimaryShown} />
        </Gated>
      ) : null}
    </div>
  );
}

export function NowCard({
  job,
  now: jobNowState,
  quote,
  money,
  clock,
  onFix,
  onOpenFinance,
  onPrimaryShown,
}: {
  /** Told whether this card is showing a red primary verb (the header's Advance goes quiet while it is). */
  onPrimaryShown?: (shown: boolean) => void;
  job: NowCardJob;
  /** `jobNow(...)`, or null while an input its phase needs is loading. */
  now: JobNow | null;
  quote: QuoteView | null;
  money: InvoicingView | "no-client" | null;
  /** `useStableNow()`: the chase text's days-left read. */
  clock: number;
  onFix: (fix: ReadinessFix) => void;
  onOpenFinance: () => void;
}) {
  const verbs = useNowVerbs(job, quote, money, clock, { fix: onFix, openFinance: onOpenFinance });
  const live = quote?.live ?? null;
  return (
    <section
      aria-label="Where this job is"
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3.5 rounded-[var(--r)] border-2 border-line-2 bg-card p-[18px] shadow-[var(--sh-card)] md:px-7 md:py-[26px]"
    >
      <div className="flex min-w-0 flex-[1_1_460px] flex-col gap-1.5 md:gap-2">
        <p className="text-caption text-muted">Now</p>
        {jobNowState ? (
          <>
            {/* Size and tone on separate elements: `cn` would merge two `text-*` classes into one. */}
            <h2 className="t-display text-balance max-md:text-page-title">
              <span className={cn(jobNowState.held ? "text-t-out" : "text-ink")}>{jobNowState.headline}</span>
            </h2>
            {jobNowState.detail ? <p className="text-reading-body tabular-nums text-ink-2 max-md:text-ui-text">{jobNowState.detail}</p> : null}
            {jobNowState.aboutQuote && live?.snapshotId ? (
              <QuoteDriftLine projectId={job.projectId} orgId={job.orgId} snapshotId={live.snapshotId} version={live.version} onSeeWhatChanged={onOpenFinance} />
            ) : null}
          </>
        ) : (
          <p className="text-ui-text text-muted">Working out where this job is…</p>
        )}
      </div>
      {jobNowState ? <NowVerbs now={jobNowState} run={verbs.run} onPrimaryShown={onPrimaryShown} /> : null}
      <NowDialogs job={job} quote={quote} verbs={verbs} />
    </section>
  );
}

function NowDialogs({ job, quote, verbs }: { job: NowCardJob; quote: QuoteView | null; verbs: ReturnType<typeof useNowVerbs> }) {
  return (
    <>
      <QuoteDialogs job={job} quote={quote} verbs={verbs} />
      <MoneyDialogs job={job} verbs={verbs} />
    </>
  );
}

function QuoteDialogs({ job, quote, verbs }: { job: NowCardJob; quote: QuoteView | null; verbs: ReturnType<typeof useNowVerbs> }) {
  const { dialog, setDialog } = verbs;
  const close = (open: boolean) => !open && setDialog(null);
  const live = quote?.live ?? null;
  return (
    <>
      {dialog === "send" && quote ? (
        <SendQuoteDialog
          open
          onOpenChange={close}
          projectId={job.projectId}
          projectNumber={job.projectNumber}
          orgId={job.orgId}
          clientId={job.clientId}
          revision={quote.revision}
          subtotal={job.subtotal}
          taxAmount={job.taxAmount}
          total={job.total}
          projectStatus={job.status}
        />
      ) : null}
      {dialog === "accept" && live ? (
        <AcceptQuoteDialog open onOpenChange={close} quoteId={live.id} version={live.version} isExpired={quote?.status === "EXPIRED"} />
      ) : null}
    </>
  );
}

function MoneyDialogs({ job, verbs }: { job: NowCardJob; verbs: ReturnType<typeof useNowVerbs> }) {
  const { dialog, setDialog, payTarget, setPayTarget, invoicing } = verbs;
  const close = (open: boolean) => !open && setDialog(null);
  return (
    <>
      {dialog === "deposit" && invoicing && job.clientId ? (
        <CreatePartialInvoiceDialog
          open
          onOpenChange={close}
          projectId={job.projectId}
          clientId={job.clientId}
          defaultDepositPercent={invoicing.depositPercent}
          projectTotal={job.total ?? 0}
          remainingAmount={invoicing.state.notYetInvoiced ?? 0}
        />
      ) : null}
      {payTarget ? (
        <RecordPaymentDialog
          open
          onOpenChange={(open) => !open && setPayTarget(null)}
          invoiceId={payTarget.id}
          invoiceNumber={payTarget.number}
          balanceRemaining={payTarget.balanceRemaining}
          onRecorded={() => setPayTarget(null)}
        />
      ) : null}
    </>
  );
}
