"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useQuoteWrites } from "@/hooks/use-quote-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { api } from "../../../../convex/_generated/api";
import { formatCurrency, formatDateDayMonth } from "@/lib/formatters";
import { financeLedger, type FinanceLedger, type LedgerAction, type LedgerStep } from "@/lib/finance-ledger";
import { clientDepositPercent, deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CanDo } from "@/components/auth/permission-gate";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { useIsMobile } from "@/hooks/use-mobile";
import { StalePricingBanner } from "@/components/projects/stale-pricing-banner";
import { SendQuoteDialog } from "@/components/projects/finance/send-quote-dialog";
import { AcceptQuoteDialog } from "@/components/projects/finance/accept-quote-dialog";
import { RecordPaymentDialog } from "@/components/projects/finance/record-payment-dialog";
import { CreatePartialInvoiceDialog } from "@/components/projects/finance/create-partial-invoice-dialog";
import { InvoiceMenu } from "@/components/projects/finance/invoice-menu";
import { useCreateRemainingInvoice } from "@/components/projects/finance/use-create-remaining-invoice";

/**
 * The top of the job Finance tab (the "Ledger" layout, 2026-12-10): ONE money line
 * (the headline figure and `Quoted → Accepted → Invoiced → Paid`), ONE next step with
 * at most one primary verb, and the stale-pricing notice under it, worded against the
 * quote the client holds. Every word comes from `financeLedger` over the same
 * subscriptions the document list holds (Convex dedupes identical queries), so the
 * line can never disagree with a row. Each verb opens the SAME existing dialog or
 * write the rows use (`Send quote vN`, `Mark accepted`, `Create quote vN`,
 * `Invoice ▾`, `Record payment`): no second write path. Verbs are absent while a
 * historical version is on screen.
 */
type MoneyLineProps = {
  projectId: string;
  orgId: string | undefined;
  clientId?: string | null;
  projectNumber?: string;
  projectStatus?: string | null;
  subtotal?: number | null;
  total: number | null;
  taxAmount: number | null;
};

type QuotesRead = NonNullable<ReturnType<typeof useAuthedQuery<typeof api.quotes.listForProject>>>;
type RevisionRead = NonNullable<ReturnType<typeof useAuthedQuery<typeof api.quotes.revisionStateForProject>>>;

/** The live quote as the ledger reads it: sent/accepted facts from its row, or a bare draft. */
function liveQuoteInput(revision: RevisionRead, liveDoc: QuotesRead[number] | undefined) {
  if (revision.liveQuote) {
    const frozenTotal = (liveDoc?.snapshot as { total?: number } | null | undefined)?.total ?? null;
    return {
      version: revision.liveQuote.version,
      status: revision.liveQuote.status,
      validUntil: revision.liveQuote.validUntil,
      frozenTotal,
      sentAt: liveDoc?.sentAt ?? null,
      acceptedAt: liveDoc?.acceptedAt ?? null,
    };
  }
  return revision.draftQuoteId ? { version: revision.liveRevision, status: "DRAFT", validUntil: null } : null;
}

type Reads = {
  invoices: InvoiceLike[];
  revision: RevisionRead;
  quotes: QuotesRead;
  client: Parameters<typeof clientDepositPercent>[0];
  now: number;
};

/**
 * The reads the money line shares with the document list (Convex dedupes identical
 * queries). `null` while any is loading. The client's deposit default is read the way
 * the invoice list and the Overview card read it: never a second copy of the setting.
 */
function useLedgerReads({ projectId, orgId, clientId }: MoneyLineProps): Reads | null {
  const now = useStableNow();
  const invoices = useAuthedQuery(api.invoices.listForProject, orgId ? { orgId, projectId } : "skip");
  const revision = useAuthedQuery(api.quotes.revisionStateForProject, orgId ? { orgId, projectId, now } : "skip");
  const quotes = useAuthedQuery(api.quotes.listForProject, orgId ? { orgId, projectId, now } : "skip");
  const client = useAuthedQuery(api.clients.getById, clientId ? { id: clientId } : "skip");
  const clientLoading = !!clientId && client === undefined;
  if (invoices === undefined || revision === undefined || quotes === undefined || clientLoading) return null;
  return { invoices: invoices as InvoiceLike[], revision, quotes, client, now };
}

interface ActionHost {
  projectId: string;
  orgId: string | undefined;
  clientId?: string | null;
  projectNumber?: string;
  projectStatus?: string | null;
  subtotal: number | null;
  total: number | null;
  taxAmount: number | null;
  liveQuote: { id: string; version: number; status: string } | null;
  liveRevision: number;
  quoteLabel?: string;
  invoicing: ReturnType<typeof deriveInvoicingState>;
  depositPercent: number;
}

