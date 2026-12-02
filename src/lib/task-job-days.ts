import { fromDateStr, toDateStr } from "@/lib/project-form-dates";
import { dueShortcutDate } from "@/lib/project-task-groups";

/**
 * The job's own days as a task's due menu offers them (spec §8c): `Load in`, `Show day`,
 * `Load out`. DERIVED from the project window and rental dates, never stored (R-3.1):
 * load in / load out are the window's two ends (`projectStart ?? rentalStart`,
 * `projectEnd ?? rentalEnd`, the same coalesce `getProjectWindow` reads) and the show day is
 * the first rental day. A day that is already an earlier job day is not offered twice, so a
 * one-day job offers `Load in` alone.
 */
export interface JobDays {
  loadIn?: string;
  show?: string;
  loadOut?: string;
}

export type JobDayKey = keyof JobDays;

export const JOB_DAY_LABEL: Record<JobDayKey, string> = { loadIn: "Load in", show: "Show day", loadOut: "Load out" };

interface JobDaySource {
  projectStartDate?: unknown;
  projectEndDate?: unknown;
  rentalStartDate?: unknown;
  rentalEndDate?: unknown;
}

/**
 * A stored date as its calendar day. Stored dates are UTC midnight of the typed day
 * (the same convention a task's `dueDate` uses), so a number or Date reads in UTC; a
 * `yyyy-MM-dd` string is already the day.
 */
const day = (v: unknown): string | undefined => {
  if (typeof v === "number" || v instanceof Date) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
  }
  const d = fromDateStr(v);
  return d ? toDateStr(d) : undefined;
};

export function jobDaysFromProject(p: JobDaySource): JobDays {
  const loadIn = day(p.projectStartDate) ?? day(p.rentalStartDate);
  const loadOut = day(p.projectEndDate) ?? day(p.rentalEndDate);
  const show = day(p.rentalStartDate);
  return {
    loadIn,
    show: show && show !== loadIn ? show : undefined,
    loadOut: loadOut && loadOut !== loadIn && loadOut !== show ? loadOut : undefined,
  };
}

/** The job days that exist, in menu order. */
export function jobDayEntries(jobDays: JobDays | undefined): { key: JobDayKey; label: string; date: string }[] {
  if (!jobDays) return [];
  return (["loadIn", "show", "loadOut"] as const).flatMap((key) => (jobDays[key] ? [{ key, label: JOB_DAY_LABEL[key], date: jobDays[key] }] : []));
}

/** `load in` / `show day` / `load out` when `dueDay` (yyyy-MM-dd) is a job day, else null. */
export function jobDayTag(dueDay: string, jobDays: JobDays | undefined): string | null {
  const hit = jobDayEntries(jobDays).find((e) => e.date === dueDay);
  return hit ? hit.label.toLowerCase() : null;
}

/** What a due choice resolves to: a yyyy-MM-dd day, `null` = clear, `undefined` = `pick` (the caller asks for a date). */
export type DueChoice = "today" | "tomorrow" | "nextWeek" | "clear" | "loadIn" | "show" | "loadOut" | "pick";

export function dueChoiceDate(when: DueChoice, ctx: { now: number; timezone: string | undefined; jobDays?: JobDays }): string | null | undefined {
  if (when === "pick") return undefined;
  if (when === "loadIn" || when === "show" || when === "loadOut") return ctx.jobDays?.[when] ?? null;
  return dueShortcutDate(when, ctx.now, ctx.timezone);
}
