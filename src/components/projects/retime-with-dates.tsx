"use client";
// use-client: a switch + local state (R-8.1.1)

import { useState } from "react";

import { Switch } from "@/components/ui/switch";
import { normalizeDate, wholeMoveDays } from "@/lib/project-form-dates";
import { plural } from "@/lib/list-write-toast";
import type { ProjectFormValues } from "@/lib/validations/project";

/**
 * Edit dates › `Move the services and crew calls with the window` (spec §6b, the
 * prototype's project-window switch, on by default). The offset is the SAME calendar-day
 * delta `shiftWindowWithRental` applies to the window (`wholeMoveDays`); the switch only
 * appears when the edit was a whole move. The move itself is ONE server write
 * (`projectRetimeWrites.retimeNative`) with its own exact Undo; crew mail is never sent.
 */
export function retimeOffset(before: ProjectFormValues, now: ProjectFormValues): number {
  const sides = (v: ProjectFormValues) => ({
    rentalStartDate: normalizeDate(v.rentalStartDate),
    rentalEndDate: normalizeDate(v.rentalEndDate),
    projectStartDate: normalizeDate(v.projectStartDate),
    projectEndDate: normalizeDate(v.projectEndDate),
  });
  return wholeMoveDays(sides(before), sides(now));
}

export function useRetimeChoice(before: ProjectFormValues, now: ProjectFormValues) {
  const [on, setOn] = useState(true);
  const offset = retimeOffset(before, now);
  return { offset, retime: on && offset !== 0, setOn, on };
}

/** `Moved 3 services and 2 crew calls by +2 days` for the toast. */
export function retimeSummary(r: { services: number; calls: number }, offset: number): string {
  const days = `${offset > 0 ? "+" : "−"}${plural(Math.abs(offset), "day")}`;
  return `moved ${plural(r.services, "service")} and ${plural(r.calls, "crew call")} by ${days}`;
}

export function RetimeToggle({ offset, on, onChange }: { offset: number; on: boolean; onChange: (on: boolean) => void }) {
  if (offset === 0) return null;
  return (
    <label className="flex items-center gap-3 text-ui-text">
      <Switch checked={on} onCheckedChange={onChange} aria-label="Move the services and crew calls with the window" />
      <span>
        Move the services and crew calls with the window
        <span className="block text-caption text-muted">
          {offset > 0 ? "Later" : "Earlier"} by {plural(Math.abs(offset), "day")}. Crew are not emailed; each call keeps its status.
        </span>
      </span>
    </label>
  );
}
