/**
 * The Jobs list as data (UX unification §9b): segments, filter words, columns,
 * URL spec and the row mapping. Pure: no React, no router, no Convex. The page
 * (`jobs-list.tsx`) supplies the queries and handlers; this module says what
 * the list IS, so a test can pin the mapping without rendering anything.
 */
import { DEFAULT_FORMAT_CONFIG, formatDate, formatDateDayMonth, type FormatConfig } from "@/lib/formatters";
import type { ListFilterDef, ListSegment } from "@/components/ui/list-page-parts";
import { toCsv } from "@/lib/csv";
import { LIST_PAGE_SIZE, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import { viewQuery, type UrlBuiltInView } from "@/lib/list-views/saved-view-url";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData, RowFlag } from "@/lib/primitives/types";
import { projectStatusLabels } from "@/lib/status-labels";
import { getStatusIntent } from "@/lib/status-colors";
import { OUT_LABEL } from "@/lib/vocabulary";
import { jobTypeLabel, type JobType } from "@/lib/project-type-labels";
import { clientUnderJob } from "@/lib/row-names";

// ─── Segments ────────────────────────────────────────────────────────────

/**
 * The strip, in order. `active` (D86) is Booked + Out: what Home's Active jobs
 * tile counts, so the tile can link to it. The server owns which statuses a key
 * means (`convex/lib/projectSegments.ts`); this only knows the keys.
 */
const SEGMENT_DEFS = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "quoting", label: "Quoting" },
  { key: "booked", label: "Booked" },
  { key: "out", label: OUT_LABEL },
  { key: "done", label: "Done" },
  { key: "needs", label: "Needs you" },
] as const;

/** The empty sentence for a segment with nothing in it (shown when no search or filter is active). */
export const JOB_SEGMENT_EMPTY: Record<string, { title: string; description?: string }> = {
  needs: { title: "Nothing needs you", description: "No blocking comments, overdue returns, overbooked jobs or stale quotes." },
  quoting: { title: "Nothing is being quoted" },
  out: { title: "Nothing is out", description: "Jobs with gear out on site show here." },
};

/** The strip: counts come from `projects.segmentCounts` (absent while loading). */
export function jobSegments(counts: Record<string, number> | undefined): ListSegment[] {
  return SEGMENT_DEFS.map((s) => ({ key: s.key, label: s.label, count: counts?.[s.key], alert: s.key === "needs" }));
}

// ─── URL spec ────────────────────────────────────────────────────────────

/** The one value of the `overdue` filter (D86: `?overdue=1`, Home's Overdue returns tile). */
const OVERDUE_ON = "1";

export const JOBS_SPEC: ListUrlSpec = {
  segments: SEGMENT_DEFS.map((s) => s.key),
  // `show` carries `cancelled` (the page menu's Show cancelled); it has no filter word.
  // `overdue` carries `1`: overdue returns only (the shared rule in convex/lib/overdueReturns.ts).
  filters: ["status", "type", "client", "pm", "date", "overdue", "show"],
  sorts: ["projectNumber", "name", "status", "rentalStartDate", "type", "total", "client"],
  // §9b.3: newest start date first (the work you are about to do or just did is on top).
  defaultSort: "rentalStartDate:desc",
  views: ["table", "board"],
};

// ─── Filter words ────────────────────────────────────────────────────────


export const JOB_STATUS_ORDER = [
  "ENQUIRY",
  "QUOTING",
  "QUOTED",
  "AWAITING_PAYMENT",
  "CONFIRMED",
  "PREPPING",
  "CHECKED_OUT",
  "ON_SITE",
  "RETURNED",
  "COMPLETED",
  "INVOICED",
  "CANCELLED",
] as const;

/** The word for a status; CHECKED_OUT reads `Out` (vocabulary). */
export function jobStatusLabel(status: string): string {
  return status === "CHECKED_OUT" ? OUT_LABEL : (projectStatusLabels[status] ?? status);
}

/** The `No dates yet` date word: a server filter (`noDates`), not a window. */
const NO_DATES = "none";

