"use client";

import { toast } from "sonner";

import { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import type { InvoicingState } from "@/lib/project-invoicing-state";

/**
 * Raise the server-sized remaining-balance invoice draft (`FULL` when nothing is
 * invoiced yet, `BALANCE` after). The ONE closure the ledger's `Invoice ▾` and
 * the position tile's both call, so the two entry points cannot diverge.
 */
export function useCreateRemainingInvoice(projectId: string, clientId: string | null | undefined) {
  const invoiceWrites = useInvoiceWrites();
  return async (remainingStep: InvoicingState["remainingStep"]) => {
    if (remainingStep.kind === "NONE" || remainingStep.kind === "DEPOSIT" || !clientId) return;
    const kind = remainingStep.kind;
    try {
      await invoiceWrites.create(projectId, clientId, { kind });
      toast.success(`${kind} invoice draft created`);
    } catch (e) {
      toast.error(convexErrorMessage(e, "Failed to create invoice"));
    }
  };
}
