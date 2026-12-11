"use client";

/** The list area: the Crew view, the empty state, or the day cards (one rendering on every width). */
import { EmptyState } from "@/components/ui/empty-state";
import type { DayGroup } from "@/lib/logistics-model";
import type { LineRowData, RowSelection } from "@/lib/primitives/types";
import type { ScheduleSnapshot } from "./dates-sheet";
import { CrewView, type CrewAssignmentRow } from "./crew-view";
import { DayCards } from "./day-cards";
import type { LogisticsView } from "./logistics-state";
import type { ServiceRowDeps } from "./service-day-row";

export interface ContentProps {
  view: LogisticsView;
  hasServices: boolean;
  hasDates: boolean;
  groups: DayGroup[];
  schedule: ScheduleSnapshot;
  rowDeps: ServiceRowDeps;
  onOpenOrder: (subHireId: string) => void;
  crew: CrewAssignmentRow[];
  /** The Crew view is narrowed to confirmed / offered crew (from the date-move toast). */
  heldOnly: boolean;
  onShowAll: () => void;
  selection: RowSelection;
  crewRow: (a: CrewAssignmentRow) => LineRowData;
  /** The Crew view's header verbs (absent for a caller who cannot edit crew). */
  offerCount: number;
  onOfferCrew?: () => void;
  onMessageCrew?: () => void;
}

function CrewContent(p: ContentProps) {
  return (
    <>
      {p.heldOnly && (
        <p className="mb-2 text-caption text-muted">
          Showing confirmed and offered crew.{" "}
          <button type="button" onClick={p.onShowAll} className="text-link">Show all</button>
        </p>
      )}
      <CrewView rows={p.crew} selection={p.selection} rowFor={p.crewRow} offerCount={p.offerCount} onOffer={p.onOfferCrew} onMessage={p.onMessageCrew} />
    </>
  );
}

export function LogisticsContent(p: ContentProps) {
  if (p.view === "people") return <CrewContent {...p} />;
  if (!p.hasServices) {
    return (
      <EmptyState
        title="No logistics yet"
        description={
          p.hasDates
            ? "Generate delivery, bump in and pickup from your job dates (page menu), or add one with + Add."
            : "Set the job dates first, then generate the run automatically, or add a service with + Add."
        }
      />
    );
  }
  if (p.groups.length === 0) return <p className="py-6 text-center text-muted">Nothing matches.</p>;
  // (`hasServices` already counts sub-hire stops, so a stops-only job still gets its day cards.)
  return <DayCards groups={p.groups} schedule={p.schedule} d={p.rowDeps} onOpenOrder={p.onOpenOrder} />;
}
