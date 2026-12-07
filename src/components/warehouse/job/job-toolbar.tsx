"use client";

import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import type { ScanCheckMode } from "@/components/warehouse/scan-prep-dialogs";
import { CaseChips, type CaseChip } from "@/components/warehouse/job/case-chips";
import type { ContainerChoice } from "@/lib/warehouse-container-choice";
import type { JobStageKey } from "@/components/warehouse/job/stage-card";
import { cn } from "@/lib/utils";

/** The muted left-hand line for the stages that have no case chips (prototype `renderToolbar`). */
const STAGE_NOTE: Partial<Record<JobStageKey, string>> = {
  out: "Items on site · scan or select to receive",
  returned: "Items back · de-prep puts them on the shelf",
  deprepped: "Back on the shelf",
};

/**
 * Toolbar row 1 of the one card (spec §9.2): `Packing into` case chips on To pick and Prepped, then on the
 * right the `n need you` chip (filters to shorts / missing / damaged) and a `Find` input. The verbs row sits
 * under it (`StageActionBar`). Presentational: the page owns the state.
 */
/** `Checks  As I scan · Bulk after` and, while scans are held, `Run checks · n` (prototype `renderToolbar`, To pick only). */
function ChecksControl({ checks }: { checks: NonNullable<JobToolbarProps["checks"]> }) {
  const word = (m: ScanCheckMode, label: string) => (
    <button
      key={m}
      type="button"
      aria-pressed={checks.mode === m}
      onClick={() => checks.onModeChange(m)}
      className={cn(
        "inline-flex min-h-11 items-center border-b-2 px-1 text-caption font-medium [@media(pointer:fine)]:min-h-8",
        checks.mode === m ? "border-red text-ink" : "border-transparent text-muted hover:text-ink",
      )}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Checks" className="flex flex-wrap items-center gap-3">
      <span className="text-caption text-muted">Checks</span>
      {word("inline", "As I scan")}
      {word("batch", "Bulk after")}
      {/* Desktop only: on a phone it wrapped to a line of its own under the two words. Unchosen, the first scan asks. */}
      {checks.mode === "ask" && <span className="hidden text-caption text-muted md:inline">asked on the first scan that needs one</span>}
      {checks.pending > 0 && (
        <Button size="sm" variant="line" onClick={checks.onRun}>Run checks · {checks.pending}</Button>
      )}
    </div>
  );
}

/** `n need you` filters the list to lines that need a person; with nothing to filter it stays off a phone. */
function NeedsChip({ needs }: { needs: JobToolbarProps["needs"] }) {
  return (
    <button
      type="button"
      aria-pressed={needs.on}
      onClick={needs.toggle}
      className={cn(
        "inline-flex min-h-11 items-center rounded-full border px-3 text-caption font-medium [@media(pointer:fine)]:min-h-8",
        // A phone has no room for a filter with nothing to filter: it wrapped to a line of its own, floating right.
        needs.count === 0 && !needs.on && "max-md:hidden",
        needs.on ? "border-ink bg-ink text-paper" : needs.count > 0 ? "border-t-out/50 text-t-out" : "border-line text-muted",
      )}
    >
      {needs.count > 0 ? `${needs.count} need${needs.count === 1 ? "s" : ""} you` : "Nothing needs you"}
    </button>
  );
}

interface JobToolbarProps {
  stage: JobStageKey;
  cases: CaseChip[];
  choice: ContainerChoice;
  onChoose: (next: ContainerChoice) => void;
  onNewCase: () => void;
  /** Lines that need a person, and whether the list is filtered to them. */
  needs: { count: number; on: boolean; toggle: () => void };
  find: { value: string; onChange: (v: string) => void };
  /** To pick: the prep-check mode and the scans held for `Bulk after`. */
  checks?: { mode: ScanCheckMode; onModeChange: (m: ScanCheckMode) => void; pending: number; onRun: () => void };
}

export function JobToolbar({
  stage, cases, choice, onChoose, onNewCase, needs, find, checks,
}: {
  stage: JobStageKey;
  cases: CaseChip[];
  choice: ContainerChoice;
  onChoose: (next: ContainerChoice) => void;
  onNewCase: () => void;
  /** Lines that need a person, and whether the list is filtered to them. */
  needs: { count: number; on: boolean; toggle: () => void };
  find: { value: string; onChange: (v: string) => void };
  checks?: JobToolbarProps["checks"];
}) {
  const note = STAGE_NOTE[stage];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-testid="job-toolbar">
      {stage === "pick" && checks ? <ChecksControl checks={checks} /> : null}
      {stage === "pick" || stage === "prepped" ? (
        <CaseChips cases={cases} choice={choice} onChoose={onChoose} onNew={onNewCase} />
      ) : note ? (
        <span className="text-caption text-muted">{note}</span>
      ) : null}
      <div className="flex-1" />
      <NeedsChip needs={needs} />
      <div className="hidden w-40 md:block">
        <SearchInput aria-label="Find" placeholder="Find" value={find.value} onChange={(e) => find.onChange(e.target.value)} className="h-8" />
      </div>
    </div>
  );
}
