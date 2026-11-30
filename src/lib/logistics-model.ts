/**
 * Pure derivations for the Job › Logistics tab (UX Phase 5, spec §8): lanes,
 * the "needs you" counts, day grouping, call-time text and the date-move plan.
 * Everything here is derived from the services the page already loads and is
 * never stored (R-3.1) — the tab, the phone day mode and the footer all read
 * these one definitions.
 */
import { isFilledAssignmentStatus } from "@/lib/crew-assignment-status";

import type { ServiceTypeValue } from "../../convex/lib/serviceTypes";
import { crewShortfallByDay, serviceDays, type CrewShortfall } from "../../convex/lib/crewShortfall";

export type ServiceType = ServiceTypeValue;
export type ServiceStatus = "PLANNED" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

export interface LogisticsAssignment {
  id: string;
  status: string;
  /** Preferred crew for this job (a flag on the call). */
  preferred?: boolean;
  /** ABSENT when the caller can't see crew pay (the server strips it). */
  estimatedCost?: number | null;
  /** The call's own days (ISO), for the per-day crew gap. */
  startDate?: string | null;
  endDate?: string | null;
  /** The per-assignment rate inputs the service sheet's rate table edits. */
  rateOverride?: number | null;
  rateType?: string | null;
  estimatedHours?: number | null;
  /** What the rate cascade resolves to (`$450` per `resolvedRateType`); ABSENT below the pay line. */
  resolvedRate?: number;
  resolvedRateType?: string;
  crewMember: { id: string; firstName: string; lastName: string; image: string | null };
}

export interface LogisticsService {
  id: string;
  type: ServiceType;
  title: string;
  /** ISO string (server actions serialise dates). */
  date: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  scheduledTime: string | null;
  status: ServiceStatus;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  notes?: string | null;
  vehicleDescription: string | null;
  numberOfTrips?: number | null;
  /** Client pick up / drop off: who comes to the counter (UX 5b). */
  clientContactName?: string | null;
  clientContactPhone?: string | null;
  clientVehicle?: string | null;
  lineTotal: number | null;
  /** ABSENT below the crew-pay line (it rolls up the crew's pay): then no cost or margin renders. */
  costTotal?: number | null;
  crewCountRequired: number | null;
  crewRole: { id: string; name: string; color: string | null } | null;
  crewAssignments: LogisticsAssignment[];
}

export const LANES = ["all", "transport", "site", "labour", "needs"] as const;
export type Lane = (typeof LANES)[number];
export const LANE_LABELS: Record<Lane, string> = {
  all: "All",
  transport: "Transport",
  site: "Site",
  labour: "Labour",
  needs: "Needs crew",
};

const TYPE_LANE: Record<ServiceType, Exclude<Lane, "all" | "needs">> = {
  DELIVERY: "transport",
  PICKUP: "transport",
  CLIENT_PICKUP: "transport",
  CLIENT_DROPOFF: "transport",
  BUMP_IN: "site",
  BUMP_OUT: "site",
  MISC: "site",
  LABOUR: "labour",
};

/** Words for the type; the same labels `SERVICE_TYPE_LABELS` carries, sentence case. */
export const TYPE_WORDS: Record<ServiceType, string> = {
  DELIVERY: "Delivery",
  PICKUP: "Pickup",
  CLIENT_PICKUP: "Client pick up",
  CLIENT_DROPOFF: "Client drop off",
  BUMP_IN: "Bump in",
  BUMP_OUT: "Bump out",
  LABOUR: "Labour",
  MISC: "Misc",
};

const ISO_DAY = (v: string | null): string => (v ? new Date(v).toISOString().slice(0, 10) : "");
export const dayKeyOf = ISO_DAY;

function laneOf(type: ServiceType): Exclude<Lane, "all" | "needs"> {
  return TYPE_LANE[type];
}

// ─── Crew state (derived) ───────────────────────────────────────────────────

export const filledOf = (s: LogisticsService): LogisticsAssignment[] =>
  s.crewAssignments.filter((a) => isFilledAssignmentStatus(a.status));

const msOf = (v: string | Date | null | undefined): number | null => (v == null ? null : new Date(v).getTime());

/** The minimal service shape the crew gap reads (Logistics rows and the plain service rows both fit). */
export interface CrewGapService {
  date: string | Date | null;
  endDate: string | Date | null;
  crewCountRequired: number | null;
  crewAssignments: readonly { status: string | null; startDate?: string | Date | null; endDate?: string | Date | null }[];
}

