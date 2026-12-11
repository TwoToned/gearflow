import { DASHBOARD_LINKS, type DashboardLink } from "@/lib/dashboard-links";
import { HOME_UPCOMING_LIMIT } from "../../convex/lib/jobStatusGroups";

/**
 * Home's words (Home B, "Out, next, waiting on", FEATUREDOCS/81). Pure, so the
 * headline, the empty states and the gating are testable without a Convex
 * client. Every figure comes from a read that already exists; nothing here is
 * stored. An idle fact is ABSENT (null / no row), never `0` or "None".
 */

/** Next looks this far ahead. */
const NEXT_WINDOW_DAYS = 21;
/** Next lists at most this many jobs; the rest are counted in its tail line. */
const NEXT_ROWS = 4;
/** The footer's returns line counts this far back. */
export const RETURNS_WINDOW_DAYS = 3;

const DAY_MS = 86_400_000;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const figure = (n: number, truncated?: boolean) => `${n}${truncated ? "+" : ""}`;

// ─── Header and Out now ──────────────────────────────────────────────────

/** A figure and the words after it: `57` + `items late back`. A phone row prints them apart. */
export interface CountWords {
  count: string;
  noun: string;
}

/** `57 items late back` (red on the page), or null when nothing is late. */
export function lateWords(lines: number, truncated?: boolean): CountWords | null {
  if (lines <= 0) return null;
  return { count: figure(lines, truncated), noun: plural(lines, "item late back", "items late back") };
}

export const joinWords = (w: CountWords) => `${w.count} ${w.noun}`;

/**
 * The page's ONE headline: the floor in words, then what is late back.
 * `A quiet floor, 57 items late back` · `3 jobs out` · `A quiet floor`.
 */
export function homeHeadline(f: { jobsOut: number; lateItems: number; lateTruncated?: boolean }): string {
  const floor = f.jobsOut === 0 ? "A quiet floor" : `${f.jobsOut} ${plural(f.jobsOut, "job", "jobs")} out`;
  const late = lateWords(f.lateItems, f.lateTruncated);
  return late ? `${floor}, ${joinWords(late)}` : floor;
}

/** Out now's number and the line under it: `0 jobs` / `Nothing is on a live job today`. */
export function outNowWords(jobsOut: number): CountWords & { sub: string } {
  return {
    count: String(jobsOut),
    noun: plural(jobsOut, "job", "jobs"),
    sub: jobsOut === 0 ? "Nothing is on a live job today" : plural(jobsOut, "On a live job today", "On live jobs today"),
  };
}

/**
 * Why the late items are late, in one line: `Their jobs have ended · 1 closed job still has gear out`.
 * The closed figure is JOBS (`overdueClosedJobs`, the shared rule in `convex/lib/overdueReturns.ts`).
 */
export function lateReason(lines: number, closedJobs: number | undefined): string {
  const ended = plural(lines, "Its job has ended", "Their jobs have ended");
  if (!closedJobs || closedJobs <= 0) return ended;
  return `${ended} · ${closedJobs} closed ${plural(closedJobs, "job still has", "jobs still have")} gear out`;
}

/**
 * `52 of 148` + `gear items are out of the building`: the Assets page's own figure (asset ROWS,
 * `assetRows`, never bulk units). Absent while nothing is out.
 */
export function gearOutWords(s: { out: number; rows: number; rowsTruncated?: boolean }): { figure: string; text: string } | null {
  if (s.out <= 0 || s.rows <= 0) return null;
  return {
    figure: `${s.out} of ${figure(s.rows, s.rowsTruncated)}`,
    text: plural(s.rows, "gear item is out of the building", "gear items are out of the building"),
  };
}

// ─── Next ────────────────────────────────────────────────────────────────

export interface UpcomingLike {
  rentalStartDate?: string | number | null;
}

/**
 * The jobs going out in the next three weeks, from `dashboardLists.upcoming` (quoted and booked, soonest
 * first, one past `HOME_UPCOMING_LIMIT`). `more` is the in-window jobs past the shown rows; it is a floor
 * (`moreIsFloor`) when the read was cut and every row it returned was still inside the window.
 */
