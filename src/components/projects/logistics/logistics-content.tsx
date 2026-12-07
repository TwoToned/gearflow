"use client";

/** The list area: empty state, the Crew view, phone day mode, or the desktop timeline. */
import { EmptyState } from "@/components/ui/empty-state";
import type { RowExpansion } from "@/components/ui/line-row";
import { useIsMobile } from "@/hooks/use-mobile";
import type { DayGroup, LogisticsService } from "@/lib/logistics-model";
import type { ActionMenuSpec, FactColumn, LineRowData, RowSelection } from "@/lib/primitives/types";
import { DayMode } from "./day-mode";
import type { LogisticsView } from "./lane-bar";
import { CrewView, type CrewAssignmentRow } from "./crew-view";
import { Timeline } from "./timeline";

export interface ContentProps {
  view: LogisticsView;
  hasServices: boolean;
  hasDates: boolean;
  groups: DayGroup[];
  crew: CrewAssignmentRow[];
  /** The Crew view is narrowed to confirmed / offered crew (from the date-move toast). */
  heldOnly: boolean;
  onShowAll: () => void;
  selection: RowSelection;
  columns: FactColumn[];
  day: string;
  onDay: (key: string) => void;
  loadInDay: string;
  loadOutDay: string;
  serviceRow: (s: LogisticsService) => LineRowData;
  crewRow: (a: CrewAssignmentRow) => LineRowData;
  serviceMenu: (s: LogisticsService) => ActionMenuSpec | undefined;
  onOpenService: (s: LogisticsService) => void;
  onOpenOrder: (subHireId: string) => void;
  /** The Crew view's header verbs (absent for a caller who cannot edit crew). */
  offerCount: number;
  onOfferCrew?: () => void;
  onMessageCrew?: () => void;
  /** Phone: the crew verbs under the day's crew (`Offer all · n`, `Call sheet · Message crew`). */
  dayFooter?: React.ReactNode;
  /** Phone: change a crew call's status from the day's crew list (absent = a plain word). */
  onSetCrewStatus?: (assignmentId: string, current: string, status: string) => void;
  /** Phone: `+ Add crew` on a service card (absent = cannot add crew). */
  onAddCrew?: (serviceId: string) => void;
  /** The service rows' controlled expansion (Expand all / Collapse all). */
  expansion?: RowExpansion;
}

export function LogisticsContent(p: ContentProps) {
  const isMobile = useIsMobile();
  if (p.view === "people") {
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
  if (isMobile) {
    return (
      <DayMode
        groups={p.groups}
        day={p.day}
        onDay={p.onDay}
        selection={p.selection}
        menuFor={p.serviceMenu}
        onOpen={p.onOpenService}
        onOpenOrder={p.onOpenOrder}
        footer={p.dayFooter}
        onSetCrewStatus={p.onSetCrewStatus}
        onAddCrew={p.onAddCrew}
      />
    );
  }
  const byId = new Map(p.groups.flatMap((g) => g.services).map((s) => [s.id, s]));
  // (`hasServices` already counts sub-hire stops, so a stops-only job still gets its timeline.)
  return (
    <Timeline
        groups={p.groups}
        rowFor={(id) => p.serviceRow(byId.get(id)!)}
        columns={p.columns}
        selection={p.selection}
        loadInDay={p.loadInDay}
        loadOutDay={p.loadOutDay}
        onOpenOrder={p.onOpenOrder}
        expansion={p.expansion}
      />
  );
}
