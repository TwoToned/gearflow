"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import type { JobType } from "@/lib/project-type-labels";
import { api } from "../../convex/_generated/api";

/**
 * The active org's job types (`jobTypes.list`: built-ins with the org's renames, then its own types; removed
 * ones flagged). `undefined` while loading. Every job surface reads labels through this, never a local map.
 */
export function useJobTypes(orgId?: string): readonly JobType[] | undefined {
  const { data: activeOrg } = useActiveOrganization();
  const id = orgId ?? activeOrg?.id;
  return useAuthedQuery(api.jobTypes.list, id ? { orgId: id } : "skip");
}

/**
 * Browser-direct writes behind Settings → Job types. Each returns the audit id its Undo takes; the Undo takes ids
 * only (the server reads what to restore from the forward write's own audit row and refuses if it changed since).
 */
export function useJobTypeWrites(orgId: string | undefined) {
  const { data: session } = useSession();
  const createM = useMutation(api.jobTypes.createNative);
  const undoCreateM = useMutation(api.jobTypes.undoCreateNative);
  const updateM = useMutation(api.jobTypes.updateNative);
  const undoUpdateM = useMutation(api.jobTypes.undoUpdateNative);
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };
  return {
    add: async (label: string): Promise<{ key: string; auditId: string }> => {
      const auditId = createId();
      const r = await createM({ orgId: requireOrg(), key: `custom_${createId()}`, label, actor: actor(), auditId, now: Date.now() });
      return { key: r.key, auditId };
    },
    undoAdd: async (key: string, auditId: string): Promise<void> => {
      await undoCreateM({ orgId: requireOrg(), key, auditId, now: Date.now(), actor: actor() });
    },
    /** Rename (`label`), remove (`archived: true`) or restore (`archived: false`). */
    update: async (key: string, change: { label?: string; archived?: boolean }): Promise<{ changed: boolean; auditId: string }> => {
      const auditId = createId();
      const r = await updateM({ orgId: requireOrg(), key, ...change, actor: actor(), auditId, now: Date.now() });
      return { changed: r.changed, auditId };
    },
    undoUpdate: async (key: string, auditId: string): Promise<void> => {
      await undoUpdateM({ orgId: requireOrg(), key, auditId, now: Date.now(), actor: actor() });
    },
  };
}
