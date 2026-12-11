import { isOpenMaintenance, isOverdueMaintenance, overdueCutoff } from "../../convex/lib/maintenanceOpen";
import { maintenanceStatusLabels } from "@/lib/status-labels";
import { DEFAULT_FORMAT_CONFIG, formatWeekdayDayMonth, type FormatConfig } from "@/lib/formatters";
import type { ColorIntent } from "@/lib/status-colors";

/**
 * A maintenance record's DERIVED words and checks (UX Phase 14, 14b-3, §9n.2): the header word
 * (`Awaiting parts`, `18d overdue`, `Completed`) and the Overview's `n of m checks clear`. Nothing here is stored.
 * Overdue is THE one rule (`convex/lib/maintenanceOpen.ts`, the scheduled DAY before today). A check whose input has
 * not arrived (the parts read) is `not checked`, never a pass. Pure: the page, the phone and the tests read it.
 */

const DAY_MS = 86_400_000;

export interface MaintenanceFacts {
  status: string;
  /** Epoch ms. */
  scheduledDate: number | null;
  now: number;
  assetCount: number;
  assigned: boolean;
  /** The parts summary, or `null` while the read has not arrived. */
  parts: { count: number; onOrder: number; late: number; nextEta: number | null } | null;
  /** The org's format config (`useFormatters().config`); absent = the AU default. */
  format?: FormatConfig;
}

/** Whole days the scheduled DAY is before today (1 = yesterday), or 0 when it is not past. */
export function daysOverdue(scheduledDate: number | null, now: number): number {
  if (scheduledDate == null) return 0;
  const cutoff = overdueCutoff(now);
  if (scheduledDate >= cutoff) return 0;
  const scheduledDay = Math.floor(scheduledDate / DAY_MS) * DAY_MS;
  return Math.max(1, Math.round((cutoff - scheduledDay) / DAY_MS));
}

export interface StateWord {
  label: string;
  intent: ColorIntent;
  /** A closed job: an outline dot. */
  outline?: boolean;
}

/** The one word the header carries. */
export function maintenanceStateWord(f: Pick<MaintenanceFacts, "status" | "scheduledDate" | "now">): StateWord {
  if (f.status === "COMPLETED") return { label: "Completed", intent: "success" };
  if (f.status === "CANCELLED") return { label: "Cancelled", intent: "neutral", outline: true };
  if (isOverdueMaintenance({ status: f.status, scheduledDate: f.scheduledDate }, f.now)) {
    return { label: `${daysOverdue(f.scheduledDate, f.now)}d overdue`, intent: "error" };
  }
  if (f.status === "AWAITING_PARTS") return { label: "Awaiting parts", intent: "warning" };
  if (f.status === "QA") return { label: "In QA", intent: "warning" };
  if (f.status === "IN_PROGRESS") return { label: "In progress", intent: "primary" };
  return { label: maintenanceStatusLabels[f.status] ?? "Scheduled", intent: "info" };
}

/**
 * The Overview's Now sentence: what is happening and when, so the lead card never just repeats the header word
 * (`Scheduled` above `Scheduled`). Derived from the same facts as the word; `completedDate` is the record's own.
 */
type NowFacts = Pick<MaintenanceFacts, "status" | "scheduledDate" | "now" | "parts" | "format">;

function partsOnOrder(f: NowFacts): number {
  return f.parts && f.parts.onOrder > 0 ? f.parts.onOrder : 0;
}

/** Awaiting parts: how many, and the next one's ETA when there is one. */
function waitingOnParts(f: NowFacts): string {
  const onOrder = partsOnOrder(f);
  if (onOrder === 0) return "Waiting on parts";
  const eta = f.parts?.nextEta != null ? ` · next ${dayLabel(f.parts.nextEta, f.format)}` : "";
  return `Waiting on ${plural(onOrder, "part")}${eta}`;
}

