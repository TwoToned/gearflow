"use client";

import { StageActionBar } from "@/components/warehouse/job/stage-action-bar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CustomUnitPanel, type CustomUnitPanelLine } from "@/components/warehouse/custom-unit-panel";
import { SaleItemsToPrep, type SaleItemsToPrepProps } from "@/components/warehouse/sale-items-to-prep";
import { ScanModeBar, type ScanCheckMode } from "@/components/warehouse/scan-prep-dialogs";
import { JobTable } from "@/components/warehouse/job/job-table";
import { PrepSplitButton, type PrepHandlers, type PrepSelectionInfo } from "@/components/warehouse/job/prep-split-button";
import type { OverbookedInfo } from "@/lib/overbooking-core";
import type { RowSelection } from "@/lib/primitives/types";
import type { JobSection } from "@/lib/warehouse-job-rows";

export interface PickStageProps {
  sections: JobSection[];
  selection: RowSelection;
  prepInfo: PrepSelectionInfo;
  prepHandlers: PrepHandlers;
  saleItems: SaleItemsToPrepProps;
  customUnits: {
    lines: CustomUnitPanelLine[];
    overbookedMap: Record<string, OverbookedInfo>;
    pendingLineIds: ReadonlySet<string>;
    onConvert: (lineItemId: string) => void;
    onConvertBack: (lineItemId: string) => void;
  };
  /** Toolbar row 1 (Packing into chips, needs-you, Find), above the verbs. */
  toolbar?: React.ReactNode;
  /** The prep-check mode (as I scan / bulk after) and the scans held for "bulk after scanning". */
  /** `+ Add internal` (absent without the permission): opens the add dialog, hosted once by the page. */
  onAddInternal?: () => void;
  batch: { mode: ScanCheckMode; onModeChange: (m: ScanCheckMode) => void; names: string[]; onFinish: () => void; onClear: () => void };
}

/** The note after `n selected` for ONE ticked line (prototype `prepInfo.note`): what Prep will also do. */
function prepNote(i: PrepSelectionInfo): string | undefined {
  if (i.count !== 1) return undefined;
  if (i.parentUnits > 0 && i.accessoryLines > 0) return `${i.accessoryLines} accessor${i.accessoryLines === 1 ? "y" : "ies"} to pack with it`;
  if (i.parentUnits === 0 && i.packedParents > 0) return "parent already packed";
  return undefined;
}

/** The To pick body (spec §9.2): the toolbar, the persistent `Prep ▾` row, category sections, and the panels that were on the old tab. */
export function PickStage({ sections, selection, prepInfo, prepHandlers, saleItems, customUnits, batch, toolbar, onAddInternal }: PickStageProps) {
  return (
    <div className="flex flex-col gap-3" data-testid="pick-stage">
      <ScanModeBar batchNames={batch.names} onFinish={batch.onFinish} onClear={batch.onClear} />
      <SaleItemsToPrep {...saleItems} />
      <CustomUnitPanel {...customUnits} />
      {toolbar}
      <StageActionBar selection={selection} hint="select lines, or scan" selectedNote={prepNote(prepInfo)}>
        <PrepSplitButton selection={prepInfo} handlers={prepHandlers} />
        {onAddInternal && <Button size="sm" variant="line" onClick={onAddInternal}>+ Add internal</Button>}
      </StageActionBar>
      {sections.length === 0 ? (
        <EmptyState title="All items prepped" description="Everything is packed. Open Prepped to send it out." />
      ) : (
        <JobTable sections={sections} selection={selection} />
      )}
    </div>
  );
}
