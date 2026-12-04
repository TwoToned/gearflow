/**
 * The job page's tabs (`/projects/[id]`): the keys a `?tab=` deep link can name,
 * the aliases old links use, and the labels with their counts (spec §6b, §10).
 *
 * `VALID_TABS` used to be a local constant in the page. It lives here now, so the
 * deep-link rule is unit-tested and the tab owners (Phase 8's Packing and
 * Versions) feed their counts without editing the page. A key is only
 * *available* when the page supplies a panel for it, so a template, which has
 * no Packing, Finance or Versions, can never land on an empty tab.
 */
import type { TabStripItem } from "@/components/ui/tab-strip";
import { MODULE_NAMES } from "@/lib/vocabulary";

/** In strip order. `labour` is the Logistics tab (the value is kept so old links work). */
export const JOB_TAB_KEYS = [
  "overview", "equipment", "packing", "labour", "finance", "tasks", "versions",
] as const;
export type JobTabKey = (typeof JOB_TAB_KEYS)[number];

/**
 * Old `?tab=` values that still land: the Work-layer rename, the Logistics word,
 * and (UX Phase 10) Notes and Files, which merged into the one `Tasks & notes`
 * tab. `notes` / `files` also name the SECTION to land on (`jobTabSection`).
 */
const JOB_TAB_ALIASES: Readonly<Record<string, JobTabKey>> = {
  work: "tasks",
  logistics: "labour",
  notes: "tasks",
  files: "tasks",
  discussion: "tasks",
};

/** The section of the merged tab a `?tab=` value names, if it names one. */
export type TasksNotesSection = "tasks" | "notes" | "files" | "discussion";
/** Where a link can send the job page: a tab, or a section of the merged Tasks & notes tab. */
export type JobTabTarget = JobTabKey | TasksNotesSection;
export function jobTabSection(param: string | null | undefined): TasksNotesSection | null {
  return param === "notes" || param === "files" || param === "discussion" ? param : null;
}

/** Tabs a template never has (it has no pipeline, no finance and no versions). */
const NOT_ON_TEMPLATES: ReadonlySet<JobTabKey> = new Set(["packing", "finance", "versions"]);

const LABELS: Record<JobTabKey, string> = {
  overview: "Overview",
  equipment: "Equipment",
  packing: "Packing",
  labour: MODULE_NAMES.logistics,
  finance: "Finance",
  tasks: "Tasks & notes",
  versions: "Versions",
};

/** A tab's word without its count (the phone header's identity line names the open tab). */
export const jobTabLabel = (key: JobTabKey): string => LABELS[key];

/** What each tab owner feeds into its label. `undefined` = no count shown. */
export interface JobTabCounts {
  tasks?: { done: number; total: number; overdue?: number };
  /** `Packing 36/44`: planned / total (Phase 8 owns the derivation). */
  packing?: { planned: number; total: number };
  /** `Versions 3`. */
  versions?: number;
}

function isJobTabKey(value: string): value is JobTabKey {
  return (JOB_TAB_KEYS as readonly string[]).includes(value);
}

/** The keys this job shows, in strip order. */
export function availableJobTabs(opts: { isTemplate: boolean; panels: ReadonlySet<JobTabKey> }): JobTabKey[] {
  return JOB_TAB_KEYS.filter((k) => opts.panels.has(k) && !(opts.isTemplate && NOT_ON_TEMPLATES.has(k)));
}

/**
 * `?tab=` → the tab to open. An alias resolves first; anything unknown or not
 * available on this job lands on Overview, the job's home (#1061).
 */
export function resolveJobTab(param: string | null | undefined, available: readonly JobTabKey[]): JobTabKey {
  const raw = param ? (JOB_TAB_ALIASES[param] ?? param) : "";
  return isJobTabKey(raw) && available.includes(raw) ? raw : "overview";
}

/** `9/14`, or nothing when there is nothing to count. */
const fraction = (done: number, total: number) => (total > 0 ? `${done}/${total}` : undefined);

const COUNT: Partial<Record<JobTabKey, (c: JobTabCounts) => string | number | undefined>> = {
  tasks: (c) => (c.tasks ? fraction(c.tasks.done, c.tasks.total) : undefined),
  packing: (c) => (c.packing ? fraction(c.packing.planned, c.packing.total) : undefined),
  versions: (c) => c.versions || undefined,
};

/** The `TabStrip` items: underlined words with muted counts (`Tasks 9/14`). */
export function jobTabItems(available: readonly JobTabKey[], counts: JobTabCounts): TabStripItem[] {
  return available.map((value) => ({
    value,
    label: LABELS[value],
    count: COUNT[value]?.(counts),
    alert: value === "tasks" && counts.tasks?.overdue ? `${counts.tasks.overdue} overdue` : undefined,
  }));
}
