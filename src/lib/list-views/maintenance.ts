/**
 * The Maintenance list as data (UX unification §9g, Phase 14a-3). Pure. The segments are DERIVED on the server
 * from `convex/lib/maintenanceOpen.ts` (the same Open / Overdue Home and the More sheet count by); this module
 * only names and prints them. `Cost` is opt-in and ABSENT from the payload for a caller who cannot see job cost.
 */
import type { ListFilterDef, ListSegment } from "@/components/ui/list-page-parts";
import { formatDate } from "@/lib/formatters";
import { LIST_PAGE_SIZE, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData, RowFlag, StatusValue } from "@/lib/primitives/types";
import { viewQuery, type UrlBuiltInView } from "@/lib/list-views/saved-view-url";
import { toCsv } from "@/lib/csv";
import { maintenanceDueDate } from "../../../convex/lib/maintenanceOpen";
import type { ColorIntent } from "@/lib/status-colors";
import { maintenanceResultLabels, maintenanceStatusLabels, maintenanceTypeLabels } from "@/lib/status-labels";

const SEGMENT_DEFS = [
  { key: "open", label: "Open" },
  { key: "overdue", label: "Overdue" },
  { key: "scheduled", label: "Scheduled" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
] as const;

const TYPES = ["REPAIR", "PREVENTATIVE", "TEST_AND_TAG", "INSPECTION", "CLEANING", "FIRMWARE_UPDATE"] as const;
const STATUSES = ["SCHEDULED", "AWAITING_PARTS", "IN_PROGRESS", "QA", "COMPLETED", "CANCELLED"] as const;
const RESULTS = ["PASS", "FAIL", "CONDITIONAL"] as const;

export const MAINTENANCE_SPEC: ListUrlSpec = {
  segments: SEGMENT_DEFS.map((s) => s.key),
  filters: ["type", "assigned", "status", "result"],
  // `due` is the Due column (the date its cell shows); `scheduledDate` stays for saved views and old links.
  sorts: ["title", "type", "status", "due", "scheduledDate", "completedDate", "cost"],
  defaultSort: "due:asc",
};

export function maintenanceSegments(counts: Record<string, number | boolean> | undefined): ListSegment[] {
  return SEGMENT_DEFS.map((s) => ({ key: s.key, label: s.label, alert: s.key === "overdue", count: typeof counts?.[s.key] === "number" ? (counts[s.key] as number) : undefined }));
}

export function maintenanceFilters(members: { id: string; name: string }[] = []): ListFilterDef[] {
  const opt = (values: readonly string[], labels: Record<string, string>) => values.map((v) => ({ value: v, label: labels[v] ?? v }));
  return [
    { key: "type", label: "Type", options: opt(TYPES, maintenanceTypeLabels) },
    { key: "assigned", label: "Assigned", options: members.map((m) => ({ value: m.id, label: m.name })) },
    { key: "status", label: "Status", options: opt(STATUSES, maintenanceStatusLabels) },
    { key: "result", label: "Result", options: opt(RESULTS, maintenanceResultLabels) },
  ];
}

export const MAINTENANCE_ITEM_HEADER = "Job";
export const MAINTENANCE_ITEM_SORT_KEY = "title";

/** Shipped views: `Mine` needs the signed-in user's id (absent without one), `Awaiting parts` is a status word. */
export function maintenanceBuiltInViews(userId: string | undefined): UrlBuiltInView[] {
  const mine = userId ? [{ id: "builtin:mine", name: "Mine", query: `assigned=${encodeURIComponent(userId)}` }] : [];
  return [...mine, { id: "builtin:awaiting-parts", name: "Awaiting parts", query: "status=AWAITING_PARTS" }].map((b) => ({ ...b, query: viewQuery({ query: b.query }, MAINTENANCE_SPEC) }));
}

/** Asset / Status / Due / Assigned by default; Cost, Reported by, Completed and Tags are opt-in (D43). */
export const MAINTENANCE_COLUMNS: FactColumn[] = [
  { id: "asset", header: "Asset", className: "min-w-40" },
  { id: "status", header: "Status", sortKey: "status", nowrap: true },
  { id: "due", header: "Due", sortKey: "due", nowrap: true },
  { id: "assigned", header: "Assigned", className: "min-w-40" },
  { id: "cost", header: "Cost", align: "end", sortKey: "cost", optional: true, nowrap: true },
  { id: "reportedBy", header: "Reported by", optional: true },
  { id: "completed", header: "Completed", sortKey: "completedDate", optional: true, nowrap: true },
  { id: "tags", header: "Tags", optional: true },
];

const known = (list: readonly string[], values: string[] | undefined): string[] | undefined => {
  const kept = values?.filter((x) => list.includes(x));
  return kept?.length ? kept : undefined;
};

export function maintenanceQueryArgs(state: ListUrlState, now: number) {
  const f = state.filters;
  return {
    search: state.q.trim() || undefined,
    typeIn: known(TYPES, f.type),
    statusIn: known(STATUSES, f.status),
    resultIn: known(RESULTS, f.result),
    assignedToIdIn: f.assigned?.length ? f.assigned : undefined,
    segment: state.seg,
    // Overdue reads the clock: a mount-time snapshot, never a fresh Date.now() (it would re-key the subscription).
    now,
    page: state.page,
    pageSize: LIST_PAGE_SIZE,
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
  };
}

export interface MaintenanceSource {
  id: string;
  title: string;
  type: string;
  status: string;
  result: string | null;
  overdue: boolean;
  scheduledDate: number | null;
  completedDate: number | null;
  tags: string[];
  reportedBy: string | null;
  assignedTo: string | null;
  assets: { id: string; assetTag: string; model: string }[];
  /** Absent for a caller who cannot see job cost. */
  cost?: number | null;
}

const STATUS_INTENT: Record<string, StatusValue["intent"]> = {
  SCHEDULED: "info",
  AWAITING_PARTS: "warning",
  IN_PROGRESS: "primary",
  QA: "warning",
  COMPLETED: "success",
  CANCELLED: "neutral",
};

const day = (ms: number) => formatDate(new Date(ms));
const DASH: Fact = { kind: "text", label: "—" };

/** The status dot-word is the record's own status (the overdue state is the Due cell's red word, not a replacement for it). */
function maintenanceStatus(m: Pick<MaintenanceSource, "status">): StatusValue {
  return { label: maintenanceStatusLabels[m.status] ?? m.status, intent: STATUS_INTENT[m.status] ?? "neutral", outline: m.status === "CANCELLED" };
}

/** `HZ-1 Hazer` and `+2 more`. */
function assetText(a: MaintenanceSource["assets"]): Fact {
  if (a.length === 0) return DASH;
  const first = [a[0].assetTag, a[0].model].filter(Boolean).join(" ");
  return { kind: "text", label: a.length > 1 ? `${first} +${a.length - 1} more` : first };
}

/** Pure: the opt-in facts a row carries (only what is present: cost is absent, not blank, without permission). */
function optionalFacts(m: MaintenanceSource): Record<string, Fact> {
  const out: Record<string, Fact> = {};
  if ("cost" in m) out.cost = { kind: "money", amount: m.cost ?? null };
  if (m.reportedBy) out.reportedBy = { kind: "text", label: m.reportedBy };
  if (m.completedDate != null) out.completed = { kind: "text", label: day(m.completedDate) };
  if (m.tags.length) out.tags = { kind: "text", label: m.tags.join(", ") };
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const startOfDay = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();

/**
 * The Due cell's word: `Done 4 Nov` muted once completed, `7d overdue` red while open past its date, `Today`
 * bold on the day, else the date. A record with no date prints a dash. Pure: `now` is the page's stable clock.
 */
export function dueView(m: Pick<MaintenanceSource, "scheduledDate" | "completedDate" | "status" | "overdue">, now: number): { label: string; tone: ColorIntent; bold?: boolean } {
  const at = maintenanceDueDate(m); // the same date the Due column sorts by
  if (m.status === "COMPLETED") return { label: at != null ? `Done ${day(at)}` : "Done", tone: "neutral" };
  if (m.scheduledDate == null) return { label: "—", tone: "neutral" };
  const days = Math.round((startOfDay(now) - startOfDay(m.scheduledDate)) / DAY_MS);
  if (m.overdue && days > 0) return { label: `${days}d overdue`, tone: "error" };
  if (days === 0) return { label: "Today", tone: "neutral", bold: true };
  return { label: day(m.scheduledDate), tone: "neutral" };
}

/** The result under the status word: `pass`, `fail`, `conditional` (muted), absent while there is none. */
export const resultSuffix = (m: Pick<MaintenanceSource, "result">): string | undefined =>
  m.result ? (maintenanceResultLabels[m.result] ?? m.result).toLowerCase() : undefined;

function maintenanceFlags(m: Pick<MaintenanceSource, "result">): RowFlag[] {
  return m.result === "FAIL" ? [{ label: "Failed", tone: "error" }] : [];
}

export function maintenanceRowOf(m: MaintenanceSource, menu?: ActionMenuSpec, now: number = 0): LineRowData {
  const facts: Record<string, Fact> = {
    asset: assetText(m.assets),
    status: { kind: "text", label: maintenanceStatusLabels[m.status] ?? m.status },
    due: now ? { kind: "text", label: dueView(m, now).label } : m.scheduledDate != null ? { kind: "text", label: day(m.scheduledDate) } : DASH,
    assigned: m.assignedTo ? { kind: "text", label: m.assignedTo } : DASH,
    ...optionalFacts(m),
  };
  return {
    id: m.id,
    kind: "asset",
    title: m.title,
    subtitle: maintenanceTypeLabels[m.type] ?? m.type,
    tags: m.tags.length ? m.tags : undefined,
    flags: maintenanceFlags(m),
    facts,
    status: maintenanceStatus(m),
    menu,
    href: `/maintenance/${m.id}`,
  };
}

// ─── Export ──────────────────────────────────────────────────────────────

/** The CSV of `Export this view` (every record matching the filters). The Cost column exists only for a caller on the job-cost line. */
export const MAINTENANCE_MONEY_SORTS: readonly string[] = ["cost"];

/** A record without its cost: ABSENT, never zero. */
export function withoutMaintenanceCost(m: MaintenanceSource): MaintenanceSource {
  const out = { ...m };
  delete out.cost;
  return out;
}

/** `seesCost` is the caller's job-cost visibility (a server action passes `callerSeesJobCost()`, never a guess from the rows). */
export function maintenanceViewCsv(rows: MaintenanceSource[], seesCost: boolean): string {
  const head = ["Job", "Type", "Status", "Result", "Due", "Completed", "Assets", "Assigned", "Reported by", "Tags", ...(seesCost ? ["Cost"] : [])];
  const dayOf = (ms: number | null) => (ms == null ? "" : day(ms));
  const row = (m: MaintenanceSource): string[] => {
    const cells = [m.title, maintenanceTypeLabels[m.type] ?? m.type, maintenanceStatusLabels[m.status] ?? m.status, m.result ? (maintenanceResultLabels[m.result] ?? m.result) : "", dayOf(m.scheduledDate), dayOf(m.completedDate), m.assets.map((a) => a.assetTag).join("; "), m.assignedTo ?? "", m.reportedBy ?? "", m.tags.join("; ")];
    return seesCost ? [...cells, String(m.cost ?? "")] : cells;
  };
  return toCsv(head, rows.map(row));
}
