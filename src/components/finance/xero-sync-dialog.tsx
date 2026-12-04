"use client";

import Link from "next/link";
import { toast } from "sonner";

import { CanDo } from "@/components/auth/permission-gate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { syncXeroPaymentsNow } from "@/server/xero-payment-sync";

export interface XeroSyncCounts {
  synced: number;
  toPush: number;
  failed: number;
}

/**
 * The Finance hub's `Xero sync…` (spec §9j): the connected organisation, how many issued invoices are synced, still to push
 * and failed (derived on the server from the hub's own rows, `financeHub.hubCounts.xero`, a floor when `approx`),
 * `Check payments now` (the SAME server action as Settings › Xero, gated like a push) and a link to Settings. There is
 * no "push all" here: pushing stays a per-row / selected-rows verb (`Sync to Xero n`), the existing bulk with its pacing
 * and cancel. Flow never emails a client; nothing here sends one anything.
 */
export function XeroSyncDialog({ open, onOpenChange, tenantName, counts, approx }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantName: string | null | undefined;
  counts: XeroSyncCounts | undefined;
  approx: boolean;
}) {
  const check = useServerMutation({
    mutationFn: () => syncXeroPaymentsNow(),
    onSuccess: (r) => toast.success(r.settled ? `Checked ${r.checked} invoices, ${r.settled} now paid` : `Checked ${r.checked} invoices`),
    onError: (e) => toast.error(e.message),
  });
  const floor = approx ? "at least " : "";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tenantName ?? "Xero"}</DialogTitle>
          <DialogDescription>
            {counts
              ? `${floor}${counts.synced} invoices synced · ${counts.toPush} to push · ${counts.failed} failed. Payments are read back hourly. Flow owns the invoice numbers and PDFs; Xero owns the ledger.`
              : "Counting…"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="items-center sm:justify-between">
          <Link href="/settings/xero" className="text-ui-text text-ink-2 underline-offset-2 hover:underline">Open Xero settings</Link>
          <div className="flex gap-2">
            <CanDo resource="invoice" action="xero_push">
              <Button type="button" variant="line" loading={check.isPending} onClick={() => check.mutate(undefined)}>Check payments now</Button>
            </CanDo>
            <Button type="button" onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
