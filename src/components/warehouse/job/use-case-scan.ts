"use client";

import { useState } from "react";
import { showError } from "@/lib/show-error";
import { useProjectContainerWrites } from "@/hooks/use-project-container-writes";
import type { ScanActOutcome } from "@/hooks/use-warehouse-scan";
import type { CaseSelection } from "./use-case-selection";
import type { ScanPrompt, ScanPrompts } from "./use-scan-prompts";

/**
 * A case tag scanned on To pick (docs/designs/scanner-run-mode.md §3): an open case becomes the active case at once; a
 * SEALED one asks `Unseal and pack` first (the seal locks the plan, so packing into it silently would break it). The
 * answer runs the existing `unsealNative` (its own audit row) and then makes the case active; nothing else is new.
 */
export function useCaseScan(cases: CaseSelection, prompts: ScanPrompts) {
  const writes = useProjectContainerWrites();
  const [pending, setPending] = useState(false);

  const setCaseByScan = (containerId: string): ScanActOutcome | void => {
    const c = cases.realContainers.find((x) => x.id === containerId);
    if (c?.sealedAt != null) {
      prompts.push({ kind: "unseal", key: `case:${containerId}`, containerId, label: c.label });
      return { text: `${c.label} is sealed: unseal it to pack into it`, tone: "warning" };
    }
    cases.handleSelectContainer(containerId);
  };

  const unsealAndPack = async (prompt: Extract<ScanPrompt, { kind: "unseal" }>) => {
    setPending(true);
    try {
      await writes.unseal(prompt.containerId);
      cases.handleSelectContainer(prompt.containerId);
      prompts.resolve(prompt.id);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not unseal" });
    } finally {
      setPending(false);
    }
  };

  return { setCaseByScan, unsealAndPack, unsealPending: pending };
}
export type CaseScan = ReturnType<typeof useCaseScan>;
