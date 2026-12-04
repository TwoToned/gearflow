"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";

import { api } from "../../../../convex/_generated/api";

import { useSession } from "@/lib/auth-client";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

/**
 * `Duplicate order` (BK-P): ONE write (`supplierOrdersWrites.duplicateNative`, a DRAFT copy of the header and its lines),
 * ONE toast. Its Undo is `undoDuplicateNative` with only the ids: the server deletes the copy only while it is still
 * exactly as created and says so if not. `onCreated` lets the caller route to the copy.
 */
export function useDuplicateOrder(orgId: string | undefined) {
  const { data: session } = useSession();
  const duplicate = useMutation(api.supplierOrdersWrites.duplicateNative);
  const undo = useMutation(api.supplierOrdersWrites.undoDuplicateNative);
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });

  return async function duplicateOrder(source: { id: string; orderNumber: string }, onCreated?: (copy: { id: string; orderNumber: string }) => void): Promise<void> {
    if (!orgId) return;
    const id = createId();
    const auditId = createId();
    try {
      const copy = await duplicate({ id, orgId, sourceId: source.id, now: Date.now(), actor: actor(), auditId });
      announceListWrite({
        title: `Duplicated ${source.orderNumber} as ${copy.orderNumber}`,
        undoneTitle: `Removed ${copy.orderNumber}`,
        performUndo: async () => {
          await undo({ id, orgId, forwardAuditId: auditId, now: Date.now(), actor: actor() });
        },
      });
      onCreated?.(copy);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not duplicate the order" });
    }
  };
}
