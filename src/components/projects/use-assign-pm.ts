"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";

import { api } from "../../../convex/_generated/api";
import { useSession } from "@/lib/auth-client";

export interface AssignPmResult {
  changed: { id: string; auditId: string }[];
  skipped: { id: string; name: string; reason: string }[];
}

/**
 * The Jobs list's bulk `Assign PM…`: ONE write over the job PM field
 * (`projectPmBulkWrites.assignManagerManyNative`) and its exact server Undo, which takes only the
 * `{ id, auditId }` pairs the write handed back. No snapshot is held here and nothing is sent to restore.
 */
export function useAssignPm(orgId: string | undefined) {
  const { data: session } = useSession();
  const assignM = useMutation(api.projectPmBulkWrites.assignManagerManyNative);
  const undoM = useMutation(api.projectPmBulkWrites.undoAssignManagerManyNative);
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });

  return {
    assign: async (ids: string[], managerId: string | null): Promise<AssignPmResult> => {
      if (!orgId) throw new Error("Not ready");
      return assignM({
        orgId,
        items: ids.map((id) => ({ id, auditId: createId() })),
        managerId: managerId ?? undefined,
        now: Date.now(),
        actor: actor(),
      });
    },
    /** Reverses exactly the changed pairs; returns the words for the toast (kept jobs are named). */
    undo: async (changed: AssignPmResult["changed"]): Promise<string> => {
      if (!orgId) throw new Error("Not ready");
      const r = await undoM({ orgId, items: changed, now: Date.now(), actor: actor() });
      const kept = r.kept.length > 0 ? ` · ${r.kept.length} kept (${r.kept.map((k) => k.name).slice(0, 3).join(", ")}): changed since` : "";
      return `Undone · ${r.restored.length} ${r.restored.length === 1 ? "job" : "jobs"} restored${kept}`;
    },
  };
}