/** Scheduled or in progress: when it is (or was) due. */
function whenDue(f: NowFacts): string {
  const working = f.status === "IN_PROGRESS";
  if (f.scheduledDate == null) return working ? "Being worked on" : "Not booked in yet";
  const day = dayLabel(f.scheduledDate, f.format);
  if (isOverdueMaintenance({ status: f.status, scheduledDate: f.scheduledDate }, f.now)) return `${working ? "Being worked on, was" : "Was"} due ${day}`;
  // Not overdue, so the day is today or later: before tomorrow's start is today.
  const when = f.scheduledDate < overdueCutoff(f.now) + DAY_MS ? "today" : day;
  return `${working ? "Being worked on, due" : "Booked for"} ${when}`;
}

export function maintenanceNowHeadline(f: NowFacts, completedDate: number | null = null): string {
  if (f.status === "COMPLETED") return completedDate != null ? `Completed ${dayLabel(completedDate, f.format)}` : "Completed";
  if (f.status === "CANCELLED") return "Cancelled";
  if (f.status === "AWAITING_PARTS") return waitingOnParts(f);
  const onOrder = partsOnOrder(f);
  const parts = onOrder > 0 ? ` · ${onOrder} on order` : "";
  return `${f.status === "QA" ? "Being checked before it goes back" : whenDue(f)}${parts}`;
}

/** Where a failing check's one muted action goes. */
export type CheckFix = "edit" | "parts" | "assets" | "complete";

interface MaintenanceCheck {
  key: string;
  text: string;
  tone: "error" | "warning" | "neutral";
  fix?: CheckFix;
}

export interface MaintenanceChecks {
  /** A closed job has no checks (it is done). */
  closed: boolean;
  total: number;
  clear: number;
  /** Only what needs a look, most serious first. */
  items: MaintenanceCheck[];
}

/** A stored calendar day (UTC midnight) as the org's weekday-day-month label. */
const dayLabel = (ms: number, config: FormatConfig = DEFAULT_FORMAT_CONFIG): string => formatWeekdayDayMonth(ms, config, "UTC");

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Each check answers with the one item that needs a look, or `null` when it is clear. */
function assetsCheck(f: MaintenanceFacts): MaintenanceCheck | null {
  return f.assetCount === 0 ? { key: "assets", text: "No gear is linked to this job", tone: "error", fix: "edit" } : null;
}

function dateCheck(f: MaintenanceFacts): MaintenanceCheck | null {
  if (f.scheduledDate == null) return { key: "date", text: "No date is set", tone: "warning", fix: "edit" };
  if (!isOverdueMaintenance({ status: f.status, scheduledDate: f.scheduledDate }, f.now)) return null;
  return { key: "date", text: `${plural(daysOverdue(f.scheduledDate, f.now), "day")} overdue (was ${dayLabel(f.scheduledDate, f.format)})`, tone: "error", fix: "complete" };
}

function partsCheck(f: MaintenanceFacts): MaintenanceCheck | null {
  const p = f.parts;
  if (p == null) return { key: "parts", text: "Parts not checked", tone: "neutral", fix: "parts" };
  if (p.late > 0) return { key: "parts", text: `${plural(p.late, "part")} past ETA`, tone: "warning", fix: "parts" };
  if (p.onOrder === 0) return null;
  const eta = p.nextEta != null ? ` · next ${dayLabel(p.nextEta, f.format)}` : "";
  return { key: "parts", text: `${plural(p.onOrder, "part")} on order${eta}`, tone: "warning", fix: "parts" };
}

function assignedCheck(f: MaintenanceFacts): MaintenanceCheck | null {
  return f.assigned ? null : { key: "assigned", text: "Nobody is assigned", tone: "neutral", fix: "edit" };
}

const CHECKS = [assetsCheck, dateCheck, partsCheck, assignedCheck] as const;
const TONE_RANK = { error: 0, warning: 1, neutral: 2 } as const;

/** The four checks: it has gear, it has a date that is not past, its parts are in, someone owns it. */
export function maintenanceChecks(f: MaintenanceFacts): MaintenanceChecks {
  if (!isOpenMaintenance(f.status)) return { closed: true, total: 0, clear: 0, items: [] };
  const items = CHECKS.map((check) => check(f)).filter((i): i is MaintenanceCheck => i !== null);
  items.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone]);
  return { closed: false, total: CHECKS.length, clear: CHECKS.length - items.length, items };
}
