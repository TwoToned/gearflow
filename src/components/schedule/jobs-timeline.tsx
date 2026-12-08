"use client";

import * as React from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusWord } from "@/components/ui/status-word";
import { displayDate, isWeekend } from "@/lib/crew-planner";
import { formatDateDayMonth, formatWeekday } from "@/lib/formatters";
import { clientUnderJob } from "@/lib/job-client-line";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { barFor, clashWord, dayFacts, jobFrom, jobHold, jobsWord, jobTo, type Bar as BarShape, type ClashWord, type ScheduleJob, type ScheduleRange } from "@/lib/schedule";
import { intentStyles, getStatusIntent } from "@/lib/status-colors";
import { projectStatusLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";

/**
 * The Jobs timeline (spec §9o.3): rows are jobs in start order, columns days.
 * One bar per job across its rental window; it keeps ONE row however busy the
 * day (no lane cap, no `+n more`), and a square edge means it continues past
 * the range. Held = a quiet raised block with a hairline; pencilled = no fill,
 * a hatched hairline and muted text (it holds nothing). Colour lives only in
 * the status dot-word and in the `clash` / `would clash` word, never on the bar.
 * Week and Month are the same grid with a different number of columns (D83).
 */
const LABEL_PX = 264;
/**
 * The narrowest a day column gets before the board scrolls inside its own frame. Week: 64px, so a week (264 + 7 × 64 =
 * 712) fits the 1024px content area beside the full sidebar; the columns still grow with `1fr` on a wider screen.
 */
const WEEK_COL_PX = 64;
const MONTH_COL_PX = 34;

/** The ticked jobs (always-on checkboxes, shift-click for a range): what the bulk bar acts on. */
export interface JobSelection {
  ids: ReadonlySet<string>;
  onToggle: (id: string, shift: boolean) => void;
  onToggleAll: (on: boolean) => void;
}

interface Props {
  selection: JobSelection;
  jobs: ScheduleJob[];
  range: ScheduleRange;
  today: string;
  onOpenJob: (id: string) => void;
  onOpenDay: (day: string) => void;
  menuFor: (job: ScheduleJob) => ActionMenuSpec;
}

const HATCH = "repeating-linear-gradient(135deg, transparent 0 5px, var(--line-2) 5px 6px)";

function dayCellClass(day: string, today: string): string {
  return cn("min-h-11 border-l border-line", isWeekend(day) && "bg-paper-2/50", day === today && "border-x border-x-ink/40");
}

function Header({ range, today, jobs, onOpenDay, cols, selection }: { range: ScheduleRange; today: string; jobs: ScheduleJob[]; onOpenDay: (d: string) => void; cols: string; selection: JobSelection }) {
  const month = range.zoom === "month";
  const facts = dayFacts(jobs, range.days);
  return (
    <div role="row" className="grid border-b border-line-2" style={{ gridTemplateColumns: cols }}>
      <div className="sticky left-0 z-20 flex items-center gap-2.5 bg-card px-3 py-2 text-caption text-muted">
        <Checkbox
          aria-label="Select every job shown"
          checked={jobs.length > 0 && jobs.every((j) => selection.ids.has(j.id))}
          onCheckedChange={(v) => selection.onToggleAll(v === true)}
        />
        {jobsWord(jobs.length)}
      </div>
      {facts.map((f) => {
        const d = displayDate(f.day);
        return (
          <button
            key={f.day}
            type="button"
            role="columnheader"
            aria-label={`${formatWeekday(d)} ${d.getDate()}, ${jobsWord(f.count)}${f.clash ? ", clash" : ""}`}
            onClick={() => onOpenDay(f.day)}
            className={cn("flex flex-col items-center gap-0.5 py-2 hover:bg-paper-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-red", dayCellClass(f.day, today))}
          >
            <span className="inline-flex items-center gap-1 font-mono text-caption font-medium text-ink">
              {(f.clash || f.wouldClash) && <span aria-hidden="true" className={cn("size-1.5 rounded-full", f.clash ? intentStyles.error.dot : intentStyles.warning.dot)} />}
              {month ? `${formatWeekday(d).slice(0, 1)} ${d.getDate()}` : `${formatWeekday(d)} ${d.getDate()}`}
            </span>
            {!month && <span className="font-mono text-caption text-muted">{f.count > 0 ? jobsWord(f.count) : ""}</span>}
          </button>
        );
      })}
    </div>
  );
}

function barClass(bar: BarShape, pencilled: boolean): string {
  return cn(
    "z-10 my-1 flex min-w-0 items-center gap-1.5 overflow-hidden border px-2 text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red",
    pencilled ? "border-dashed border-line-2 text-muted" : "border-line-2 bg-elev text-ink",
    bar.capStart ? "rounded-l-[7px]" : "rounded-l-none border-l-0",
    bar.capEnd ? "rounded-r-[7px]" : "rounded-r-none border-r-0",
  );
}

/** The bar's words: the number at Month (a dot before it for a clash); the date range and clash word at Week. */
function BarText({ job, word, month }: { job: ScheduleJob; word: ClashWord | null; month: boolean }) {
  if (month) {
    return (
      <>
        {word && <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", intentStyles[word.intent].dot)} />}
        <span className="font-mono">{job.projectNumber}</span>
      </>
    );
  }
  // The name is already in the label column, so a Week bar prints the job's date range (`12 – 14 Nov`) instead.
  const from = jobFrom(job);
  const to = jobTo(job);
  const range = from === to ? formatDateDayMonth(displayDate(from)) : `${formatDateDayMonth(displayDate(from))} – ${formatDateDayMonth(displayDate(to))}`;
  // A one-day bar is one column wide: its date is the column's own head, and squeezed beside a clash word it printed
  // `12 …`. The clash word wins; the date is dropped.
  const showRange = !(word && from === to);
  return (
    <>
      {showRange && <span className="truncate font-mono">{range}</span>}
      {/* Alone in a narrow bar the word ellipsises (`would cl…`, the full word in the tooltip) rather than being clipped
          mid-letter; beside a range the range gives way first. */}
      {word && (
        <span
          title={showRange ? undefined : word.label}
          className={cn(showRange ? "shrink-0 whitespace-nowrap" : "min-w-0 truncate", "font-medium", intentStyles[word.intent].text)}
        >
          {word.label}
        </span>
      )}
    </>
  );
}

function Bar({ job, range, onOpen }: { job: ScheduleJob; range: ScheduleRange; onOpen: () => void }) {
  const bar = barFor(job, range.days);
  if (!bar) return null;
  const word = clashWord(job);
  const pencilled = jobHold(job) === "pencilled";
  return (
    <button
      type="button"
      title={`${job.projectNumber} ${job.name}${word ? ` · ${word.label}` : ""}`}
      aria-label={`${job.projectNumber} ${job.name}`}
      onClick={onOpen}
      data-pencilled={pencilled ? "true" : undefined}
      className={barClass(bar, pencilled)}
      style={{ gridColumn: `${bar.col + 2} / span ${bar.span}`, gridRow: 1, backgroundImage: pencilled ? HATCH : undefined }}
    >
      <BarText job={job} word={word} month={range.zoom === "month"} />
    </button>
  );
}

function Label({ job, onOpen, menu, ticked, onTick }: { job: ScheduleJob; onOpen: () => void; menu: ActionMenuSpec; ticked: boolean; onTick: (shift: boolean) => void }) {
  const pencilled = jobHold(job) === "pencilled";
  const client = clientUnderJob(job.name, job.clientName);
  return (
    <div className="sticky left-0 z-20 flex items-center gap-1 bg-card pl-3 pr-1" style={{ gridRow: 1, gridColumn: 1 }}>
      <Checkbox aria-label={`Select ${job.projectNumber}`} className="mr-1.5 min-h-6 min-w-6 [&>span]:size-3.5 [&>span]:rounded-[4px]" checked={ticked} onClick={(e) => onTick(e.shiftKey)} />
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
        <span className="flex min-w-0 items-center gap-1.5 text-ui-text text-ink">
          <span className="shrink-0 whitespace-nowrap font-mono font-medium">{job.projectNumber}</span>
          <span className="truncate">{job.name}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted">
          {client && <span className="truncate" title={client}>{client}</span>}
          <StatusWord status={{ label: projectStatusLabels[job.status] ?? job.status, intent: getStatusIntent("project", job.status) }} />
          {pencilled && <span className="shrink-0 whitespace-nowrap">· pencilled</span>}
        </span>
      </button>
      <ActionMenu spec={menu} label={`${job.projectNumber} actions`} />
    </div>
  );
}

export function JobsTimeline({ jobs, range, today, onOpenJob, onOpenDay, menuFor, selection }: Props) {
  const col = range.zoom === "month" ? MONTH_COL_PX : WEEK_COL_PX;
  const cols = `${LABEL_PX}px repeat(${range.days.length}, minmax(${col}px, 1fr))`;
  return (
    <div className="overflow-x-auto rounded-[var(--r-lg)] border border-line-2 bg-card" data-testid="schedule-timeline">
      <div role="table" aria-label="Jobs by day" style={{ minWidth: LABEL_PX + range.days.length * col }}>
        <Header range={range} today={today} jobs={jobs} onOpenDay={onOpenDay} cols={cols} selection={selection} />
        {jobs.map((job) => (
          <div key={job.id} role="row" className="grid border-b border-line last:border-b-0" style={{ gridTemplateColumns: cols }}>
            <Label job={job} onOpen={() => onOpenJob(job.id)} menu={menuFor(job)} ticked={selection.ids.has(job.id)} onTick={(shift) => selection.onToggle(job.id, shift)} />
            {range.days.map((d, i) => (
              <div key={d} role="cell" aria-hidden="true" className={dayCellClass(d, today)} style={{ gridRow: 1, gridColumn: i + 2 }} />
            ))}
            <Bar job={job} range={range} onOpen={() => onOpenJob(job.id)} />
          </div>
        ))}
      </div>
    </div>
  );
}
