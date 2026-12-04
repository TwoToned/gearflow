"use client";
// use-client: interactive — dialog state + Convex subscriptions (R-8.1.1)

import { useState } from "react";
import { toast } from "sonner";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { api } from "../../../../convex/_generated/api";
import { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { formatCurrency, formatDate } from "@/lib/formatters";
import {
  clientDepositPercent,
  deriveInvoicingState,
  type InvoiceLike,
  type InvoicingState,
} from "@/lib/project-invoicing-state";
import { invoicingMoneyWords } from "@/lib/project-invoicing-words";
import { CanDo } from "@/components/auth/permission-gate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CreatePartialInvoiceDialog } from "@/components/projects/finance/create-partial-invoice-dialog";
import { RecordPaymentDialog } from "@/components/projects/finance/record-payment-dialog";
import { InvoiceManagerDialog } from "@/components/projects/finance/invoice-manager-dialog";
import { OverviewLabel, OverviewLine, OverviewLinks, OverviewTextButton } from "./overview-parts";

interface InvoicingLineProps {
  projectId: string;
  orgId: string | undefined;
  projectNumber: string;
  projectStatus?: string | null;
  clientId?: string | null;
  total: number | null;
  onOpenFinance: () => void;
}

// Cents, as the card printed and as the invoice PDFs do: $1,240.50 never rounds to $1,241.
const money = (n: number) => formatCurrency(n);

interface InvoicingView {
  state: InvoicingState;
  depositPercent: number;
  clientName: string | undefined;
}

/**
 * The line's inputs, resolved from the two reads. `null` while either is still
 * loading. `profileDepositPercent` (default 25) only seeds the partial-invoice
 * dialog's default % — it does not gate which invoice actions are offered.
 */
function deriveInvoicingView(
  invoices: unknown[] | undefined,
  client: { profileDepositPercent?: unknown; name?: unknown } | null | undefined,
  total: number | null,
  now: number,
): InvoicingView | null {
  if (invoices === undefined || client === undefined) return null;
  const depositPercent = clientDepositPercent(client);
  return {
    state: deriveInvoicingState(invoices as InvoiceLike[], depositPercent, total, now),
    depositPercent,
    clientName: client?.name as string | undefined,
  };
}

/**
 * The line's words, the prototype's (`Deposit paid · $5,970 of $23,880`,
 * `$17,910 outstanding · INV-0042 due Thu 20 Nov`): `invoicingMoneyWords`, read-only
 * over the ONE derivation, so nothing here is stored (R-3.1).
 */
function invoicingWords(view: InvoicingView, total: number | null) {
  return invoicingMoneyWords({
    state: view.state,
    clientName: view.clientName,
    depositPercent: view.depositPercent,
    total,
    money,
    date: (ms) => formatDate(new Date(ms)),
  });
}

/** Raise the next invoice as a DRAFT. Issuing it stays a separate, deliberate
 *  step in the Finance tab — creating and issuing are not the same decision,
 *  and issuing is what assigns the permanent invoice number. */
async function createInvoiceDraft(
  invoiceWrites: ReturnType<typeof useInvoiceWrites>,
  projectId: string,
  clientId: string,
  kind: "FULL" | "BALANCE",
): Promise<void> {
  try {
    await invoiceWrites.create(projectId, clientId, { kind });
    toast.success(`${kind === "FULL" ? "Invoice" : "Balance invoice"} draft created`);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Failed to create invoice");
  }
}

interface PayTarget {
  id: string;
  number: string;
  balanceRemaining: number;
}

function payTargetFor(inv: InvoiceLike): PayTarget {
  return { id: inv.id, number: inv.invoiceNumber ?? "", balanceRemaining: inv.total - (inv.amountPaid ?? 0) };
}

/** `+ Invoice ▾` (partial / remaining balance), shown only while something is left to raise. */
function InvoiceMenu({
  state,
  depositPercent,
  onCreatePartial,
  onCreateInvoice,
  onOpenFinance,
}: {
  state: InvoicingState;
  depositPercent: number;
  onCreatePartial: () => void;
  onCreateInvoice: (kind: "FULL" | "BALANCE") => void;
  onOpenFinance: () => void;
}) {
  const { partialStep, remainingStep } = state;
  if (partialStep.kind === "NONE" && remainingStep.kind === "NONE") return null;
  return (
    <CanDo resource="invoice" action="create">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <OverviewTextButton>+ Invoice ▾</OverviewTextButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {partialStep.kind === "DEPOSIT" && (
            <DropdownMenuItem onClick={onCreatePartial}>
              Partial balance…<span className="ml-auto pl-3 text-caption text-muted">{depositPercent}% default</span>
            </DropdownMenuItem>
          )}
          {remainingStep.kind !== "NONE" && (
            <DropdownMenuItem onClick={() => onCreateInvoice(remainingStep.kind as "FULL" | "BALANCE")}>
              Remaining balance
              {state.notYetInvoiced != null ? <span className="ml-auto pl-3 text-caption text-muted">{money(state.notYetInvoiced)}</span> : null}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={onOpenFinance}>Issue &amp; send on Finance</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </CanDo>
  );
}

function InvoicingBody({ view, total, onCreatePartial, onCreateInvoice, onRecordPayment, onManage, onOpenFinance }: {
  view: InvoicingView;
  total: number | null;
  onCreatePartial: () => void;
  onCreateInvoice: (kind: "FULL" | "BALANCE") => void;
  onRecordPayment: (inv: InvoiceLike) => void;
  onManage: () => void;
  onOpenFinance: () => void;
}) {
  const words = invoicingWords(view, total);
  const next = words.next;
  const unpaid = view.state.firstUnpaidIssued;
  return (
    <>
      <OverviewLine>
        {words.line}
        {words.detail ? <span className="text-muted"> · {words.detail}</span> : null}
      </OverviewLine>
      {next ? <OverviewLine muted>{next}</OverviewLine> : null}
      <OverviewLinks>
        <InvoiceMenu state={view.state} depositPercent={view.depositPercent} onCreatePartial={onCreatePartial} onCreateInvoice={onCreateInvoice} onOpenFinance={onOpenFinance} />
        {unpaid ? (
          <CanDo resource="invoice" action="update">
            <OverviewTextButton onClick={() => onRecordPayment(unpaid)}>Record payment</OverviewTextButton>
          </CanDo>
        ) : null}
        <OverviewTextButton onClick={onManage}>All invoices</OverviewTextButton>
        <OverviewTextButton onClick={onOpenFinance}>Finance ›</OverviewTextButton>
      </OverviewLinks>
    </>
  );
}

/**
 * The Overview's invoicing line (spec §6b, UX Phase 7; was the #1061
 * Invoicing card). Quotes and invoices are addressed to somebody, so without a
 * client it says what to fix. The actions come from `deriveInvoicingState`,
 * the same rule the Finance tab's invoice menu reads (R-3.1). `All invoices`
 * opens the `InvoiceManagerDialog` (the SAME `<ProjectInvoiceLedger>` the
 * Finance tab embeds) for issuing, voiding, crediting and Xero pushes.
 */
export function InvoicingMoneyLine({ projectId, orgId, projectNumber, projectStatus, clientId, total, onOpenFinance }: InvoicingLineProps) {
  const [partialOpen, setPartialOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<PayTarget | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const invoices = useAuthedQuery(api.invoices.listForProject, orgId ? { orgId, projectId } : "skip");
  const client = useAuthedQuery(api.clients.getById, clientId ? { id: clientId } : "skip");
  const invoiceWrites = useInvoiceWrites();

  const now = useStableNow();
  const view = clientId ? deriveInvoicingView(invoices, client, total, now) : null;

  return (
    <div className="min-w-0">
      <OverviewLabel>Invoicing</OverviewLabel>
      {!clientId ? (
        <OverviewLine muted>Assign a client to this job to raise quotes and invoices.</OverviewLine>
      ) : !view ? (
        <OverviewLine muted>Loading invoicing…</OverviewLine>
      ) : (
        <>
          <InvoicingBody
            view={view}
            total={total}
            onCreatePartial={() => setPartialOpen(true)}
            onCreateInvoice={(kind) => void createInvoiceDraft(invoiceWrites, projectId, clientId, kind)}
            onRecordPayment={(inv) => setPayTarget(payTargetFor(inv))}
            onManage={() => setManageOpen(true)}
            onOpenFinance={onOpenFinance}
          />
          {partialOpen && (
            <CreatePartialInvoiceDialog
              open={partialOpen}
              onOpenChange={setPartialOpen}
              projectId={projectId}
              clientId={clientId}
              defaultDepositPercent={view.depositPercent}
              projectTotal={total ?? 0}
              remainingAmount={view.state.notYetInvoiced ?? 0}
            />
          )}
          {payTarget && (
            <RecordPaymentDialog
              open
              onOpenChange={(open) => !open && setPayTarget(null)}
              invoiceId={payTarget.id}
              invoiceNumber={payTarget.number}
              balanceRemaining={payTarget.balanceRemaining}
              onRecorded={() => setPayTarget(null)}
            />
          )}
          <InvoiceManagerDialog
            open={manageOpen}
            onOpenChange={setManageOpen}
            projectId={projectId}
            orgId={orgId}
            projectNumber={projectNumber}
            clientId={clientId}
            projectStatus={projectStatus}
            total={total}
          />
        </>
      )}
    </div>
  );
}