const DATE_PRESETS = [
  { value: "this-week", label: "This week" },
  { value: "next-7", label: "Next 7 days" },
  { value: "this-month", label: "This month" },
  { value: "next-30", label: "Next 30 days" },
  { value: "past-30", label: "Past 30 days" },
  { value: NO_DATES, label: "No dates yet" },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** A date preset as a window, from a stable `now` (never a fresh clock read). */
export function resolveDatePreset(preset: string | undefined, now: number): { dateFrom?: number; dateTo?: number } {
  const today = startOfDay(now);
  switch (preset) {
    case "this-week": {
      const monday = today - ((new Date(now).getDay() + 6) % 7) * DAY_MS;
      return { dateFrom: monday, dateTo: monday + 7 * DAY_MS - 1 };
    }
    case "next-7":
      return { dateFrom: today, dateTo: today + 7 * DAY_MS - 1 };
    case "this-month": {
      const d = new Date(now);
      return { dateFrom: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), dateTo: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1 };
    }
    case "next-30":
      return { dateFrom: today, dateTo: today + 30 * DAY_MS - 1 };
    case "past-30":
      return { dateFrom: today - 30 * DAY_MS, dateTo: today - 1 };
    default:
      return {};
  }
}

export interface ClientOption {
  id: string;
  name: string;
}

/** The filter words. Client takes its own name search (value/onChange from the page). */
export function jobFilters(
  clients: ClientOption[],
  clientSearch: { value: string; onChange: (v: string) => void },
  /** Org members (user id + name): the PM filter's options. */
  pms: ClientOption[] = [],
  /** The org's job types (`jobTypes.list`); a removed one stays filterable, marked. */
  types: readonly JobType[] = [],
): ListFilterDef[] {
  const needle = clientSearch.value.trim().toLowerCase();
  const shown = needle ? clients.filter((c) => c.name.toLowerCase().includes(needle)) : clients;
  return [
    { key: "status", label: "Status", options: JOB_STATUS_ORDER.map((s) => ({ value: s, label: jobStatusLabel(s) })) },
    { key: "type", label: "Type", options: types.map((t) => ({ value: t.key, label: t.archived ? `${t.label} (removed)` : t.label })) },
    {
      key: "client",
      label: "Client",
      options: shown.slice(0, 100).map((c) => ({ value: c.id, label: c.name })),
      search: { ...clientSearch, placeholder: "Search clients" },
    },
    { key: "date", label: "Dates", single: true, options: DATE_PRESETS.map((p) => ({ ...p })) },
    { key: "pm", label: "PM", options: pms.map((m) => ({ value: m.id, label: m.name })) },
    // D86: reads `Returns: Overdue ✕` when set (Home's Overdue returns tile links here).
    { key: "overdue", label: "Returns", single: true, options: [{ value: OVERDUE_ON, label: "Overdue" }] },
  ];
}

// ─── Columns ─────────────────────────────────────────────────────────────

/**
 * `#` is the first thing in the Job cell (mono, fixed width: `JobNumberLead` in the page), not a
 * column after it; the sort allow-list still has `projectNumber`. The phone prints it first in the
 * sub line (`jobRowOf({ phone })`).
 */
export const JOB_COLUMNS: FactColumn[] = [
  { id: "status", header: "Status", sortKey: "status", nowrap: true },
  { id: "dates", header: "Dates", sortKey: "rentalStartDate", nowrap: true },
  { id: "type", header: "Type", sortKey: "type", nowrap: true, hideOnTablet: true },
  { id: "total", header: "Total", align: "end", sortKey: "total", nowrap: true },
  // Opt-in from the page ⋯ › Columns.
  { id: "pm", header: "PM", optional: true },
  { id: "tags", header: "Tags", optional: true },
];

/** The first column's header and the sort key behind it. */
export const JOB_ITEM_HEADER = "Job";
export const JOB_ITEM_SORT_KEY = "name";

// ─── Query ───────────────────────────────────────────────────────────────

/** The URL contract drops unknown values: keep only the ones in `allowed` (none left = no filter). */
function known(values: string[] | undefined, allowed: readonly string[]): string[] | undefined {
  const kept = values?.filter((v) => allowed.includes(v));
  return kept && kept.length > 0 ? kept : undefined;
}

