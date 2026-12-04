/**
 * The crew record's Calls / Timesheets / Availability tabs as data (UX fidelity, spec §9m, audit W4-W6).
 * Pure: no React, no router, no Convex. `src/components/crew/record/crew-record-tabs.tsx` supplies the
 * reads and handlers.
 *
 * Pay is NEVER on these tabs: the reads they use carry no rates, and the call hours are the planned
 * `estimatedHours`, not money (CLAUDE.md "Timesheets": individual pay lives behind `canSeeCrewPay`).
 * Words are derived on read from the stored status; the enum stays `DISPUTED` and reads "Queried".
 */
import type { RecordRow, RecordWord } from "@/components/people/record-rows";
import { dayLabel } from "@/lib/list-views/people";
import type { StatusValue } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels, availabilityTypeLabels, timeEntryStatusLabels } from "@/lib/status-labels";

const DAY_MS = 86_400_000;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `Tue 11 Nov` from an ISO or ms stamp: calls and blocks are stored at UTC midnight, so the day is read in UTC. */
export function utcDay(value: string | number | null | undefined): string {
  if (value == null) return "";
  const ms = typeof value === "number" ? value : new Date(value).getTime();
  return Number.isFinite(ms) ? dayLabel(Math.floor(ms / DAY_MS)) : "";
}

/** `11 Nov – 13 Nov`, or one day when the range is a single day. */
export function utcRange(start: string | number | null | undefined, end: string | number | null | undefined): string {
  const a = utcDay(start);
  const b = utcDay(end);
  return !b || a === b ? a : `${a} – ${b}`;
}

/** `18 h` / `6.5 h`: whole hours print bare, never `18.0`. */
export function hoursText(h: number): string {
  return `${Math.round(h * 100) / 100} h`;
}

// ─── Calls ───────────────────────────────────────────────────────────────

export interface CallSource {
  id: string;
  status: string;
  phase?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimatedHours?: number | null;
  /** When the offer went out (ISO); absent until it has. */
  offeredAt?: string | null;
  project: { id: string; name: string; projectNumber: string; status?: string } | null;
  crewRole: { name: string } | null;
}

export const CALL_WORDS: RecordWord[] = [
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
];

/** A call's one word: Confirmed / Unconfirmed / Declined / Worked, else the stored label. */
export function callState(status: string): StatusValue {
  if (status === "COMPLETED") return { label: "Worked", intent: "success" };
  if (status === "PENDING" || status === "OFFERED") return { label: "Unconfirmed", intent: "warning" };
  return { label: assignmentStatusLabels[status] ?? status, intent: getStatusIntent("assignment", status) };
}

/** Upcoming = the call has not ended before today, whatever its state (prototype: `date >= today`); Past = ended earlier. A call with no dates is upcoming. */
export function callIsUpcoming(c: Pick<CallSource, "status" | "startDate" | "endDate">, todayMs: number): boolean {
  const endRaw = c.endDate ?? c.startDate;
  if (!endRaw) return true;
  return new Date(endRaw).getTime() >= todayMs;
}

export function callRowOf(c: CallSource, todayMs: number, menu: RecordRow["menu"]): RecordRow {
  const p = c.project;
  const times = c.startTime && c.endTime ? `${c.startTime}–${c.endTime}` : null;
  return {
    id: c.id,
    title: p ? `${p.projectNumber} · ${[c.crewRole?.name, p.name].filter(Boolean).join(" · ")}` : c.crewRole?.name ?? "Call",
    href: p ? `/projects/${p.id}?tab=logistics` : undefined,
    meta: [utcRange(c.startDate, c.endDate), times],
    status: callState(c.status),
    value: c.estimatedHours != null ? hoursText(c.estimatedHours) : undefined,
    words: [callIsUpcoming(c, todayMs) ? "upcoming" : "past"],
    menu,
  };
}

