"use client";
// use-client: Convex subscriptions (R-8.1.1)

import { toast } from "sonner";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { api } from "../../../../convex/_generated/api";
import type { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { formatCurrency, formatDate } from "@/lib/formatters";
import {
  clientDepositPercent,
  deriveInvoicingState,
  type InvoiceLike,
  type InvoicingState,
} from "@/lib/project-invoicing-state";
import { invoicingMoneyWords, type InvoicingWords } from "@/lib/project-invoicing-words";

/**
 * The Overview's invoicing reads (was the #1061 Invoicing card, then the UX Phase 7 invoicing line): ONE place
 * that turns `invoices.listForProject` + the client into what the Now card and the Money fact print. Everything
 * here is read-only over `deriveInvoicingState` (R-3.1): issuing, voiding, crediting and Xero stay on Finance.
 */

// Cents, as the invoice PDFs print them: $1,240.50 never rounds to $1,241.
const money = (n: number) => formatCurrency(n);

export interface InvoicingView {
  state: InvoicingState;
  depositPercent: number;
  clientName: string | undefined;
  /** `invoicingMoneyWords` over the state: `$5,000.00 outstanding · INV-0041 due 20 Nov`. */
  words: InvoicingWords;
}

/**
 * The job's invoicing, read once for the whole Overview. `null` while loading, `"no-client"` when the job has no
 * client (quotes and invoices are addressed to somebody). `profileDepositPercent` (default 25) only seeds the
 * partial-invoice dialog's default % and the words; it gates nothing.
 */
export function useInvoicingView(
  projectId: string,
  orgId: string | undefined,
  clientId: string | null | undefined,
  total: number | null,
  now: number,
  enabled: boolean,
): InvoicingView | "no-client" | null {
  const invoices = useAuthedQuery(api.invoices.listForProject, orgId && enabled && clientId ? { orgId, projectId } : "skip");
  const client = useAuthedQuery(api.clients.getById, clientId && enabled ? { id: clientId } : "skip");
  if (!clientId) return "no-client";
  if (invoices === undefined || client === undefined) return null;
  const depositPercent = clientDepositPercent(client);
  const state = deriveInvoicingState(invoices as InvoiceLike[], depositPercent, total, now);
  const clientName = client?.name as string | undefined;
  const words = invoicingMoneyWords({ state, clientName, depositPercent, total, money, date: (ms) => formatDate(new Date(ms)) });
  return { state, depositPercent, clientName, words };
}

/**
 * Raise the next invoice as a DRAFT. Issuing it stays a separate, deliberate step in the Finance tab: creating and
 * issuing are not the same decision, and issuing is what assigns the permanent invoice number.
 */
export async function createInvoiceDraft(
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

export interface PayTarget {
  id: string;
  number: string;
  balanceRemaining: number;
}

export function payTargetFor(inv: InvoiceLike): PayTarget {
  return { id: inv.id, number: inv.invoiceNumber ?? "", balanceRemaining: inv.total - (inv.amountPaid ?? 0) };
}
