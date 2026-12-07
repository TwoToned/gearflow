"use client";

/**
 * The Logistics toolbar (the redesign, 2026-12): the two views as WORDS (`Timeline`,
 * `Crew n`), the derived needs line (`3 short of crew · 4 to offer`, which filters to
 * Needs crew), then the caller's trailing controls (search, ⋯, `+ Add`). The lanes are a
 * `Filter ▾` menu now, not a second row of words, so the line never wraps on a laptop.
 * Phone: the same words scroll sideways.
 */
import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LANES, LANE_LABELS, type Lane } from "@/lib/logistics-model";
import { cn } from "@/lib/utils";

export type LogisticsView = "timeline" | "people";

function Word({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-9 shrink-0 items-center whitespace-nowrap px-1 text-ui-text outline-none focus-visible:ring-2 focus-visible:ring-red",
        active ? "font-medium text-ink underline decoration-red decoration-2 underline-offset-[6px]" : "text-muted hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

/** `Filter ▾` (`Filter: Transport ▾` while one is on): the old lanes as one menu. */
export function LaneFilter({ lane, onLane }: { lane: Lane; onLane: (l: Lane) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="line" size="sm" className="whitespace-nowrap">
          {lane === "all" ? "Filter" : `Filter: ${LANE_LABELS[lane]}`}
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={lane} onValueChange={(v) => onLane(v as Lane)}>
          {LANES.map((l) => (
            <DropdownMenuRadioItem key={l} value={l}>{LANE_LABELS[l]}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LaneBar({
  view, onView, crewCount, onNeeds, needs, trailing,
}: {
  view: LogisticsView;
  onView: (v: LogisticsView) => void;
  /** Calls on the job, printed after `Crew`. */
  crewCount: number;
  /** The needs line filters the timeline to Needs crew. */
  onNeeds: () => void;
  needs: string;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line pb-1">
      <div role="group" aria-label="View" className="flex items-center gap-3">
        <Word active={view === "timeline"} onClick={() => onView("timeline")}>Timeline</Word>
        <Word active={view === "people"} onClick={() => onView("people")}>
          Crew<span className="t-mono ml-1.5 text-caption text-muted">{crewCount}</span>
        </Word>
      </div>
      {needs ? (
        <button type="button" onClick={onNeeds} className="whitespace-nowrap text-caption font-medium text-t-out hover:underline">
          {needs}
        </button>
      ) : (
        <span className="text-caption text-ok">Crew sorted</span>
      )}
      <div className="ml-auto flex items-center gap-2">{trailing}</div>
    </div>
  );
}