/**
 * The service's crew gap, PER DAY — THE one rule, `crewShortfallByDay`
 * (`convex/lib/crewShortfall.ts`), the same the planner, the Overbookings
 * board and the readiness check read. A call fills only the days it covers;
 * DECLINED/CANCELLED fill nothing. Null when the service states no need.
 */
export function crewGap(s: CrewGapService): CrewShortfall | null {
  return crewShortfallByDay(
    { date: msOf(s.date), endDate: msOf(s.endDate), crewCountRequired: s.crewCountRequired },
    s.crewAssignments.map((a) => ({ status: a.status, startDate: msOf(a.startDate), endDate: msOf(a.endDate) })),
  );
}

/** The run's days that are short while others are filled (empty for a one-day or an evenly short run). */
export function partialShortDays(s: CrewGapService): number[] {
  const gap = crewGap(s);
  if (!gap || gap.shortDays.length === 0) return [];
  const all = serviceDays({ date: msOf(s.date), endDate: msOf(s.endDate) });
  return gap.shortDays.length < all.length ? gap.shortDays.map((d) => d.day) : [];
}

/** How many more people the service needs on its WORST day. A cancelled service needs nobody. */
export function crewShort(s: LogisticsService): number {
  if (s.status === "CANCELLED") return 0;
  return crewGap(s)?.shortfall ?? 0;
}

const countStatus = (s: LogisticsService, status: string): number =>
  s.crewAssignments.filter((a) => a.status === status).length;
export const toOffer = (s: LogisticsService): number => countStatus(s, "PENDING");
const unanswered = (s: LogisticsService): number => countStatus(s, "OFFERED");

export interface LogisticsTotals {
  services: number;
  crew: number;
  confirmedCrew: number;
  servicesShort: number;
  toOffer: number;
  unanswered: number;
}

export function totalsOf(services: LogisticsService[]): LogisticsTotals {
  const live = services.filter((s) => s.status !== "CANCELLED");
  const filled = live.flatMap(filledOf);
  return {
    services: live.length,
    crew: filled.length,
    confirmedCrew: filled.filter((a) => a.status === "CONFIRMED" || a.status === "COMPLETED").length,
    servicesShort: live.filter((s) => crewShort(s) > 0).length,
    toOffer: live.reduce((n, s) => n + toOffer(s), 0),
    unanswered: live.reduce((n, s) => n + unanswered(s), 0),
  };
}

/** `3 short of crew · 4 to offer · 1 unanswered`; empty when nothing needs you. */
export function needsLine(t: LogisticsTotals): string {
  const parts: string[] = [];
  if (t.servicesShort) parts.push(`${t.servicesShort} short of crew`);
  if (t.toOffer) parts.push(`${t.toOffer} to offer`);
  if (t.unanswered) parts.push(`${t.unanswered} unanswered`);
  return parts.join(" · ");
}

export function inLane(s: LogisticsService, lane: Lane): boolean {
  if (lane === "all") return true;
  if (lane === "needs") return crewShort(s) > 0 || toOffer(s) > 0 || unanswered(s) > 0;
  return laneOf(s.type) === lane;
}

// ─── Days ───────────────────────────────────────────────────────────────────

/** A derived, read-only sub-hire collect/return stop (built by `logistics-transport.ts`). */
export interface TransportStop {
  /** `<orderId>:collect` / `<orderId>:return`; stable across renders. */
  id: string;
  subHireId: string;
  kind: "collect" | "return";
  /** `YYYY-MM-DD`. */
  day: string;
  /** `Collect from Acme Hire` / `Return to Acme Hire`. */
  title: string;
  orderNumber: string;
}

export interface DayGroup {
  /** `YYYY-MM-DD`, or "" for unscheduled. */
  key: string;
  services: LogisticsService[];
  /** Derived sub-hire collect/return stops on this day (`mergeStops`); absent when none. */
  stops?: TransportStop[];
}

const timeOf = (s: LogisticsService): string => s.startTime ?? s.scheduledTime ?? "99:99";

