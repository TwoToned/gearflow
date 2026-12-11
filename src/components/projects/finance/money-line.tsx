"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useQuoteWrites } from "@/hooks/use-quote-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { api } from "../../../../convex/_generated/api";
import { formatCurrency, formatDateDayMonth } from "@/lib/formatters";
import { financeLedger, type FinanceLedger, type LedgerAction } from "@/lib/finance-ledger";
import { clientDepositPercent, deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { PrimaryShown } from "@/components/ui/record-cards/primary-shown";
import { CardFigure, CardLabel, RecordCard } from "@/components/ui/record-cards/card";
import { StageStrip } from "@/components/ui/record-cards/stage-strip";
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

export function MoneyLine({ readOnly = false, onPrimaryShown, ...props }: MoneyLineProps & {
  /** A historical version is on screen: no verb is offered. */
  readOnly?: boolean;
  /** Told when the next step's red primary is on screen, so the job header's `Advance to …` goes quiet. */
  onPrimaryShown?: (shown: boolean) => void;
}) {
  const reads = useLedgerReads(props);
  if (!reads) return <div className="h-40" aria-hidden="true" />;
  const { ledger, host, quoteOut } = ledgerData(props, reads);
  return (
    <div className="space-y-3">
      <RecordCard tone="lead" className="space-y-4" aria-label="Money so far">
        <LedgerHeadline headline={ledger.headline} />
        <StageStrip steps={ledger.steps} label="Quoted, accepted, invoiced, paid" />
      </RecordCard>
      <NextStep next={ledger.next} host={host} readOnly={readOnly} onPrimaryShown={onPrimaryShown} />
      {/* Reprice is a live-data write: not meaningful while a read-only historical version is on screen. */}
      {!readOnly && <StalePricingBanner projectId={props.projectId} orgId={props.orgId} quoteOut={quoteOut} />}
    </div>
  );
}

function LedgerHeadline({ headline }: { headline: FinanceLedger["headline"] }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <CardLabel>{headline.label}</CardLabel>
        <CardFigure tone={headline.problem ? "text-red-text" : "text-ink"}>{headline.figure}</CardFigure>
      </div>
      {headline.context ? <div className="text-caption text-ink-2">{headline.context}</div> : null}
    </div>
  );
}

/** The next step's verbs: inline on desktop; on a phone pinned above the bottom nav, as every tab's primary is. */
function NextVerbs({ next, host, onPrimaryShown }: { next: FinanceLedger["next"]; host: ActionHost; onPrimaryShown?: (shown: boolean) => void }) {
  const isMobile = useIsMobile();
  const verbs = (
    <div className={cn("flex flex-wrap gap-2", isMobile && "flex-nowrap [&>*]:flex-1")}>
      {next.secondary ? <LedgerActionButton action={next.secondary} host={host} variant="line" wide={isMobile} /> : null}
      {next.action ? <LedgerActionButton action={next.action} host={host} variant="primary" wide={isMobile} onShown={onPrimaryShown} /> : null}
    </div>
  );
  return isMobile ? <PinnedAboveBottomNav>{verbs}</PinnedAboveBottomNav> : verbs;
}

function NextStep({
  next,
  host,
  readOnly,
  onPrimaryShown,
}: {
  next: FinanceLedger["next"];
  host: ActionHost;
  readOnly: boolean;
  onPrimaryShown?: (shown: boolean) => void;
}) {
  return (
    <RecordCard tone="inset" aria-label="Next step" className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="min-w-0 flex-[1_1_320px] space-y-0.5">
        <CardLabel>Next</CardLabel>
        <p className={cn("text-ui-text font-semibold", next.problem ? "text-red-text" : "text-ink")}>{next.sentence}</p>
      </div>
      {!readOnly && (next.action || next.secondary) ? <NextVerbs next={next} host={host} onPrimaryShown={onPrimaryShown} /> : null}
    </RecordCard>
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
  onShown,
}: {
  action: { key: LedgerAction; label: string };
  host: ActionHost;
  variant: "primary" | "line";
  /** Full width (the phone's pinned bar). */
  wide?: boolean;
  /** Only a primary passes it: reports that the screen's red verb is visible (`PrimaryShown`). */
  onShown?: (shown: boolean) => void;
}) {
  const [open, setOpen] = useState<OpenDialog>(null);
  const quoteWrites = useQuoteWrites();
  const newVersion = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(host.projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });
  if (action.key === "invoice") {
    return (
      <>
        <InvoiceAction host={host} variant={variant} wide={wide} />
        {onShown ? <PrimaryShown onShown={onShown} /> : null}
      </>
    );
  }

  const gate = action.key === "record-payment" ? "record_payment" : "publish";
  const dialog = DIALOG_FOR_ACTION[action.key];
  const onClick = () => (dialog ? setOpen(dialog) : newVersion.mutate(undefined));
  return (
    <>
      <CanDo resource="invoice" action={gate}>
        <Button type="button" variant={variant} size="sm" className={wide ? "w-full" : undefined} loading={newVersion.isPending} onClick={onClick}>
          {action.label}
        </Button>
        {onShown ? <PrimaryShown onShown={onShown} /> : null}
      </CanDo>
      <ActionDialogs open={open} onClose={() => setOpen(null)} host={host} />
    </>
  );
}
