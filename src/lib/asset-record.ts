/**
 * The asset page's tab-body rules (UX fidelity, §9d). Pure: no React, no Convex. Nothing here is stored:
 * the lane geometry, the maintenance words and the merged History stream are derived on read from the
 * rows the page already loads.
 */
import { isOpenMaintenance } from "../../convex/lib/maintenanceOpen";

const DAY = 86_400_000;

// ─── Availability lanes ──────────────────────────────────────────────────

/** The strip's window: 8 weeks on a desktop, 4 on a phone, starting at the Monday-less `from` day (midnight). */
export function laneWindow(from: number, weeks: number): { start: number; end: number; days: number } {
  const start = new Date(from).setHours(0, 0, 0, 0);
  return { start, end: start + weeks * 7 * DAY, days: weeks * 7 };
}

/** A booking's bar as percentages of the window, or null when it lies wholly outside it. Both ends inclusive. */
export function laneSpan(startIso: string, endIso: string, win: { start: number; end: number }): { left: number; width: number } | null {
  const s = new Date(startIso).setHours(0, 0, 0, 0);
  const e = new Date(endIso).setHours(0, 0, 0, 0) + DAY;
  if (Number.isNaN(s) || Number.isNaN(e) || e <= win.start || s >= win.end) return null;
  const from = Math.max(s, win.start);
  const to = Math.min(e, win.end);
  const total = win.end - win.start;
  return { left: ((from - win.start) / total) * 100, width: ((to - from) / total) * 100 };
}

/** Where `now` falls in the window as a percentage (the Today line), or null when it is outside. */
export function todayPercent(now: number, win: { start: number; end: number }): number | null {
  return now < win.start || now >= win.end ? null : ((now - win.start) / (win.end - win.start)) * 100;
}

// ─── Maintenance ─────────────────────────────────────────────────────────

export const MAINTENANCE_WORDS = [
  ["all", "All"],
  ["open", "Open"],
  ["done", "Done"],
] as const;
export type MaintenanceWord = (typeof MAINTENANCE_WORDS)[number][0];

export function inMaintenanceWord(status: string | null | undefined, word: MaintenanceWord): boolean {
  if (word === "all") return true;
  return word === "open" ? isOpenMaintenance(status) : status === "COMPLETED";
}

// ─── History: one merged, newest-first stream ────────────────────────────

export interface HistoryJob {
  id: string;
  at: number;
  projectId: string;
  projectNumber: string;
  projectName: string;
  status: string;
  /** `Out 7 Nov · returned 9 Nov` (already formatted). */
  span: string;
}

export interface HistoryChange {
  id: string;
  at: number;
  who: string | null;
  text: string;
}

export type HistoryEvent = ({ type: "job" } & HistoryJob) | ({ type: "change" } & HistoryChange);
export type HistoryWord = "all" | "jobs" | "changes";

/** Jobs and changes interleaved, newest first; a filter word drops the other kind. */
export function historyStream(jobs: HistoryJob[], changes: HistoryChange[], word: HistoryWord): HistoryEvent[] {
  const events: HistoryEvent[] = [
    ...(word === "changes" ? [] : jobs.map((j): HistoryEvent => ({ type: "job", ...j }))),
    ...(word === "jobs" ? [] : changes.map((c): HistoryEvent => ({ type: "change", ...c }))),
  ];
  return events.sort((a, b) => b.at - a.at);
}

/** The day heading an event sits under: `Today`, or the formatted date. */
export function dayHeading(at: number, now: number, format: (d: Date) => string): string {
  const a = new Date(at).setHours(0, 0, 0, 0);
  const n = new Date(now).setHours(0, 0, 0, 0);
  if (a === n) return "Today";
  return a === n - DAY ? "Yesterday" : format(new Date(at));
}
