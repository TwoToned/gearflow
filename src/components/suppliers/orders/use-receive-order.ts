"use client";

import { useMutation } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { isLegalOrderMove } from "../../../../convex/lib/orderStatusMachine";

import { orderToFormValues } from "@/components/people/sheets/edit-values";
import { useSupplierOrderWrites } from "@/hooks/use-supplier-order-writes";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

type ReceivableOrder = Parameters<typeof orderToFormValues>[0];

/** `Receive the gear…` is offered while the order's own status machine allows RECEIVED and it is not there yet. */
export const canReceiveOrder = (status: string | null | undefined): boolean => (status ?? "DRAFT") !== "RECEIVED" && isLegalOrderMove(status ?? "DRAFT", "RECEIVED");

/**
 * `Receive the gear…` (BK-P): NOT a new write. Receiving is the order's existing header edit moving its status to
 * RECEIVED (`supplierOrdersWrites.updateNative`, which stamps `receivedDate` on the move and is gated by the status
 * machine); every other header field is resent unchanged so nothing is cleared. The Undo is the same exact
 * `undoHireChangeNative` the sheet uses: it refuses once the order moved on or an asset was linked to the receipt.
 */
export function useReceiveOrder() {
  const writes = useSupplierOrderWrites();
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const undo = useMutation(api.supplierOrdersWrites.undoHireChangeNative);
  const orgId = activeOrg?.id;

  return async function receive(order: ReceivableOrder): Promise<void> {
    if (!orgId) return;
    try {
      const v = orderToFormValues(order);
      const { auditId } = await writes.update(order.id, { status: "RECEIVED", orderDate: v.orderDate, expectedDate: v.expectedDate, poNumber: v.poNumber, notes: v.notes });
      announceListWrite({
        title: `${order.orderNumber} received`,
        undoneTitle: `${order.orderNumber} back to ${(order.status ?? "DRAFT").toLowerCase()}`,
        performUndo: async () => {
          await undo({ id: order.id, orgId, forwardAuditId: auditId, now: Date.now(), actor: { userId: session?.user.id ?? "", userName: session?.user.name ?? "" } });
        },
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not receive the order" });
    }
  };
}