/** Type filter values a stored key could be (bounded); none left = no filter. */
function typeKeys(values: string[] | undefined): string[] | undefined {
  const kept = values?.filter((v) => v.length > 0 && v.length <= 64).slice(0, 50);
  return kept && kept.length > 0 ? kept : undefined;
}

/** What `projects.listPage` is called with for a URL state. `now` is a mount-time snapshot. */
export function jobsQueryArgs(state: ListUrlState, now: number) {
  const f = state.filters;
  const preset = DATE_PRESETS.find((p) => p.value === f.date?.[0])?.value;
  return {
    search: state.q.trim() || undefined,
    segment: state.seg,
    statusIn: known(f.status, JOB_STATUS_ORDER),
    // The org's own type keys: the list is per org, so only the shape is checked here (the read matches exactly).
    typeIn: typeKeys(f.type),
    clientIn: f.client,
    pmIn: f.pm,
    includeCancelled: f.show?.includes("cancelled") ? true : undefined,
    overdue: f.overdue?.includes(OVERDUE_ON) ? true : undefined,
    ...resolveDatePreset(preset, now),
    noDates: preset === NO_DATES ? true : undefined,
    page: state.page,
    pageSize: LIST_PAGE_SIZE,
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
    now,
  };
}

// ─── Rows ────────────────────────────────────────────────────────────────

/** The fields of a `projects.listPage` item the list reads. */
export interface JobSource {
  id: string;
  projectNumber: string;
  name: string;
  status?: string | null;
  type?: string | null;
  rentalStartDate?: number | null;
  rentalEndDate?: number | null;
  total?: number | null;
  tags?: string[] | null;
  projectManagerId?: string | null;
  client?: { name: string | null } | null;
  /** Whole days past the end date with gear still out (`projects.listPage`, the Home tile's definition); absent = not overdue. */
  overdueDays?: number;
}

/** Page-scoped derived flags: the same two queries the old table used. */
export interface JobExtras {
  issues?: { hasOverbooked: boolean; hasReducedStock: boolean } | null;
  blocking?: number;
  /** Whole days an overdue return is past its end date (from the row's `overdueDays`). */
  overdueDays?: number;
  /** The project manager's name, resolved from `projectManagerId` through the org roster. */
  pmName?: string;
  /** Phone: the number leads the sub line (`#2341 · Client · 26 – 28 Dec`); on desktop it leads the Job cell. */
  phone?: boolean;
  /** The current year (from the page's stable clock): a date in any other year prints its year. */
  thisYear?: number;
  /** The org's job types: the Type column's words. */
  types?: readonly JobType[];
}

/**
 * `26 – 28 Dec` inside one month, `30 Nov – 2 Dec` across two (the prototype's mono range). A date outside
 * `thisYear` carries its year (`11 – 12 Sept 2027`, `30 Dec 2026 – 2 Jan 2027`): without it a job next
 * September reads like one that already happened, and the Dates sort looks scrambled.
 */
function rangeParts(s: number, e: number, config: FormatConfig, thisYear?: number): { start: string; end: string } {
  const a = new Date(s);
  const b = new Date(e);
  const crossYear = a.getFullYear() !== b.getFullYear();
  const withYear = thisYear != null && (crossYear || b.getFullYear() !== thisYear);
  const label = (ms: number) => (withYear ? formatDate(new Date(ms), config) : formatDateDayMonth(ms, config));
  const sameMonth = !crossYear && a.getMonth() === b.getMonth();
  return { start: sameMonth ? String(a.getDate()) : crossYear ? label(s) : formatDateDayMonth(s, config), end: label(e) };
}

function dateFact(p: JobSource, config: FormatConfig, thisYear?: number): Fact | undefined {
  const dayMonth = (ms: number) => formatDateDayMonth(ms, config);
  const label = (ms: number) => (thisYear != null && new Date(ms).getFullYear() !== thisYear ? formatDate(new Date(ms), config) : dayMonth(ms));
  const { rentalStartDate: s, rentalEndDate: e } = p;
  // A one-day job is `10 Feb`, never `10 – 10 Feb`.
  if (s && e && dayMonth(s) === dayMonth(e) && Math.abs(e - s) < 2 * DAY_MS) return { kind: "text", label: label(s) };
  if (s && e) return { kind: "dateRange", ...rangeParts(s, e, config, thisYear) };
  if (s) return { kind: "text", label: `From ${label(s)}` };
  if (e) return { kind: "text", label: `Until ${label(e)}` };
  return undefined;
}

