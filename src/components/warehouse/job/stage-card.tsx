"use client";

import { ScanDock } from "@/components/ui/scan-dock";
import { ScanStrip, type ScanStripEntry } from "@/components/ui/scan-strip";
import type { StageFilterOption } from "@/components/ui/stage-filter";
import { JobStageStrip, stageProgress } from "@/components/warehouse/job/job-stage-strip";
import type { JobStage } from "@/lib/warehouse-job-rows";
import { OUT_LABEL } from "@/lib/vocabulary";

export type JobStageKey = JobStage | "closeout";

const TAB_ALIAS: Record<string, JobStageKey> = {
  "pick-prep": "pick", "check-out": "prepped", "check-in": "out", deprep: "returned", deprepped: "deprepped", "close-out": "closeout",
};
const STAGE_KEYS: readonly JobStageKey[] = ["pick", "prepped", "out", "returned", "deprepped", "closeout"];

/** `?stage=` wins; the old `?tab=` deep links (emails, bookmarks) alias onto it; default To pick. */
export function stageFromParams(params: { get: (k: string) => string | null }): JobStageKey {
  const stage = params.get("stage");
  if (stage && (STAGE_KEYS as readonly string[]).includes(stage)) return stage as JobStageKey;
  return TAB_ALIAS[params.get("tab") ?? ""] ?? "pick";
}

/** Stage words and counts, from the one vocabulary table (§4). Close-out is the sixth word (locked prototype). */
export function stageOptions(counts: Record<JobStage, number>, closeoutFlags = 0): StageFilterOption[] {
  return [
    { key: "pick", label: "To pick", count: counts.pick },
    { key: "prepped", label: "Prepped", count: counts.prepped },
    { key: "out", label: OUT_LABEL, count: counts.out },
    { key: "returned", label: "Returned", count: counts.returned },
    { key: "deprepped", label: "De-prepped", count: counts.deprepped },
    { key: "closeout", label: "Close-out", count: closeoutFlags },
  ];
}

const VERB: Record<JobStage, { word: string; placeholder: string }> = {
  pick: { word: "Prep", placeholder: "Scan or enter asset tag to prep…" },
  prepped: { word: "Deploy", placeholder: "Scan or enter asset tag to deploy…" },
  out: { word: "Receive", placeholder: "Scan or enter asset tag to receive…" },
  returned: { word: "De-prep", placeholder: "Scan or enter asset tag to de-prep…" },
  deprepped: { word: "Look up", placeholder: "Scan or enter asset tag to look up…" },
};

/** The scan mode that resolves a tag and shows it with NO write (the page's `dockMode`). */
export const CHECK_ONLY_MODE = "check";

/**
 * The dock draws no mode words (prototype, J15): its placeholder follows the stage's verb, and `Check only` is
 * worn inside the input as a chip while on. It is switched from the page ⋯ (`warehouseHeaderProps`).
 */
export function dockConfigFor(stage: JobStage) {
  return { placeholder: VERB[stage].placeholder };
}

/** The strip + dock + result strip at the top of the one card (§9.2); toolbars come in as children. */
export function StageCard({
  stage, counts, unitCounts, closeoutFlags, onStageChange, onScan, mode, onModeChange, caseTarget, entries, disabledScan, showDock = true, children, cameraPanel, onCameraOpenChange,
}: {
  /** Units (not lines) per stage: the progress bar counts these when given, so a 20-unit line weighs 20. */
  unitCounts?: Record<JobStage, number>;
  /** False while a stage still scans through its legacy tab input (strangler); the strip is the only thing shown then. */
  showDock?: boolean;
  stage: JobStageKey;
  counts: Record<JobStage, number>;
  closeoutFlags?: number;
  onStageChange: (key: JobStageKey) => void;
  onScan: (raw: string) => void;
  mode: string;
  onModeChange: (mode: string) => void;
  caseTarget?: React.ComponentProps<typeof ScanDock>["target"];
  entries: ScanStripEntry[];
  disabledScan?: boolean;
  children?: React.ReactNode;
  /** The smart scanner's live panel beside the camera (`ScanDock`'s `cameraPanel`). */
  cameraPanel?: React.ReactNode;
  onCameraOpenChange?: (open: boolean) => void;
}) {
  const cfg = dockConfigFor(stage === "closeout" ? "deprepped" : stage);
  return (
    <div className="flex flex-col gap-3">
      <JobStageStrip
        options={stageOptions(counts, closeoutFlags)}
        value={stage}
        onChange={(k) => onStageChange(k as JobStageKey)}
        progress={stageProgress(unitCounts ?? counts)}
      />
      {stage !== "closeout" && showDock && (
        <>
          <ScanDock
            onScan={onScan}
            phoneScanner
            modes={[]}
            mode={mode}
            onModeChange={onModeChange}
            modeChip={mode === CHECK_ONLY_MODE ? { label: "Check only", onClear: () => onModeChange("prep") } : undefined}
            target={caseTarget}
            placeholder={cfg.placeholder}
            cameraTitle={`Scan gear to ${VERB[stage].word.toLowerCase()}`}
            disabled={disabledScan}
            cameraPanel={cameraPanel}
            onCameraOpenChange={onCameraOpenChange}
          />
          <ScanStrip entries={entries} />
        </>
      )}
      {children}
    </div>
  );
}