/** The ledger's words, and what each verb needs to host its dialog. */
function ledgerData(p: MoneyLineProps, r: Reads) {
  const depositPercent = clientDepositPercent(r.client);
  const invoicing = deriveInvoicingState(r.invoices, depositPercent, p.total, r.now);
  const liveDoc = r.revision.liveQuote ? r.quotes.find((q) => q.id === r.revision.liveQuote?.id) : undefined;
  const live = liveQuoteInput(r.revision, liveDoc);
  const ledger = financeLedger({
    liveQuote: live,
    nextQuoteVersion: r.revision.revision + 1,
    invoicing,
    total: p.total,
    draftInvoiceCount: r.invoices.filter((i) => i.status === "DRAFT").length,
    now: r.now,
    money: formatCurrency,
    date: (ms) => formatDateDayMonth(ms),
  });
  const host: ActionHost = {
    projectId: p.projectId,
    orgId: p.orgId,
    clientId: p.clientId,
    projectNumber: p.projectNumber,
    projectStatus: p.projectStatus,
    subtotal: p.subtotal ?? null,
    total: p.total,
    taxAmount: p.taxAmount,
    liveQuote: r.revision.liveQuote ?? null,
    liveRevision: r.revision.liveRevision,
    quoteLabel: liveDoc?.label ?? r.quotes.find((q) => q.id === r.revision.draftQuoteId)?.label,
    invoicing,
    depositPercent,
  };
  // The quote the client holds, when there is one: the stale-pricing notice says repricing means a new version.
  const quoteOut = live && live.status !== "DRAFT" ? live.version : null;
  return { ledger, host, quoteOut };
}

export function MoneyLine({ readOnly = false, ...props }: MoneyLineProps & {
  /** A historical version is on screen: no verb is offered. */
  readOnly?: boolean;
}) {
  const reads = useLedgerReads(props);
  if (!reads) return <div className="h-40" aria-hidden="true" />;
  const { ledger, host, quoteOut } = ledgerData(props, reads);
  return (
    <div className="space-y-3">
      <Card className="space-y-5 p-5 max-md:p-4" aria-label="Money so far" role="region">
        <LedgerHeadline headline={ledger.headline} />
        <LedgerSteps steps={ledger.steps} />
      </Card>
      <NextStep next={ledger.next} host={host} readOnly={readOnly} />
      {/* Reprice is a live-data write: not meaningful while a read-only historical version is on screen. */}
      {!readOnly && <StalePricingBanner projectId={props.projectId} orgId={props.orgId} quoteOut={quoteOut} />}
    </div>
  );
}

function LedgerHeadline({ headline }: { headline: FinanceLedger["headline"] }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <div className="text-caption text-muted">{headline.label}</div>
        <div className={cn("font-display text-[32px] font-extrabold leading-tight tabular-nums max-md:text-[28px]", headline.problem ? "text-red-text" : "text-ink")}>
          {headline.figure}
        </div>
      </div>
      {headline.context ? <div className="text-caption text-ink-2">{headline.context}</div> : null}
    </div>
  );
}

