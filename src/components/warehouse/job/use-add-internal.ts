"use client";

import { useCallback, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { toast } from "sonner";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { mapNativeWriteError } from "@/lib/native-writes";
import { showError } from "@/lib/show-error";
import { announceWarehouseWrite, type AnnouncedWrite } from "@/lib/warehouse-undo-toast";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import { api } from "../../../../convex/_generated/api";

/** A model or kit the dialog's search offers. */
export interface InternalPick {
  id: string;
  kind: "model" | "kit";
  name: string;
  subtitle?: string;
}

/** What the dialog hands over: exactly one of a model, a kit or a custom description (the write's own rule). */
export type AddInternalInput = { quantity: number; categoryId?: string } & (
  | { modelId: string; kitId?: undefined; description?: undefined }
  | { kitId: string; modelId?: undefined; description?: undefined }
  | { description: string; modelId?: undefined; kitId?: undefined }
);

/** The warehouse's two Internal writes' identity: org + actor, and who may be offered the Undo (the writes' own OR gate). */
function useInternalIdentity() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const canPack = useCanDo("warehouse", "check_out");
  const canManage = useCanDo("project", "manage_line_items");
  const orgId = activeOrg?.id;
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  return { orgId, actor, canUndo: canPack || canManage };
}

/**
 * `+ Add internal` on the warehouse job page: ONE `addInternalNative` write and ONE toast whose Undo is the exact
 * `undoAddInternalNative` (ids only), through `announceWarehouseWrite`, so a second surface that wants the same Undo
 * is handed that closure unchanged. A refusal shows the server's own message (`mapNativeWriteError`).
 */
export function useAddInternal(projectId: string, invalidate: () => void = () => {}) {
  const convex = useConvex();
  const addM = useMutation(api.warehouseInternalWrites.addInternalNative);
  const undoM = useMutation(api.warehouseInternalWrites.undoAddInternalNative);
  const { orgId, actor, canUndo } = useInternalIdentity();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const search = useCallback(
    async (query: string): Promise<InternalPick[]> => {
      if (!orgId) return [];
      const [models, kits] = await Promise.all([
        convex.query(api.search.models, { orgId, query, limit: 8 }),
        convex.query(api.search.kits, { orgId, query, limit: 5 }),
      ]);
      return [
        ...models.filter((m) => m.isActive === true).map((m) => ({ id: m.id, kind: "model" as const, name: m.name, subtitle: m.manufacturer ?? undefined })),
        ...kits.map((k) => ({ id: k.id, kind: "kit" as const, name: k.name, subtitle: k.assetTag })),
      ];
    },
    [convex, orgId],
  );

  const submit = useCallback(
    async (input: AddInternalInput): Promise<AnnouncedWrite<{ id: string; auditId: string }> | null> => {
      if (!orgId) return null;
      setPending(true);
      try {
        const res = await addM({ orgId, projectId, ...input, now: Date.now(), actor: actor(), auditId: createId() }).catch((e: unknown) => { throw mapNativeWriteError(e); });
        invalidate();
        setOpen(false);
        return announceWarehouseWrite({ ...res, autoStatus: null }, {
          doneTitle: `Added ${INTERNAL_LABEL} gear (not billed)`,
          undoneTitle: `Undone — ${INTERNAL_LABEL} gear removed`,
          canUndo,
          performUndo: async () => {
            await undoM({ orgId, auditId: res.auditId, now: Date.now(), actor: actor() }).catch((e: unknown) => { throw mapNativeWriteError(e); });
            invalidate();
          },
        });
      } catch (e) {
        showError(e, { fallbackTitle: `Couldn't add ${INTERNAL_LABEL} gear` });
        return null;
      } finally {
        setPending(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actor() reads the live session each call
    [orgId, projectId, addM, undoM, canUndo, invalidate],
  );

  return { open, setOpen, pending, search, submit, canAdd: !!orgId && canUndo };
}

/**
 * The row ⋯ `Remove` on an Internal row: `removeInternalNative` is a confirmed verb with NO Undo (the menu's own
 * confirm dialog is the gate), so the toast says what happened and offers nothing to reverse.
 */
export function useRemoveInternal(invalidate: () => void = () => {}) {
  const removeM = useMutation(api.warehouseInternalWrites.removeInternalNative);
  const { orgId, actor, canUndo } = useInternalIdentity();
  const [pending, setPending] = useState(false);
  /** The write alone, no toast: the scan add's Undo (`useScanPrep.addInternal`) calls it inside its own announced Undo. */
  const removeLine = useCallback(
    async (lineId: string): Promise<void> => {
      if (!orgId) throw new Error("No active organization");
      await removeM({ orgId, id: lineId, now: Date.now(), actor: actor(), auditId: createId() }).catch((e: unknown) => { throw mapNativeWriteError(e); });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- actor() reads the live session each call
    [orgId, removeM],
  );
  const remove = useCallback(
    async (lineId: string, name: string): Promise<void> => {
      if (!orgId) return;
      setPending(true);
      try {
        await removeLine(lineId);
        invalidate();
        toast.success(`Removed ${name} from the job`);
      } catch (e) {
        showError(e, { fallbackTitle: "Couldn't remove it" });
      } finally {
        setPending(false);
      }
    },
    [orgId, removeLine, invalidate],
  );
  return { remove, removeLine, pending, canRemove: !!orgId && canUndo };
}