export function nextJobs<T extends UpcomingLike>(upcoming: T[], now: number): { rows: T[]; more: number; moreIsFloor: boolean } {
  const end = now + NEXT_WINDOW_DAYS * DAY_MS;
  const inWindow = upcoming.filter((j) => j.rentalStartDate != null && new Date(j.rentalStartDate).getTime() < end);
  const rows = inWindow.slice(0, NEXT_ROWS);
  const readCut = upcoming.length > HOME_UPCOMING_LIMIT;
  return { rows, more: inWindow.length - rows.length, moreIsFloor: readCut && inWindow.length === upcoming.length };
}

/** The line under Next's rows. */
export function nextTail(n: { shown: number; more: number; moreIsFloor: boolean }): string {
  if (n.shown === 0) return "Nothing goes out in the next 3 weeks.";
  if (n.more <= 0) return "Nothing else in the next 3 weeks.";
  return `${figure(n.more, n.moreIsFloor)} more in the next 3 weeks.`;
}

// ─── Waiting on ──────────────────────────────────────────────────────────

export interface WaitingRow {
  key: "clients" | "money" | "crew";
  /** The desktop row's label column. */
  label: string;
  /** The figure (`3`, `200+`). */
  count: string;
  /** The words after the figure (`quotes with clients`). */
  noun: string;
  /** One fact (`$337.15 quoted`). Absent when the viewer can't see money or there is none. */
  fact?: string;
  tone: "neutral" | "warning";
  /** Absent when the role can't open the list (the row stays, unlinked). */
  link?: DashboardLink;
}

export interface WaitingOnInput {
  /** `financeHub.hubCounts.quotes.sent` (null/undefined = not readable or loading). */
  quotesSent?: number;
  quotesApprox?: boolean;
  /** The hub's own `Quoted` money word, already formatted; absent below the job-cost line. */
  quotedAmount?: string;
  invoicesOverdue?: number;
  invoicesApprox?: boolean;
  /** The hub's own `Overdue` money word; absent below the job-cost line. */
  overdueAmount?: string;
  /** `dashboardLists.pendingCrewOffers`. */
  crewOffers?: number;
  canOpen: (link: DashboardLink) => boolean;
}

function waitingRow(
  key: WaitingRow["key"],
  label: string,
  n: number | undefined,
  noun: [string, string],
  link: DashboardLink,
  extra: { truncated?: boolean; fact?: string; tone?: WaitingRow["tone"]; canOpen: WaitingOnInput["canOpen"] },
): WaitingRow | null {
  if (!n || n <= 0) return null;
  return {
    key,
    label,
    count: figure(n, extra.truncated),
    noun: plural(n, noun[0], noun[1]),
    tone: extra.tone ?? "neutral",
    ...(extra.fact ? { fact: extra.fact } : {}),
    ...(extra.canOpen(link) ? { link } : {}),
  };
}

/** Clients · Money · Crew, in that order. A row with nothing waiting is absent. */
export function waitingOnRows(i: WaitingOnInput): WaitingRow[] {
  return [
    waitingRow("clients", "Clients", i.quotesSent, ["quote with a client", "quotes with clients"], DASHBOARD_LINKS.quotesSent, {
      truncated: i.quotesApprox,
      fact: i.quotedAmount ? `${i.quotedAmount} quoted` : undefined,
      canOpen: i.canOpen,
    }),
    waitingRow("money", "Money", i.invoicesOverdue, ["invoice overdue", "invoices overdue"], DASHBOARD_LINKS.invoicesOverdue, {
      truncated: i.invoicesApprox,
      fact: i.overdueAmount ? `${i.overdueAmount} still owed` : undefined,
      tone: "warning",
      canOpen: i.canOpen,
    }),
    waitingRow("crew", "Crew", i.crewOffers, ["offer with no answer", "offers with no answer"], DASHBOARD_LINKS.crewOffers, { canOpen: i.canOpen }),
  ].filter((r): r is WaitingRow => r !== null);
}

// ─── Footer ──────────────────────────────────────────────────────────────

/** `6 crew booked`, or null with none. */
export function crewBookedWords(activeCrew: number | undefined): string | null {
  return activeCrew && activeCrew > 0 ? `${activeCrew} crew booked` : null;
}

/** `9 returns in the last 3 days`, or null with none. */
export function recentReturnsWords(r: { count: number; truncated: boolean } | null | undefined): string | null {
  if (!r || r.count <= 0) return null;
  return `${figure(r.count, r.truncated)} ${plural(r.count, "return", "returns")} in the last ${RETURNS_WINDOW_DAYS} days`;
}