/** Four steps; the current one is ringed, a problem reads red. A bar fills by the share raised / paid. */
function LedgerSteps({ steps }: { steps: LedgerStep[] }) {
  return (
    <ol className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 md:gap-2" aria-label="Quoted, accepted, invoiced, paid">
      {steps.map((s) => (
        <li key={s.key} className="flex min-w-0 flex-col gap-2" aria-current={s.state === "current" ? "step" : undefined}>
          <span
            aria-hidden="true"
            className={cn(
              "block h-1.5 w-full overflow-hidden rounded-full bg-line",
              s.state === "current" && "ring-2 ring-offset-2 ring-offset-card",
              s.state === "current" && (s.problem ? "ring-t-out" : "ring-warn"),
            )}
          >
            <span className={cn("block h-full rounded-full", s.problem ? "bg-t-out" : "bg-ok")} style={{ width: `${s.fill}%` }} />
          </span>
          <span className="flex items-baseline justify-between gap-2 text-caption">
            <span className={cn(s.state === "current" ? "font-semibold text-ink" : s.state === "done" ? "text-ink-2" : "text-muted")}>{s.label}</span>
            <span className={cn("truncate tabular-nums", s.problem ? "text-red-text" : s.state === "todo" ? "text-muted" : "text-ink")}>{s.value}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The next step's verbs: inline on desktop; on a phone pinned above the bottom nav, as every tab's primary is. */
function NextVerbs({ next, host }: { next: FinanceLedger["next"]; host: ActionHost }) {
  const isMobile = useIsMobile();
  const verbs = (
    <div className={cn("flex flex-wrap gap-2", isMobile && "flex-nowrap [&>*]:flex-1")}>
      {next.secondary ? <LedgerActionButton action={next.secondary} host={host} variant="line" wide={isMobile} /> : null}
      {next.action ? <LedgerActionButton action={next.action} host={host} variant="primary" wide={isMobile} /> : null}
    </div>
  );
  return isMobile ? <PinnedAboveBottomNav>{verbs}</PinnedAboveBottomNav> : verbs;
}

function NextStep({ next, host, readOnly }: { next: FinanceLedger["next"]; host: ActionHost; readOnly: boolean }) {
  return (
    <section
      aria-label="Next step"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[var(--radius)] border border-line bg-paper-2 px-5 py-4 max-md:px-4"
    >
      <div className="min-w-0 flex-[1_1_320px] space-y-0.5">
        <div className="text-caption text-muted">Next</div>
        <p className={cn("text-[15px] font-semibold", next.problem ? "text-red-text" : "text-ink")}>{next.sentence}</p>
      </div>
      {!readOnly && (next.action || next.secondary) ? <NextVerbs next={next} host={host} /> : null}
    </section>
  );
}

type OpenDialog = "send" | "accept" | "payment" | "partial" | null;

/** The `Invoice ▾` verb: the same menu the invoice list had, and its partial-invoice dialog. */
function InvoiceAction({ host, variant, wide }: { host: ActionHost; variant: "primary" | "line"; wide: boolean }) {
  const [open, setOpen] = useState<OpenDialog>(null);
  const createRemaining = useCreateRemainingInvoice(host.projectId, host.clientId);
  return (
    <>
      <InvoiceMenu
        state={host.invoicing}
        depositPercent={host.depositPercent}
        variant={variant}
        className={wide ? "w-full" : undefined}
        onPartial={() => setOpen("partial")}
        onRemaining={() => void createRemaining(host.invoicing.remainingStep)}
      />
      {open === "partial" && host.clientId ? (
        <CreatePartialInvoiceDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          projectId={host.projectId}
          clientId={host.clientId}
          defaultDepositPercent={host.depositPercent}
          projectTotal={host.total ?? 0}
          remainingAmount={host.invoicing.notYetInvoiced ?? 0}
        />
      ) : null}
    </>
  );
}

/** The dialog a quote / payment verb opened; closed until `open` names it. */
function ActionDialogs({ open, onClose, host }: { open: OpenDialog; onClose: () => void; host: ActionHost }) {
  const unpaid = host.invoicing.firstUnpaidIssued;
  const onOpenChange = (o: boolean) => !o && onClose();
  if (open === "send") {
    return (
      <SendQuoteDialog
        open
        onOpenChange={onOpenChange}
        projectId={host.projectId}
        projectNumber={host.projectNumber ?? ""}
        orgId={host.orgId}
        clientId={host.clientId}
        revision={host.liveRevision}
        currentLabel={host.quoteLabel}
        subtotal={host.subtotal}
        taxAmount={host.taxAmount}
        total={host.total}
        projectStatus={host.projectStatus}
        targetVersion={null}
      />
    );
  }
  if (open === "accept" && host.liveQuote) {
    return (
      <AcceptQuoteDialog
        open
        onOpenChange={onOpenChange}
        quoteId={host.liveQuote.id}
        version={host.liveQuote.version}
        isExpired={host.liveQuote.status === "EXPIRED"}
      />
    );
  }
  if (open === "payment" && unpaid) {
    return (
      <RecordPaymentDialog
        open
        onOpenChange={onOpenChange}
        invoiceId={unpaid.id}
        invoiceNumber={unpaid.invoiceNumber ?? unpaid.id}
        balanceRemaining={unpaid.total - (unpaid.amountPaid ?? 0)}
      />
    );
  }
  return null;
}

const DIALOG_FOR_ACTION: Partial<Record<LedgerAction, OpenDialog>> = {
  "send-quote": "send",
  "accept-quote": "accept",
  "record-payment": "payment",
};

/**
 * One next-step verb. Each hosts the SAME existing dialog / write the document rows
 * use (they keep their own copies of those dialogs; both are closed until opened),
 * so the money line adds an entry point, never a rule.
 */
function LedgerActionButton({
  action,
  host,
  variant,
  wide = false,
}: {
  action: { key: LedgerAction; label: string };
  host: ActionHost;
  variant: "primary" | "line";
  /** Full width (the phone's pinned bar). */
  wide?: boolean;
}) {
  const [open, setOpen] = useState<OpenDialog>(null);
  const quoteWrites = useQuoteWrites();
  const newVersion = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(host.projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });
  if (action.key === "invoice") return <InvoiceAction host={host} variant={variant} wide={wide} />;

  const gate = action.key === "record-payment" ? "record_payment" : "publish";
  const dialog = DIALOG_FOR_ACTION[action.key];
  const onClick = () => (dialog ? setOpen(dialog) : newVersion.mutate(undefined));
  return (
    <>
      <CanDo resource="invoice" action={gate}>
        <Button type="button" variant={variant} size="sm" className={wide ? "w-full" : undefined} loading={newVersion.isPending} onClick={onClick}>
          {action.label}
        </Button>
      </CanDo>
      <ActionDialogs open={open} onClose={() => setOpen(null)} host={host} />
    </>
  );
}
