"use client";

import * as React from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusWord } from "@/components/ui/status-word";
import { useIsMobile } from "@/hooks/use-mobile";
import { displayDate, keyOfMs } from "@/lib/crew-planner";
import { formatDateDayMonth, formatWeekdayDayMonth } from "@/lib/formatters";
import { clientUnderJob } from "@/lib/job-client-line";
import { clashWord, jobFrom, jobHold, jobsOnDay, jobsWord, jobTo, type ScheduleJob } from "@/lib/schedule";
import { intentStyles, getStatusIntent } from "@/lib/status-colors";
import { moveSkipReason } from "@/lib/schedule-move";
import { projectStatusLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";
import { useFormatters } from "@/components/providers/format-provider";
import type { JobSheetFacts } from "./use-schedule-extras";

/**
 * The Schedule's two side sheets (spec §9o.3): the JOB sheet (a bar or label
 * opens it) and the DAY sheet (a day header opens it). A bottom sheet on a
 * phone. Both are driven by the URL (`?job=`, `?day=`) and read the LIVE data
 * every render, so a job that left the range closes its sheet.
 */
export const jobHref = (id: string, tab?: string) => `/projects/${id}${tab ? `?tab=${tab}` : ""}`;

const span = (from: string, to: string): string =>
  from === to ? formatDateDayMonth(displayDate(from)) : `${formatDateDayMonth(displayDate(from))} – ${formatDateDayMonth(displayDate(to))}`;

function statusOf(j: ScheduleJob) {
  return { label: projectStatusLabels[j.status] ?? j.status, intent: getStatusIntent("project", j.status) };
}

function holdSentence(j: ScheduleJob): string {
  const h = jobHold(j);
  if (h === "held") return "holds its gear";
  if (h === "pencilled") return "pencilled · holds nothing";
  return "finished · holds nothing";
}

function gearLine(j: ScheduleJob): string {
  if (j.lineCount == null || j.unitCount == null || j.modelCount == null) return "Not read";
  const models = `${j.modelCount} ${j.modelCount === 1 ? "model" : "models"}`;
  const units = `${j.unitCount} ${j.unitCount === 1 ? "unit" : "units"}`;
  const lines = `${j.lineCount} ${j.lineCount === 1 ? "line" : "lines"}`;
  return `${models} · ${units} · ${lines}`;
}

/** A clash row opens the model-day sheet of its first day in view (`onOpenClash(modelId, startMs)`); absent handler = plain text. */
function ClashList({ title, rows, onOpenClash }: { title: string; rows: ScheduleJob["clashes"]; onOpenClash?: ClashOpener }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-caption font-medium uppercase tracking-wide text-muted">
        {title} <span className="font-mono normal-case">{rows.length}</span>
      </h3>
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((r) => {
          const word = r.layer === "hard" ? "short" : "would be short";
          const others = r.with.map((w) => w.projectNumber).join(", ");
          const text = (
            <>
              <span className={cn("font-medium", r.layer === "hard" ? intentStyles.error.text : intentStyles.warning.text)}>
                {word} {r.short}
              </span>
              {" · "}
              {r.modelName}
              {others && ` · with ${others}`}
              {" · "}
              <span className="text-muted">{span(keyOfMs(r.startMs), keyOfMs(r.endMs))}</span>
            </>
          );
          return (
            <li key={`${r.modelId}-${r.startMs}-${r.layer}`}>
              {onOpenClash ? (
                <button
                  type="button"
                  onClick={() => onOpenClash(r.modelId, r.startMs)}
                  className="min-h-11 w-full py-2 text-left text-ui-text text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
                >
                  {text}
                </button>
              ) : (
                <p className="py-2 text-ui-text text-ink">{text}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Hard shortfalls first (`Clashes`), then the pencilled ones as their own section (`Would clash if confirmed`). */
function ClashRows({ job, onOpenClash }: { job: ScheduleJob; onOpenClash?: ClashOpener }) {
  if (job.clash === "unknown") {
    return (
      <p className="text-ui-text text-muted">
        Not checked. This job&apos;s gear is more than the Schedule reads at once, so a clash can&apos;t be ruled out. Open the job to see it.
      </p>
    );
  }
  return (
    <>
      <ClashList title="Clashes" rows={job.clashes.filter((r) => r.layer === "hard")} onOpenClash={onOpenClash} />
      <ClashList title="Would clash if confirmed" rows={job.clashes.filter((r) => r.layer === "pencilled")} onOpenClash={onOpenClash} />
    </>
  );
}

type ClashOpener = (modelId: string, startMs: number) => void;

/** `Wed 12 Nov – Fri 14 Nov · 3 days` (the job's rental days, both ends in the org's date format). */
function whenLine(job: ScheduleJob): string {
  const from = jobFrom(job);
  const to = jobTo(job);
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const range = from === to ? formatWeekdayDayMonth(displayDate(from)) : `${formatWeekdayDayMonth(displayDate(from))} – ${formatWeekdayDayMonth(displayDate(to))}`;
  return `${range} · ${days} ${days === 1 ? "day" : "days"}`;
}

function Facts({ job, pmName, facts }: { job: ScheduleJob; pmName: string | undefined; facts?: JobSheetFacts }) {
  const { formatCurrency } = useFormatters();
  return (
    <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2 text-ui-text">
      <dt className="text-muted">When</dt>
      <dd className="text-ink">{whenLine(job)}</dd>
      {facts?.truck && (
        <>
          <dt className="text-muted">Truck</dt>
          <dd className="font-mono text-ink">{facts.truck}</dd>
        </>
      )}
      {job.clientName && (
        <>
          <dt className="text-muted">Client</dt>
          <dd className="text-ink">
            {job.clientName}
            {facts?.contact && <span className="text-muted"> · {facts.contact}</span>}
          </dd>
        </>
      )}
      {pmName && (
        <>
          <dt className="text-muted">PM</dt>
          <dd className="text-ink">{pmName}</dd>
        </>
      )}
      {/* Absent (never $0) for a caller below the job-cost line; an unquoted job has no value to show. */}
      {facts?.value && (
        <>
          <dt className="text-muted">Value</dt>
          <dd className="font-mono text-ink">{formatCurrency(facts.value.total)}</dd>
        </>
      )}
      <dt className="text-muted">Gear</dt>
      <dd className="text-ink">{gearLine(job)}</dd>
    </dl>
  );
}

function useSheetSide(): "bottom" | "right" {
  return useIsMobile() ? "bottom" : "right";
}

/** The sheet's two verbs, run through the page's gates: absent when they do not apply (not Quoted, locked dates, or no `project:update`). */
export interface JobSheetVerbs {
  confirm?: (job: ScheduleJob) => void;
  moveDates?: (job: ScheduleJob) => void;
}

/** `Dates are locked while the gear is out.`: said in words for everyone, not only the people who could have moved them. */
function LockedDates({ job }: { job: ScheduleJob }) {
  const why = moveSkipReason(job);
  return why ? <p className="text-ui-text text-muted">{why}</p> : null;
}

export function JobSheet({
  job,
  facts,
  pmName,
  onClose,
  verbs,
  onOpenClash,
}: {
  job: ScheduleJob | null;
  /** Truck, client contact and value (the opened job's point read); absent while it loads or for a role without them. */
  facts?: JobSheetFacts;
  pmName: string | undefined;
  onClose: () => void;
  verbs?: JobSheetVerbs;
  onOpenClash?: ClashOpener;
}) {
  const side = useSheetSide();
  const word = job ? clashWord(job) : null;
  return (
    <Sheet open={!!job} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={side} className="overflow-y-auto sm:max-w-md">
        {job && (
          <div className="flex flex-col gap-5 p-1">
            <SheetHeader>
              <SheetTitle>
                <span className="font-mono">{job.projectNumber}</span> {job.name}
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-2">
                <StatusWord status={statusOf(job)} />
                <span>{holdSentence(job)}</span>
                {word && job.clash !== "unknown" && <span className={cn("font-medium", intentStyles[word.intent].text)}>{word.label}</span>}
              </SheetDescription>
            </SheetHeader>
            <Facts job={job} pmName={pmName} facts={facts} />
            <ClashRows job={job} onOpenClash={onOpenClash} />
            <LockedDates job={job} />
            <SheetFooter className="flex-col gap-2 sm:flex-col">
              <Button asChild>
                <Link href={jobHref(job.id)}>Open job</Link>
              </Button>
              <Button asChild variant="line">
                <Link href={jobHref(job.id, "equipment")}>Equipment ›</Link>
              </Button>
              <Button asChild variant="line">
                <Link href={jobHref(job.id, "logistics")}>Logistics ›</Link>
              </Button>
              {verbs?.confirm && (
                <Button type="button" variant="line" onClick={() => verbs.confirm!(job)}>
                  Confirm…
                </Button>
              )}
              {verbs?.moveDates && (
                <Button type="button" variant="line" onClick={() => verbs.moveDates!(job)}>
                  Move dates…
                </Button>
              )}
            </SheetFooter>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

export interface ShortModel {
  modelId: string;
  name: string;
  short: number;
}

export function DaySheet({
  day,
  jobs,
  shortModels,
  onOpenJob,
  onOpenModel,
  onClose,
}: {
  day: string | null;
  jobs: ScheduleJob[];
  /** Every model short that day (from the Gear read); absent while it loads. Each opens its model-day sheet. */
  shortModels?: ShortModel[];
  onOpenJob: (id: string) => void;
  onOpenModel?: (modelId: string, day: string) => void;
  onClose: () => void;
}) {
  const side = useSheetSide();
  const on = day ? jobsOnDay(jobs, day) : [];
  return (
    <Sheet open={!!day} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={side} className="overflow-y-auto sm:max-w-md">
        {day && (
          <div className="flex flex-col gap-5 p-1">
            <SheetHeader>
              <SheetTitle>{formatWeekdayDayMonth(displayDate(day))}</SheetTitle>
              <SheetDescription>{on.length === 0 ? "Nothing booked this day." : jobsWord(on.length)}</SheetDescription>
            </SheetHeader>
            <ul className="flex flex-col divide-y divide-line">
              {on.map((j) => {
                const w = clashWord(j);
                return (
                  <li key={j.id}>
                    <button type="button" onClick={() => onOpenJob(j.id)} className="flex min-h-11 w-full flex-col gap-0.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
                      <span className="flex items-center gap-2 text-ui-text text-ink">
                        <span className="font-mono font-medium">{j.projectNumber}</span>
                        <span className="truncate">{j.name}</span>
                        {w && <span className={cn("shrink-0 text-caption font-medium", intentStyles[w.intent].text)}>{w.label}</span>}
                      </span>
                      <span className="flex items-center gap-2 text-caption text-muted">
                        {clientUnderJob(j.name, j.clientName) && <span className="truncate">{clientUnderJob(j.name, j.clientName)}</span>}
                        <StatusWord status={statusOf(j)} />
                        <span>{span(jobFrom(j), jobTo(j))}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {shortModels && shortModels.length > 0 && onOpenModel && (
              <section aria-label="Short" className="flex flex-col gap-2">
                <h3 className="text-caption font-medium uppercase tracking-wide text-muted">
                  Short <span className="font-mono normal-case">{shortModels.length}</span>
                </h3>
                <ul className="flex flex-col divide-y divide-line">
                  {shortModels.map((m) => (
                    <li key={m.modelId}>
                      <button
                        type="button"
                        onClick={() => onOpenModel(m.modelId, day!)}
                        className="flex min-h-11 w-full items-center gap-2 py-2 text-left text-ui-text text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
                      >
                        <span className="min-w-0 flex-1 truncate">{m.name}</span>
                        <span className={cn("shrink-0 font-medium", intentStyles.error.text)}>short {m.short}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