/** Issue and blocking badges become red dot-word flags (no filled chips). */
export function jobFlags(extras: JobExtras): RowFlag[] {
  const flags: RowFlag[] = [];
  if (extras.issues?.hasOverbooked) flags.push({ label: "Overbooked", tone: "error" });
  else if (extras.issues?.hasReducedStock) flags.push({ label: "Reduced stock", tone: "warning" });
  if (extras.blocking && extras.blocking > 0) flags.push({ label: `${extras.blocking} blocking`, tone: "error" });
  if (extras.overdueDays && extras.overdueDays > 0) flags.push({ label: `${extras.overdueDays}d overdue`, tone: "error" });
  return flags;
}

/** The client; the phone leads with the number (`#2341 · Client`), desktop shows it in the Job cell instead. */
function jobSubtitle(p: JobSource, extras: JobExtras): string | undefined {
  const client = clientUnderJob(p.name, p.client?.name);
  return extras.phone ? [`#${p.projectNumber}`, client].filter(Boolean).join(" · ") : client;
}

function jobFacts(p: JobSource, extras: JobExtras, config: FormatConfig): Record<string, Fact> {
  const facts: Record<string, Fact> = { total: { kind: "money", amount: p.total ?? null } };
  const dates = dateFact(p, config, extras.thisYear);
  if (dates) facts.dates = dates;
  const type = jobTypeLabel(p.type, extras.types);
  if (type) facts.type = { kind: "text", label: type };
  if (extras.pmName) facts.pm = { kind: "text", label: extras.pmName };
  if (p.tags?.length) facts.tags = { kind: "text", label: p.tags.join(", ") };
  return facts;
}

export function jobRowOf(p: JobSource, extras: JobExtras, menu?: ActionMenuSpec, config: FormatConfig = DEFAULT_FORMAT_CONFIG): LineRowData {
  const status = p.status ?? "ENQUIRY";
  return {
    id: p.id,
    kind: "job",
    title: p.name,
    subtitle: jobSubtitle(p, extras),
    tags: p.tags?.length ? p.tags : undefined,
    flags: jobFlags({ ...extras, overdueDays: extras.overdueDays ?? p.overdueDays }),
    facts: jobFacts(p, extras, config),
    status: { label: jobStatusLabel(status), intent: getStatusIntent("project", status) },
    menu,
    href: `/projects/${p.id}`,
  };
}

// ─── Saved views (URL mode: a view's config is the query string) ─────────

/** Shipped views: "My jobs" needs the signed-in user's id, so it is absent without one. */
export function jobsBuiltInViews(userId: string | undefined): UrlBuiltInView[] {
  const mine = userId ? [{ id: "builtin:mine", name: "My jobs", query: `pm=${encodeURIComponent(userId)}` }] : [];
  return [
    ...mine,
    { id: "builtin:out-this-week", name: `${OUT_LABEL} this week`, query: "seg=out&date=this-week" },
    { id: "builtin:unquoted-enquiries", name: "Unquoted enquiries", query: "status=ENQUIRY" },
  ].map((b) => ({ ...b, query: viewQuery({ query: b.query }, JOBS_SPEC) }));
}

// ─── Export ──────────────────────────────────────────────────────────────

/** CSV of the selected jobs (read-only download; money is whole dollars as stored, blank stays blank). */
export function jobsCsv(rows: JobSource[], types?: readonly JobType[]): string {
  const head = ["Job #", "Name", "Client", "Status", "Type", "Start", "End", "Total", "Tags"];
  const iso = (ms?: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : "");
  return toCsv(
    head,
    rows.map((p) => [
      p.projectNumber,
      p.name,
      p.client?.name ?? "",
      jobStatusLabel(p.status ?? "ENQUIRY"),
      jobTypeLabel(p.type, types) ?? "",
      iso(p.rentalStartDate),
      iso(p.rentalEndDate),
      p.total == null ? "" : String(p.total),
      (p.tags ?? []).join("; "),
    ]),
  );
}
