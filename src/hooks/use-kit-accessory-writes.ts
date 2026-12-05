"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { useSession, useActiveOrganization } from "@/lib/auth-client";
import { api } from "../../convex/_generated/api";
import {
  kitAccessoryAddSchema,
  kitAccessoryUpdateSchema,
} from "@/lib/validations/kit-accessory";
import type { z } from "zod";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

type AddInput = z.input<typeof kitAccessoryAddSchema>;
type UpdateInput = z.input<typeof kitAccessoryUpdateSchema>;

/**
 * Browser-direct KIT-ACCESSORY writes (`api.kitAccessoriesWrites.*`, gate `kit:update`). Each write
 * is parsed by the shared Zod schema, then announced with ONE toast whose Undo is `undoNative`
 * (ids only: the server reads what to reverse from the forward write's own audit row). Failures
 * surface the server's own message (cap, duplicate, bounds). The kit page reads
 * `kitAccessories.listByKit` live, so nothing is refetched by hand.
 */
export function useKitAccessoryWrites() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  const addM = useMutation(api.kitAccessoriesWrites.addNative);
  const updateM = useMutation(api.kitAccessoriesWrites.updateNative);
  const removeM = useMutation(api.kitAccessoriesWrites.removeNative);
  const undoM = useMutation(api.kitAccessoriesWrites.undoNative);

  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };
  const undo = (auditId: string) => async () => void (await undoM({ orgId: requireOrg(), auditId, now: Date.now(), actor: actor() }));

  /** Run one write; announce it with its Undo, or show the server's refusal. Resolves true when it landed. */
  const run = async (write: () => Promise<{ auditId: string | null }>, title: string, undoneTitle: string, fallbackTitle: string): Promise<boolean> => {
    try {
      const r = await write();
      announceListWrite({ title, undoneTitle, performUndo: r.auditId ? undo(r.auditId) : undefined });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle });
      return false;
    }
  };

  return {
    add: (kitId: string, data: AddInput) => {
      const p = kitAccessoryAddSchema.parse(data);
      return run(
        () => addM({ orgId: requireOrg(), kitId, bulkAssetId: p.bulkAssetId, name: p.name, quantity: p.quantity, inclusion: p.inclusion, notes: p.notes, actor: actor(), auditId: createId(), now: Date.now() }),
        "Accessory added", "Accessory removed again", "Could not add the accessory",
      );
    },
    update: (id: string, data: UpdateInput) => {
      const p = kitAccessoryUpdateSchema.parse(data);
      return run(
        () => updateM({ orgId: requireOrg(), id, set: p, actor: actor(), auditId: createId(), now: Date.now() }),
        "Accessory updated", "Accessory change undone", "Could not update the accessory",
      );
    },
    remove: (id: string) =>
      run(
        () => removeM({ orgId: requireOrg(), id, actor: actor(), auditId: createId(), now: Date.now() }),
        "Accessory removed", "Accessory restored", "Could not remove the accessory",
      ),
  };
}