/** `4 calls · 18 h`: the planned hours of what is shown (blank hours are not counted as zero). */
export function callsFooter(rows: readonly Pick<CallSource, "estimatedHours">[]): string {
  const hours = rows.reduce((s, r) => s + (r.estimatedHours ?? 0), 0);
  const counted = rows.some((r) => r.estimatedHours != null);
  return `${plural(rows.length, "call")}${counted ? ` · ${hoursText(hours)}` : ""}`;
}

// ─── Timesheets ──────────────────────────────────────────────────────────

export interface MemberEntrySource {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  totalHours: number | null;
  status: string;
  description: string | null;
  queryReason: string | null;
  assignment: { project: { name: string; projectNumber: string } | null; crewRole: { name: string } | null } | null;
}

export const TIMESHEET_WORDS: RecordWord[] = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "queried", label: timeEntryStatusLabels.DISPUTED },
];

/** Pending = still waiting for a decision (Draft or Submitted). */
const PENDING = new Set(["DRAFT", "SUBMITTED"]);

export function entryWords(status: string): string[] {
  if (PENDING.has(status)) return ["pending"];
  if (status === "APPROVED" || status === "EXPORTED") return ["approved"];
  if (status === "DISPUTED") return ["queried"];
  return [];
}

export function entryRowOf(e: MemberEntrySource, menu: RecordRow["menu"]): RecordRow {
  const p = e.assignment?.project;
  return {
    id: e.id,
    title: utcDay(e.date),
    meta: [
      p ? `${p.projectNumber} · ${e.assignment?.crewRole?.name ?? p.name}` : e.description || "General",
      `${e.startTime}–${e.endTime}`,
      e.breakMinutes > 0 ? `${e.breakMinutes}m break` : null,
      e.status === "DISPUTED" && e.queryReason ? `Queried: ${e.queryReason}` : null,
    ],
    status: { label: timeEntryStatusLabels[e.status] ?? e.status, intent: getStatusIntent("timeEntry", e.status) },
    value: e.totalHours != null ? hoursText(e.totalHours) : "—",
    words: entryWords(e.status),
    menu,
  };
}

/** `12 entries · 48 h · 6 h pending` (an entry with no hours yet counts as nothing, never zero-of-something). */
export function entriesFooter(rows: readonly Pick<MemberEntrySource, "totalHours" | "status">[]): string {
  const sum = (r: readonly Pick<MemberEntrySource, "totalHours">[]) => r.reduce((s, e) => s + (e.totalHours ?? 0), 0);
  const pending = rows.filter((e) => PENDING.has(e.status));
  return `${plural(rows.length, "entry", "entries")} · ${hoursText(sum(rows))}${pending.length ? ` · ${hoursText(sum(pending))} pending` : ""}`;
}

// ─── Availability ────────────────────────────────────────────────────────

export interface BlockSource {
  id: string;
  type: string;
  startDate: string;
  endDate: string;
  isAllDay: boolean;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

export const BLOCK_WORDS: RecordWord[] = [
  { key: "unavailable", label: availabilityTypeLabels.UNAVAILABLE },
  { key: "tentative", label: availabilityTypeLabels.TENTATIVE },
  { key: "preferred", label: availabilityTypeLabels.PREFERRED },
];

/** Whole calendar days a block covers (a one-day block is 1). */
export function blockDays(b: Pick<BlockSource, "startDate" | "endDate">): number {
  const days = Math.round((new Date(b.endDate).getTime() - new Date(b.startDate).getTime()) / DAY_MS) + 1;
  return Math.max(1, days);
}

export function blockRowOf(b: BlockSource, menu: RecordRow["menu"]): RecordRow {
  return {
    id: b.id,
    title: utcRange(b.startDate, b.endDate),
    meta: [b.reason, plural(blockDays(b), "day"), b.isAllDay ? null : `${b.startTime ?? ""}–${b.endTime ?? ""}`],
    status: { label: availabilityTypeLabels[b.type] ?? b.type, intent: getStatusIntent("availabilityType", b.type) },
    words: [b.type.toLowerCase()],
    menu,
  };
}

export function blocksFooter(rows: readonly Pick<BlockSource, "type">[], firstName: string): string {
  return `${plural(rows.length, "block")} · unavailable blocks hide ${firstName} from the planner`;
}
