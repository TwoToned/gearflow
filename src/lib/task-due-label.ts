import { displayDate } from "@/lib/crew-planner";
import { formatWeekdayDayMonth } from "@/lib/formatters";
import { jobDayTag, type JobDays } from "@/lib/task-job-days";

/**
 * A task's due date as the row prints it (spec §8c): `Today`, `Tomorrow`, else
 * `Fri 7 Nov`, then ` · overdue` when it is (the ONE overdue rule is
 * `convex/lib/taskDue.ts`; this only words it) or, when it is not overdue and the day is
 * one of the job's own days, ` · load in` / ` · show day` / ` · load out`. `dueDate` is
 * stored as UTC midnight of the typed day, so its calendar day is the first ten characters.
 * `todayKey` / `tomorrowKey` are the ORG's today and tomorrow (`dueShortcutDate`);
 * when they are not known yet nothing reads as Today or Tomorrow.
 */
export function taskDueLabel(
  dueDate: string,
  overdue: boolean,
  keys?: { today: string | null; tomorrow: string | null },
  jobDays?: JobDays,
): string {
  const day = dueDate.slice(0, 10);
  const word = day === keys?.today ? "Today" : day === keys?.tomorrow ? "Tomorrow" : formatWeekdayDayMonth(displayDate(day));
  if (overdue) return `${word} · overdue`;
  const tag = jobDayTag(day, jobDays);
  return tag ? `${word} · ${tag}` : word;
}
