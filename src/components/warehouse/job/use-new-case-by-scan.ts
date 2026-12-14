"use client";

import { useState } from "react";
import { toast } from "sonner";
import { showError } from "@/lib/show-error";
import { projectContainerSchema } from "@/lib/validations/project-container";
import { useProjectContainerWrites } from "@/hooks/use-project-container-writes";
import type { CaseSelection } from "./use-case-selection";

type CreateArgs = { kind: "CUSTOM"; label: string } | { kind: "ASSET"; label: string; assetId: string; modelId: string };

/**
 * `+ New case` in the scanner (docs/designs/scanner-run-mode.md §3): name it, or scan a case's tag and that case comes
 * onto the job, through the SAME `projectContainersWrites.createNative` the New container sheet uses (validated by the
 * same schema). The new case becomes the active case, as the sheet's `onCreated` does.
 *
 * While the form is open, the next decode is the case's tag (`takeTag` consumes it, so it never preps as gear).
 */
export function useNewCaseByScan(projectId: string, cases: CaseSelection, setCase: (containerId: string) => void) {
  const writes = useProjectContainerWrites();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const run = async (args: CreateArgs) => {
    const parsed = projectContainerSchema.safeParse(args);
    if (!parsed.success) { toast.error(parsed.error.issues[0]?.message ?? "Invalid case"); return; }
    setPending(true);
    try {
      const result = await writes.create({ projectId, ...args });
      cases.handleContainerCreated({ id: result.id, label: args.label });
      setOpen(false);
      toast.success(`New case ${args.label}: packing into it`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not create the case" });
    } finally {
      setPending(false);
    }
  };

  /** True when the scan was the new case's tag (or a wrong one, reported): the page's pipeline must not see it. */
  const takeTag = (raw: string): boolean => {
    if (!open || pending) return false;
    const tag = raw.trim();
    // Already one of this job's cases: it just becomes the active one (the same answer as scanning it with no form open).
    const existing = cases.realContainers.find((c) => c.tag === tag);
    if (existing) { setOpen(false); setCase(existing.id); return true; }
    const asset = cases.containerOptions.find((o) => o.assetTag === tag && o.assetId && o.modelId);
    if (!asset?.assetId || !asset.modelId) {
      toast.error(`${tag} isn't a case. Scan a case's tag, or name it.`);
      return true;
    }
    void run({ kind: "ASSET", label: asset.value, assetId: asset.assetId, modelId: asset.modelId });
    return true;
  };

  return {
    open, pending, takeTag,
    start: () => setOpen(true),
    cancel: () => setOpen(false),
    create: (label: string) => void run({ kind: "CUSTOM", label }),
  };
}
export type NewCaseByScan = ReturnType<typeof useNewCaseByScan>;
