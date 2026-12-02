"use client";

import { useMemo } from "react";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useSession } from "@/lib/auth-client";
import { jobPaperworkSchema, type JobPaperworkInput } from "@/lib/validations/job-paperwork";
import { api } from "../../convex/_generated/api";

/** The org's required file categories per job type (`jobTypePaperwork.list`); `undefined` while loading. */
export function useJobPaperwork(orgId: string | undefined): ReadonlyMap<string, readonly string[]> | undefined {
  const rows = useAuthedQuery(api.jobTypePaperwork.list, orgId ? { orgId } : "skip");
  return useMemo(() => (rows ? new Map(rows.map((r) => [r.projectType, r.categories])) : undefined), [rows]);
}

/**
 * Browser-direct write behind Settings → Job paperwork. `set` replaces ONE job type's list and returns
 * the audit id its Undo takes; `undo` takes ids only (the server reads what to restore from the forward
 * write's own audit row, and refuses if the list changed since).
 */
export function useJobPaperworkWrites(orgId: string | undefined) {
  const { data: session } = useSession();
  const setM = useMutation(api.jobTypePaperwork.setNative);
  const undoM = useMutation(api.jobTypePaperwork.undoSetNative);
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };
  return {
    set: async (input: JobPaperworkInput): Promise<{ projectType: string; changed: boolean; auditId: string }> => {
      const parsed = jobPaperworkSchema.parse(input);
      const auditId = createId();
      const r = await setM({ orgId: requireOrg(), projectType: parsed.projectType as never, categories: parsed.categories, actor: actor(), auditId, now: Date.now() });
      return { ...r, auditId };
    },
    undo: async (projectType: string, auditId: string): Promise<void> => {
      await undoM({ orgId: requireOrg(), projectType: projectType as never, auditId, now: Date.now(), actor: actor() });
    },
  };
}
