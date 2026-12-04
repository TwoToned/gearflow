import { toast } from "sonner";

/**
 * `Create PO` on a sub-hire order, as ONE toast: the success names the new number and carries the exact Undo
 * (`subHirePurchaseOrderWrites.undoCreatePurchaseOrderNative`, ids only, refused by the server once the PO was
 * edited or anything else points at it). The order row's ⋯ and the order sheet's Paperwork both call this, so
 * the two surfaces cannot say different things about the same write.
 */
export interface PurchaseOrderWrites {
  createPurchaseOrder: (subHireId: string) => Promise<{ orderNumber: string; undo: () => Promise<void> }>;
}

export function createPurchaseOrderWithUndo(writes: PurchaseOrderWrites, subHireId: string, onChanged?: () => void): Promise<void> {
  return writes.createPurchaseOrder(subHireId).then(
    (r) => {
      onChanged?.();
      toast.success(`Created ${r.orderNumber}`, {
        action: {
          label: "Undo",
          onClick: () => void r.undo().then(() => onChanged?.(), (e: Error) => toast.error(e.message)),
        },
      });
    },
    (e: Error) => void toast.error(e.message),
  );
}
