"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useInvoiceWrites } from "@/hooks/use-invoice-writes";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { formatCurrency } from "@/lib/formatters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface CreatePartialInvoiceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  clientId: string;
  /** The client's `profileDepositPercent` (or 25) — the % field's default. */
  defaultDepositPercent: number;
  /** The project's current tax-inclusive total — the basis the % mode
   *  computes against (R-9.3: not sent to the server, just a UI hint). */
  projectTotal: number;
  /** What's left to invoice (project total minus every prior non-VOID
   *  partial/remaining invoice) — bounds both modes, since a project can now
   *  carry several partial invoices before the remainder is raised. */
  remainingAmount: number;
  onCreated?: () => void;
}

/**
 * Partial invoice creation — was "deposit invoice" (#1055) before the rigid
 * deposit-then-balance sequencing was dropped in favour of a menu of
 * invoicing actions. The two ways an operator can size a slice of the
 * project: a percentage of the project's tax-inclusive total (the original,
 * still-default behaviour), or a fixed dollar amount. Not capped at one — a
 * project can carry several of these before the remaining balance is raised.
 * The server (`invoicesWrites.ts createNative`) re-derives total/tax from
 * whichever mode is submitted and re-validates the bound against what's
 * actually left — this dialog's own bound is UX only.
 */
export function CreatePartialInvoiceDialog({
  open,
  onOpenChange,
  projectId,
  clientId,
  defaultDepositPercent,
  projectTotal,
  remainingAmount,
  onCreated,
}: CreatePartialInvoiceDialogProps) {
  const invoiceWrites = useInvoiceWrites();
  const [mode, setMode] = useState<"%" | "$">("%");
  const [percentValue, setPercentValue] = useState(String(defaultDepositPercent));
  const [amountValue, setAmountValue] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setMode("%");
    setPercentValue(String(defaultDepositPercent));
    setAmountValue("");
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) reset();
    onOpenChange(next);
  }

  const previewTotal =
    mode === "%"
      ? Math.round(projectTotal * ((Number(percentValue) || 0) / 100) * 100) / 100
      : Number(amountValue) || 0;

  async function handleCreate() {
    setCreating(true);
    setError(null);
    try {
      await invoiceWrites.create(projectId, clientId, {
        kind: "DEPOSIT",
        depositMode: mode,
        depositPercent: mode === "%" ? Number(percentValue) : undefined,
        depositAmount: mode === "$" ? Number(amountValue) : undefined,
      });
      toast.success("Partial invoice draft created");
      onCreated?.();
      handleOpenChange(false);
    } catch (e) {
      setError(convexErrorMessage(e, "Failed to create partial invoice"));
    } finally {
      setCreating(false);
    }
  }

  const invalid =
    (mode === "%" ? !(Number(percentValue) > 0) : !(Number(amountValue) > 0 && Number(amountValue) <= remainingAmount)) ||
    previewTotal > remainingAmount + 0.01;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Create partial invoice</DialogTitle>
          <DialogDescription>Draft only — nothing is numbered or sent until you issue it.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex gap-1 rounded-[var(--radius)] border border-line p-0.5">
            {(["%", "$"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "flex-1 rounded-[calc(var(--radius)-2px)] py-1.5 text-sm font-medium transition-colors",
                  mode === m ? "bg-ink text-paper" : "text-faint hover:text-ink",
                )}
              >
                {m === "%" ? "Percentage" : "Fixed amount"}
              </button>
            ))}
          </div>

          {mode === "%" ? (
            <div className="space-y-1.5">
              <Label htmlFor="partial-percent">% of job total</Label>
              <Input
                id="partial-percent"
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={percentValue}
                onChange={(e) => setPercentValue(e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="partial-amount">Invoice amount</Label>
              <Input
                id="partial-amount"
                type="number"
                min={0}
                max={remainingAmount}
                step="0.01"
                value={amountValue}
                onChange={(e) => setAmountValue(e.target.value)}
                placeholder="0.00"
              />
            </div>
          )}
          <p className="t-micro text-faint">{formatCurrency(remainingAmount)} remaining of {formatCurrency(projectTotal)} total.</p>

          <div className="flex justify-between rounded-[var(--radius)] border border-line px-3 py-2.5 text-sm font-medium">
            <span>This invoice</span>
            <span className="tabular-nums">{formatCurrency(previewTotal)}</span>
          </div>

          {previewTotal > remainingAmount + 0.01 && (
            <p role="alert" className="rounded-[var(--radius)] border-l-[3px] border-l-t-out bg-out-soft px-3 py-2 text-sm text-t-out">
              This exceeds the {formatCurrency(remainingAmount)} remaining balance.
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-[var(--radius)] border-l-[3px] border-l-t-out bg-out-soft px-3 py-2 text-sm text-t-out">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="line" onClick={() => handleOpenChange(false)} disabled={creating}>
            Cancel
          </Button>
          <Button type="button" loading={creating} disabled={invalid} onClick={() => void handleCreate()}>
            Create draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
