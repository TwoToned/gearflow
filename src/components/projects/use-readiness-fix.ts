"use client";
// use-client: hook — routes through the Next router (R-8.1.1)

import { useRouter } from "next/navigation";

import { useOpenJobEdit } from "@/hooks/use-open-job-edit";
import type { ReadinessFix } from "@/lib/project-readiness-checks";
import type { JobTabTarget } from "@/lib/job-tabs";

/**
 * Where a readiness row's fix goes: the tab that owns it, the edit sheet, the
 * warehouse page or the Discussion section. ONE router for the Overview list
 * and the rail's Readiness drawer, so they can't disagree about a fix (R-3.1).
 */
export function useReadinessFix(
  projectId: string,
  onOpenTab: (tab: JobTabTarget) => void,
  onOpenDiscussion: () => void,
): (fix: ReadinessFix) => void {
  const router = useRouter();
  const openEdit = useOpenJobEdit();
  return (fix) => {
    if (fix.kind === "tab") onOpenTab(fix.tab);
    else if (fix.kind === "files") onOpenTab("files");
    else if (fix.kind === "edit") openEdit();
    else if (fix.kind === "warehouse") router.push(`/warehouse/${projectId}`);
    else onOpenDiscussion();
  };
}
