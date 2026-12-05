"use client";

import * as React from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import type { GearSelection } from "./use-gear-bulk";
import { displayDate, keyOfMs } from "@/lib/crew-planner";
import { formatWeekday } from "@/lib/formatters";
import { cellWord, shortOnDay, type GearData, type GearRow } from "@/lib/schedule-gear";
import { intentStyles } from "@/lib/status-colors";
import { cn } from "@/lib/utils";

/**
 * The Gear view on a phone (spec §9o.6): day chips for the week (`Wed 12 · 1 short`
 * red), then the models for ONE day as cards (`short 2` or `9 free`); a card
 * opens the model-day sheet. Zoom and the grid are hidden.
 */
interface Props {
  data: GearData;
  rows: GearRow[];
  day: string;
  onDay: (day: string) => void;
  onOpenCell: (modelId: string, day: string) => void;
  selection: GearSelection;
  menuFor: (row: GearRow) => ActionMenuSpec;
}

function Chips({ data, rows, day, onDay }: Pick<Props, "data" | "rows" | "day" | "onDay">) {
  return (
    <div role="tablist" aria-label="Days" className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
      {data.dayStarts.map((ms, i) => {
        const key = keyOfMs(ms);
        const d = displayDate(key);
        const short = shortOnDay(rows, i);
        const on = key === day;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onDay(key)}
            className={cn("flex min-h-11 shrink-0 flex-col items-center justify-center rounded-[var(--r)] border px-3 text-caption", on ? "border-ink text-ink" : "border-line-2 text-muted")}
          >
            <span className="font-medium">{`${formatWeekday(d)} ${d.getDate()}`}</span>
            <span className={cn("font-mono", short > 0 ? intentStyles.error.text : "")}>{short > 0 ? `${short} short` : ""}</span>
          </button>
        );
      })}
    </div>
  );
}

/** `short 2`, or `9 free`; a cell that was not checked says so. */
function phoneWord(row: GearRow, i: number): { text: string; className: string } {
  const w = cellWord(row.cells[i]);
  if (w.kind === "unknown") return { text: "not checked", className: "text-muted" };
  const tone = w.intent ? intentStyles[w.intent].text : "text-ink";
  return { text: w.kind === "short" ? w.text : `${w.text} free${w.sub ? ` · ${w.sub}` : ""}`, className: tone };
}

/** `12 owned · held 3 · pencilled −2` for the day (§9o.6); a cell that was not checked shows only the stock. */
function stockLine(r: GearRow, i: number): string {
  if (r.unknown) return "stock not read";
  const c = r.cells[i];
  const parts = [`${r.owned} owned`];
  if (r.inService > 0) parts.push(`${r.inService} in service`);
  if (c && !c.unknown) {
    parts.push(`held ${c.held}`);
    if (c.atRisk > 0) parts.push(`pencilled −${c.atRisk}`);
  }
  return parts.join(" · ");
}

export function PhoneGear({ data, rows, day, onDay, onOpenCell, selection, menuFor }: Props) {
  const i = Math.max(0, data.dayStarts.findIndex((ms) => keyOfMs(ms) === day));
  return (
    <div className="flex flex-col gap-3">
      <Chips data={data} rows={rows} day={day} onDay={onDay} />
      <ul className="flex flex-col gap-2" aria-label={`Gear on ${day}`}>
        {rows.map((r) => {
          const w = phoneWord(r, i);
          return (
            <li key={r.modelId} className="flex items-center gap-1 rounded-[var(--r)] border border-line-2 bg-card pl-2 pr-1">
              <Checkbox aria-label={`Select ${r.name}`} checked={selection.ids.has(r.modelId)} onClick={(e) => selection.onToggle(r.modelId, e.shiftKey)} />
              <button
                type="button"
                onClick={() => onOpenCell(r.modelId, day)}
                className="flex min-h-[60px] min-w-0 flex-1 items-center justify-between gap-3 px-2 text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate text-ui-text text-ink">{r.name}</span>
                  <span className="block truncate text-caption text-muted">{stockLine(r, i)}</span>
                </span>
                <span className={cn("shrink-0 font-mono text-ui-text font-medium", w.className)}>{w.text}</span>
              </button>
              <ActionMenu spec={menuFor(r)} label={`${r.name} actions`} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
