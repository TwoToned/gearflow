"use client";

import { useLayoutEffect, useRef } from "react";
import type { JobStage } from "@/lib/warehouse-job-rows";

const WORK_ORDER: readonly JobStage[] = ["pick", "prepped", "out", "returned", "deprepped"];

/**
 * The stage a job opens on when its link names none: the first stage holding lines (To pick → Prepped → Out →
 * Returned → De-prepped), else To pick. A job whose gear is all out opens on Out, never an empty To pick.
 */
export function openingStage(counts: Record<JobStage, number>): JobStage {
  return WORK_ORDER.find((s) => counts[s] > 0) ?? "pick";
}

/** True when the URL already chose a stage (`?stage=`, or an old `?tab=` deep link): that choice is kept. */
export const stageInUrl = (params: { get: (k: string) => string | null }): boolean => params.get("stage") != null || params.get("tab") != null;

/**
 * Once the job has loaded, move a link with no stage onto `openingStage` (before paint, so To pick never
 * flashes). Runs once per page: after that the stage is the user's, and the URL is left as it was.
 */
export function useOpeningStage(urlChose: boolean, counts: Record<JobStage, number> | null, apply: (s: JobStage) => void): void {
  const pending = useRef(!urlChose);
  useLayoutEffect(() => {
    if (!pending.current || counts == null) return;
    pending.current = false;
    const s = openingStage(counts);
    if (s !== "pick") apply(s);
  }, [counts, apply]);
}
