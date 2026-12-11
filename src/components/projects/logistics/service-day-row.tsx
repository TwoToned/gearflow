"use client";

/**
 * One service inside its day card (Logistics A, 2026-12). Desktop is one line on a fixed grid:
 * When (mono) · the name with its muted sub-line · who is on it · the money · the status word (a
 * menu) · ⋯. The select box appears on hover or once anything is ticked (the bulk bar acts on
 * ticks). Phone stacks it (the playbook's row rule): name and start time, then who and the status.
 * Tapping the row opens the service sheet; the people cell folds the crew open (`CrewPanel`).
 */
import type { ReactNode } from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { whenText, type LogisticsService, type ServiceStatus } from "@/lib/logistics-model";
import type { ActionMenuSpec, RowSelection } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";
import { CrewPanel, type CrewPanelDeps } from "./crew-panel";
import { directionsHref, isAway, serviceSubLine, startText } from "./day-card-model";
import { MoneyCell, PeopleCell, ServiceStatusMenu } from "./service-cells";

/** Desktop columns: select · When · Service · People · Money · Status · ⋯ (the mockup's 120 / 1.4fr / 1.3fr / 80 / 96 / 28). */
export const DAY_ROW_GRID =
  "grid grid-cols-[18px_120px_minmax(0,1.4fr)_minmax(0,1.3fr)_minmax(80px,auto)_112px_32px] items-center gap-x-4";

export interface ServiceRowDeps {
  /** The job's venue address: a service there prints no `at …` (the headline names the venue once). */
  venueAddress: string;
  showCost: boolean;
  /** Desktop only: the bulk bar's ticks. */
  selection?: RowSelection;
  isOpen: (id: string) => boolean;
  onToggle: (id: string) => void;
  menuFor: (s: LogisticsService) => ActionMenuSpec | undefined;
  onOpen: (s: LogisticsService) => void;
  /** Absent = the caller cannot change a service's status: the word is plain. */
  onSetStatus?: (s: LogisticsService, status: ServiceStatus) => void;
  crew: CrewPanelDeps;
}

/** A click on the row's own surface opens the sheet; one on a control inside it does not. */
function openUnlessControl(e: React.MouseEvent, open: () => void) {
  if (!(e.target as HTMLElement).closest("button, a, input, [role='checkbox'], [role='menu'], [data-no-open]")) open();
}

/** The muted sub-line with a `Directions` link when the service is away from the venue and has coordinates. */
function SubLine({ s, venueAddress }: { s: LogisticsService; venueAddress: string }) {
  const text = serviceSubLine(s, venueAddress);
  const directions = isAway(s, venueAddress) ? directionsHref(s) : null;
  if (!text && !directions) return null;
  return (
    <div className="flex min-w-0 items-baseline gap-2 text-caption text-muted">
      <span className="truncate">{text}</span>
      {directions && (
        <a href={directions} target="_blank" rel="noopener noreferrer" className="shrink-0 text-link hover:underline">
          Directions
        </a>
      )}
    </div>
  );
}

function SelectBox({ s, selection }: { s: LogisticsService; selection?: RowSelection }) {
  if (!selection) return <span aria-hidden="true" />;
  return (
    <Checkbox
      aria-label={"Select " + s.title}
      checked={selection.isSelected(s.id)}
      onClick={(e) => {
        e.preventDefault();
        selection.toggle(s.id, { shift: e.shiftKey });
      }}
      className={cn(
        "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
        (selection.count > 0 || selection.isSelected(s.id)) && "opacity-100",
      )}
    />
  );
}

function RowMenu({ s, menu }: { s: LogisticsService; menu?: ActionMenuSpec }) {
  return menu ? <ActionMenu spec={menu} label={s.title + " actions"} /> : <span aria-hidden="true" />;
}

export function ServiceDayRow({ s, d }: { s: LogisticsService; d: ServiceRowDeps }) {
  const open = d.isOpen(s.id);
  const cancelled = s.status === "CANCELLED";
  return (
    <div data-row-id={s.id} className="group border-t border-line">
      <div
        onClick={(e) => openUnlessControl(e, () => d.onOpen(s))}
        className={cn(DAY_ROW_GRID, "cursor-pointer px-5 py-2.5 hover:bg-elev/40", d.selection?.isSelected(s.id) && "bg-select")}
      >
        <SelectBox s={s} selection={d.selection} />
        <span className="t-mono whitespace-nowrap text-ui-text text-ink-2">{whenText(s)}</span>
        <div className="min-w-0">
          <div className={cn("truncate text-ui-text font-semibold", cancelled ? "text-muted line-through" : "text-ink")}>{s.title}</div>
          <SubLine s={s} venueAddress={d.venueAddress} />
        </div>
        <PeopleCell s={s} open={open} onToggle={() => d.onToggle(s.id)} />
        <MoneyCell s={s} showCost={d.showCost} />
        <ServiceStatusMenu s={s} onSetStatus={d.onSetStatus ? (st) => d.onSetStatus!(s, st) : undefined} />
        <RowMenu s={s} menu={d.menuFor(s)} />
      </div>
      {open && <CrewPanel s={s} d={d.crew} className="py-2 pl-[174px] pr-5" />}
    </div>
  );
}

/** Phone: the where-line and Directions fold into the crew panel (the row keeps name, time, who, status; the day head carries the money). */
function PhoneDetail({ s, d }: { s: LogisticsService; d: ServiceRowDeps }): ReactNode {
  const text = serviceSubLine(s, d.venueAddress);
  const directions = directionsHref(s);
  if (!text && !directions) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 py-1 text-caption text-muted">
      {text && <span>{text}</span>}
      {directions && (
        <a href={directions} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center text-link">
          Directions
        </a>
      )}
    </div>
  );
}

export function ServicePhoneRow({ s, d }: { s: LogisticsService; d: ServiceRowDeps }) {
  const open = d.isOpen(s.id);
  return (
    <div data-row-id={s.id} className="border-t border-line">
      <div
        onClick={(e) => openUnlessControl(e, () => d.onOpen(s))}
        className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-0.5 px-4 py-2.5"
      >
        <span className={cn("truncate text-ui-text font-semibold", s.status === "CANCELLED" ? "text-muted line-through" : "text-ink")}>{s.title}</span>
        <span className="flex items-center justify-end gap-1">
          <span className="t-mono text-caption text-ink-2">{startText(s)}</span>
          <RowMenu s={s} menu={d.menuFor(s)} />
        </span>
        <PeopleCell s={s} open={open} onToggle={() => d.onToggle(s.id)} className="text-caption" />
        <span className="flex justify-end">
          <ServiceStatusMenu s={s} onSetStatus={d.onSetStatus ? (st) => d.onSetStatus!(s, st) : undefined} />
        </span>
      </div>
      {open && <CrewPanel s={s} d={d.crew} detail={<PhoneDetail s={s} d={d} />} className="px-3.5 py-2" />}
    </div>
  );
}