/** Services grouped by their start day, days ascending, unscheduled last, then by call time. */
export function groupByDay(services: LogisticsService[]): DayGroup[] {
  const map = new Map<string, LogisticsService[]>();
  for (const s of services) {
    const k = dayKeyOf(s.date);
    map.set(k, [...(map.get(k) ?? []), s]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([key, list]) => ({ key, services: [...list].sort((x, y) => timeOf(x).localeCompare(timeOf(y))) }));
}

/** The call window: `08:00 – 16:00`, or just the start, or a truck time for transport. */
export function whenText(s: LogisticsService): string {
  if (s.startTime) return s.endTime ? `${s.startTime} – ${s.endTime}` : s.startTime;
  if (s.scheduledTime) return s.scheduledTime;
  return "";
}

/** The truck's own time for transport (`drop 07:00` / `collect 06:00`). */
export function truckText(s: LogisticsService): string {
  if (!s.scheduledTime) return "";
  if (s.type === "DELIVERY") return `drop ${s.scheduledTime}`;
  if (s.type === "PICKUP") return `collect ${s.scheduledTime}`;
  if (s.type === "CLIENT_PICKUP") return `client collects ${s.scheduledTime}`;
  if (s.type === "CLIENT_DROPOFF") return `client drops ${s.scheduledTime}`;
  return "";
}

/** Default start day for a new service of `type`, from the project window (`YYYY-MM-DD` or ""). */
export function defaultServiceDay(type: ServiceType | null, w: { start: string; end: string }): string {
  switch (type) {
    case "PICKUP":
    case "CLIENT_DROPOFF":
    case "BUMP_OUT":
      return w.end || w.start;
    default:
      return w.start || w.end;
  }
}

// ─── Moving the window (linked re-timing) ───────────────────────────────────

const DAY_MS = 86_400_000;

/** Whole days from one `YYYY-MM-DD` to another (positive = later). */
export function daysBetween(from: string, to: string): number {
  if (!from || !to) return 0;
  return Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS);
}

export interface ShiftMove {
  offsetDays: number;
  serviceIds: string[];
}

/**
 * Which services follow which end of the window: delivery and bump in follow
 * load in; bump out and pickup follow load out. Labour and misc stay put (they
 * span the job; the user moves them by hand). Cancelled and undated services
 * stay put. Empty groups and zero offsets are dropped.
 */
export function planShift(
  services: LogisticsService[],
  moved: { loadInDays: number; loadOutDays: number },
): ShiftMove[] {
  const follows = (types: ServiceType[]) =>
    services.filter((s) => s.date && s.status !== "CANCELLED" && types.includes(s.type)).map((s) => s.id);
  return [
    { offsetDays: moved.loadInDays, serviceIds: follows(["DELIVERY", "CLIENT_PICKUP", "BUMP_IN"]) },
    { offsetDays: moved.loadOutDays, serviceIds: follows(["BUMP_OUT", "PICKUP", "CLIENT_DROPOFF"]) },
  ].filter((m) => m.offsetDays !== 0 && m.serviceIds.length > 0);
}

export const reverseMoves = (moves: ShiftMove[]): ShiftMove[] =>
  moves.map((m) => ({ ...m, offsetDays: -m.offsetDays }));

// ─── Words for a day ────────────────────────────────────────────────────────

const dayFmt = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const dayShortFmt = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });

/** `Tue 11 Nov` (service dates are UTC-midnight days), or `Unscheduled`. */
export function dayLabel(key: string): string {
  return key ? dayFmt.format(new Date(key)).replace(",", "") : "Unscheduled";
}

/** `11 Nov`: the compact form the phone day chips use. */
export function dayShortLabel(key: string): string {
  return key ? dayShortFmt.format(new Date(key)) : "";
}

/** `Wed 12 – Fri 14 Nov`: weekdays on both ends, the month once when it is shared. */
export function dayRangeLabel(a: string, b: string): string {
  if (!a || !b || a === b) return dayLabel(a || b).replace("Unscheduled", "");
  const start = dayLabel(a);
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  return `${sameMonth ? start.split(" ").slice(0, 2).join(" ") : start} – ${dayLabel(b)}`;
}

/** `3 days`: the inclusive calendar span of the rental; blank for a single day or no window. */
export function daySpanLabel(a: string, b: string): string {
  if (!a || !b || a === b) return "";
  const days = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
  return days > 1 ? `${days} days` : "";
}

// ─── Pick crew ──────────────────────────────────────────────────────────────

/** Preferred, available, pencilled, booked (spec §8). `null` = nothing to say = available. */
export function crewPickRank(severity: "hard" | "soft" | "preferred" | null): number {
  switch (severity) {
    case "preferred": return 0;
    case null: return 1;
    case "soft": return 2;
    case "hard": return 3;
  }
}

