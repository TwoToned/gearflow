"use client";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { JobTable, type JobTableDnd } from "@/components/warehouse/job/job-table";
import { StageActionBar, type StageHint } from "@/components/warehouse/job/stage-action-bar";
import type { ActionMenuSpec, RowFlag, RowSelection } from "@/lib/primitives/types";
import type { JobSection } from "@/lib/warehouse-job-rows";

export interface StageAction {
  key: string;
  /** The words as printed, count included (`Deploy 3` ticked, `Deploy all` idle). */
  label: string;
  run: () => void;
  /** The one forward verb is `primary`; moves back / sideways are `line`. */
  primary?: boolean;
  loading?: boolean;
  disabled?: boolean;
  /** `ticked`: shown only while rows are ticked (a sideways move). Default: always shown, so `Deploy all` is one tap. */
  when?: "ticked";
}

/**
 * The Prepped / Out / Returned bodies (spec §9.2): toolbar row 1, the persistent stage verbs row, then ONE
 * JobTable (case sections), and the stage's own extras (return condition, notes) as `children`.
 */
export function MovingStage({
  sections, selection, actions, empty, sectionMenu, sectionFlags, toolbar, hint, dnd, children,
}: {
  sections: JobSection[];
  selection: RowSelection;
  actions: StageAction[];
  empty: { title: string; description: string };
  sectionMenu?: (s: JobSection) => ActionMenuSpec | undefined;
  sectionFlags?: (s: JobSection) => RowFlag[];
  /** Toolbar row 1 (case chips, needs-you, Find), above the verbs. */
  toolbar?: React.ReactNode;
  /** The verbs row's idle hint. */
  hint?: StageHint;
  /** Prepped: drag a row onto a case head (see `JobTable`). */
  dnd?: JobTableDnd;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3" data-testid="moving-stage">
      {children}
      {toolbar}
      {/* An empty stage has nothing to act on: its verbs row is absent, not a disabled `Receive all` (DESIGN.md). */}
      {sections.length > 0 && (
        <StageActionBar selection={selection} hint={hint}>
          {actions.filter((a) => !a.when || selection.count > 0).map((a) => (
            <Button key={a.key} size="sm" variant={a.primary ? "primary" : "line"} disabled={a.disabled} loading={a.loading} onClick={a.run}>
              {a.label}
            </Button>
          ))}
        </StageActionBar>
      )}
      {sections.length === 0 ? (
        <EmptyState title={empty.title} description={empty.description} />
      ) : (
        <JobTable sections={sections} selection={selection} sectionMenu={sectionMenu} sectionFlags={sectionFlags} dnd={dnd} />
      )}
    </div>
  );
}
