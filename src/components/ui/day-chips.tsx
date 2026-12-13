"use client";

import { cn } from "@/lib/utils";

export interface DayChip {
  key: string;
  /** `Mon 14`. */
  label: string;
  /** The day's one fact (`2 open`, `clash`, `3 short`); blank when there is nothing to say. */
  word?: string;
  /** The word's intent colour class (e.g. `intentStyles.error.text`); muted when absent. */
  wordClassName?: string;
}

/**
 * The phone's week-of-days strip (the Schedule's Jobs and Gear views, the crew planner): one chip per day, the
 * chosen one outlined. ONE look for every surface that picks a day on a phone, so the three no longer drift.
 */
export function DayChips({ days, value, onChange, label = "Days" }: { days: DayChip[]; value: string; onChange: (key: string) => void; label?: string }) {
  return (
    <div role="tablist" aria-label={label} className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
      {days.map((d) => {
        const on = d.key === value;
        return (
          <button
            key={d.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(d.key)}
            className={cn(
              "flex min-h-11 min-w-16 shrink-0 flex-col items-center justify-center rounded-[var(--r)] border px-3 leading-tight",
              on ? "border-ink bg-paper-2 text-ink" : "border-line-2 text-muted",
            )}
          >
            <span className="text-caption font-semibold">{d.label}</span>
            {/* A blank word keeps its line so every chip is the same height. */}
            <span className={cn("text-micro tabular-nums", d.word ? (d.wordClassName ?? "text-muted") : "")}>{d.word || " "}</span>
          </button>
        );
      })}
    </div>
  );
}