/**
 * The warehouse counter a client collects from / returns to: the org's default
 * location, else its first WAREHOUSE-type one, else nothing (the sheet then asks
 * for a warehouse location). Snapshotted onto the service at create so old
 * documents never change when the location is later edited.
 */
export function counterLocation<L extends { isDefault?: boolean | null; type?: string | null; address?: string | null }>(
  locations: L[] | undefined,
): L | null {
  const withAddress = (locations ?? []).filter((l) => !!l.address);
  return withAddress.find((l) => l.isDefault) ?? withAddress.find((l) => l.type === "WAREHOUSE") ?? null;
}

/** The warehouse display's words for a client pick up / drop off (one source; the display shows no truck). */
export const HANDOVER_TILE_WORDS = { CLIENT_PICKUP: "Client collects", CLIENT_DROPOFF: "Client returns" } as const;

/** The org's Warehouse crew role (by name, case-insensitive): the default for the counter staff. */
export function warehouseRoleId(roles: { id: string; name: string; isActive?: boolean }[] | undefined): string | null {
  return (roles ?? []).find((r) => r.isActive !== false && r.name.trim().toLowerCase() === "warehouse")?.id ?? null;
}

// ─── Crew rows under a service (spec §8 expanded crew) ───────────────────────

/**
 * A crew call's rate with its unit: `$450/day`, `$55/hr`, `$300 flat`. ABSENT (null)
 * when the server withheld pay (`resolvedRate` is stripped below the pay line) and
 * when nothing resolved (0): never a `$0`. Individual crew pay: the caller already
 * decided visibility by what it sent.
 */
export function rateText(a: Pick<LogisticsAssignment, "resolvedRate" | "resolvedRateType">): string | null {
  const rate = a.resolvedRate;
  if (rate === undefined || rate === null || !(rate > 0)) return null;
  const amount = Number.isInteger(rate) ? `$${rate}` : `$${rate.toFixed(2)}`;
  switch (a.resolvedRateType) {
    case "HOURLY":
      return `${amount}/hr`;
    case "FLAT":
      return `${amount} flat`;
    default:
      return `${amount}/day`;
  }
}

/** The service row's crew cell, derived (never stored): the role, who is on it, the count and the gaps. */
export interface CrewCellModel {
  role: { name: string; color: string | null } | null;
  /** Everyone still on the call (declined / cancelled drop off), in assignment order. */
  people: { id: string; name: string; image: string | null; status: string }[];
  /** `3 of 4`, or just `3` when no need is stated; `no crew` when neither. */
  count: string;
  needed: number;
  toOffer: number;
}

export function crewCellModel(s: LogisticsService): CrewCellModel {
  const need = s.crewCountRequired ?? 0;
  const gap = crewGap(s);
  const filled = filledOf(s).length;
  const count = need > 0 ? `${gap ? gap.filled : filled} of ${need}` : filled > 0 ? `${filled}` : "no crew";
  return {
    role: s.crewRole ? { name: s.crewRole.name, color: s.crewRole.color } : null,
    people: s.crewAssignments
      .filter((a) => a.status !== "DECLINED" && a.status !== "CANCELLED")
      .map((a) => ({ id: a.id, name: `${a.crewMember.firstName} ${a.crewMember.lastName}`, image: a.crewMember.image, status: a.status })),
    count,
    needed: crewShort(s),
    toOffer: toOffer(s),
  };
}

/** The toolbar search: a service matches on title, address, notes, type word, role or anyone on its crew. */
export function matchesQuery(s: LogisticsService, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    s.title, s.address, s.notes, TYPE_WORDS[s.type], s.crewRole?.name, s.vehicleDescription, s.clientContactName,
    ...s.crewAssignments.map((a) => `${a.crewMember.firstName} ${a.crewMember.lastName}`),
  ];
  return hay.some((h) => !!h && h.toLowerCase().includes(needle));
}

/** A day's total on the quote: the sum of its services' charge (never a cost; blank when nothing is priced). */
export function dayChargeTotal(services: readonly LogisticsService[]): number | null {
  const sum = services.filter((s) => s.status !== "CANCELLED").reduce((n, s) => n + (s.lineTotal != null && Number(s.lineTotal) > 0 ? Number(s.lineTotal) : 0), 0);
  return sum > 0 ? sum : null;
}
