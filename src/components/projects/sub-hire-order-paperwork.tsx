"use client";

import { Button } from "@/components/ui/button";
import { OrderFilesPanel, type OrderFileRow } from "@/components/suppliers/record/order-files-panel";
import { useSupplierRecordWrites } from "@/components/suppliers/record/use-supplier-record-writes";
import { useActiveOrganization } from "@/lib/auth-client";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useSubHireWrites } from "@/hooks/use-sub-hire-writes";
import { useCanDo } from "@/lib/use-permissions";
import { api } from "../../../convex/_generated/api";
import { createPurchaseOrderWithUndo } from "./create-purchase-order";

/**
 * The order sheet's purchase-order and files rows (prototype `orderSheet` Paperwork). `Create PO` is the ONE
 * `createPurchaseOrderNative` write (numbers it from the order, links it, never emails the supplier, exact Undo).
 * The files belong to the PO, so they are the supplier order's own files panel: attaching is the existing
 * `addOrderFileNative`, shown only once there is a PO to attach to.
 */

export function PurchaseOrderRow({
  orderId,
  poNumber,
  canUpdate,
  supplierName,
  onChanged,
}: {
  orderId: string;
  poNumber: string | null | undefined;
  canUpdate: boolean;
  supplierName?: string | null;
  onChanged?: () => void;
}) {
  const writes = useSubHireWrites();
  const canCreateSupplierOrder = useCanDo("supplier", "create");
  return (
    <div className="flex items-center gap-3 text-table-cell">
      <span className="w-28 text-muted">Purchase order</span>
      {poNumber ? (
        <span className="t-mono">{poNumber}</span>
      ) : canUpdate && canCreateSupplierOrder ? (
        <>
          <Button type="button" variant="line" size="sm" onClick={() => void createPurchaseOrderWithUndo(writes, orderId, onChanged)}>
            Create PO
          </Button>
          <span className="text-caption text-muted">numbers it and links it{supplierName ? ` for ${supplierName}` : ""}. Flow does not email it.</span>
        </>
      ) : (
        <span className="text-muted">None yet</span>
      )}
    </div>
  );
}

export function OrderFiles({ poOrderId, canUpdate }: { poOrderId: string | null | undefined; canUpdate: boolean }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const recordWrites = useSupplierRecordWrites(orgId);
  const files = (useAuthedQuery(api.supplierRecord.orderFiles, orgId && poOrderId ? { orgId, orderId: poOrderId } : "skip") ?? []) as OrderFileRow[];
  return (
    <div className="flex gap-3 text-table-cell">
      <span className="w-28 shrink-0 pt-1 text-muted">Files</span>
      <div className="min-w-0 flex-1">
        {poOrderId ? (
          <OrderFilesPanel
            files={files}
            canUpdate={canUpdate}
            onAdd={(file, kind, name) => recordWrites.addOrderFile(poOrderId, file, kind, name)}
            onRemove={(id, label) => recordWrites.removeOrderFile(poOrderId, id, label)}
          />
        ) : (
          <span className="text-muted">Create the purchase order first: its files attach to it.</span>
        )}
      </div>
    </div>
  );
}
