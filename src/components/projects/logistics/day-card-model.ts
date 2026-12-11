/**
 * The words the day-card layout prints (Logistics A, "One card per day", 2026-12): the headline, each
 * day's tag and summary, a service's one muted sub-line and its people. Pure (no hooks, no JSX), and
 * every figure comes from the ONE derivation in `@/lib/logistics-model` (`totalsOf` / `needsLine`,
 * `crewCellModel`, `dayChargeTotal`, `crewShort`): nothing here is stored or counted a second way.
 */
import {
  crewShort, dayChargeTotal, dayKeyOf, dayLabel, filledOf, needsLine, partialShortDays, TYPE_WORDS, truckText,
  type CrewCellModel, type DayGroup, type LogisticsService, type LogisticsTotals,
} from "@/lib/logistics-model";
import { shortDaysText } from "@/lib/crew-short-days";
import { isClientServiceType } from "../../../../convex/lib/serviceTypes";
import type { ScheduleSnapshot } from "./dates-sheet";

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const live = (services: readonly LogisticsService[]) => services.filter((s) => s.status !== "CANCELLED");

export interface LogisticsHeadline {
  /** `16 services over 6 days`, `2 services on Tue 21 Apr`. */
  title: string;
  /** `3 short of crew · 4 to offer`: what needs you (a button that filters to Needs crew). Empty when nothing does. */
  needs: string;
  /** `every crew call confirmed` once nothing needs you and crew are on; empty otherwise. */
  settled: string;
}

function spanText(services: readonly LogisticsService[]): string {
  const days = [...new Set(services.map((s) => dayKeyOf(s.date)).filter(Boolean))];
  if (days.length > 1) return ` over ${days.length} days`;
  return days.length === 1 ? ` on ${dayLabel(days[0])}` : "";
}

function settledText(t: LogisticsTotals): string {
  if (t.crew === 0) return "";
  return t.confirmedCrew === t.crew ? "every crew call confirmed" : `${t.confirmedCrew} of ${t.crew} crew confirmed`;
}

/** The tab's one headline: how much is planned, then what needs you (or that nothing does). */
export function logisticsHeadline(services: readonly LogisticsService[], totals: LogisticsTotals): LogisticsHeadline {
  const shown = live(services);
  const needs = needsLine(totals);
  return {
    title: shown.length ? plural(shown.length, "service") + spanText(shown) : "No services",
    needs,
    settled: needs ? "" : settledText(totals),
  };
}

const withTime = (word: string, time: string) => (time ? `${word} · ${time}` : word);

/** The amber word by a day's date: `Load in · 07:00`, `Load out`, `Load in and out` (from the job window). */
export function dayTag(key: string, schedule: ScheduleSnapshot): string {
  if (!key) return "";
  const isIn = key === (schedule.loadIn || schedule.rentalStart);
  const isOut = key === (schedule.loadOut || schedule.rentalEnd);
  if (isIn && isOut) return "Load in and out";
  if (isIn) return withTime("Load in", schedule.loadInTime);
  return isOut ? withTime("Load out", schedule.loadOutTime) : "";
}

export interface DaySummary {
  /** `3 services · 4 crew · 1 sub-hire stop`. */
  counts: string;
  /** The day's charge on the quote (never a cost); null when nothing that day is priced. */
  charge: number | null;
  /** How many more people the day's services need (each on its worst day). */
  needed: number;
}

export function daySummary(group: DayGroup): DaySummary {
  const services = live(group.services);
  const crew = services.reduce((n, s) => n + filledOf(s).length, 0);
  const stops = group.stops?.length ?? 0;
  const counts = [
    services.length > 0 || stops === 0 ? plural(services.length, "service") : "",
    crew ? `${crew} crew` : "",
    stops ? plural(stops, "sub-hire stop") : "",
  ].filter(Boolean);
  return { counts: counts.join(" · "), charge: dayChargeTotal(group.services), needed: services.reduce((n, s) => n + crewShort(s), 0) };
}

function tripsText(s: LogisticsService): string {
  return s.numberOfTrips && s.numberOfTrips > 1 ? `${s.numberOfTrips} trips` : "";
}

/** True when the service happens somewhere other than the job's venue (so its address is worth printing). */
export function isAway(s: LogisticsService, venueAddress: string): boolean {
  return !!s.address && s.address.trim() !== venueAddress.trim();
}

/**
 * The one muted line under a service's name: the type (unless the title already says it), the truck's own
 * time, `at <address>` only when it is not the venue (the headline names the venue once), then the vehicle
 * and trips, or for a client pick up / drop off who comes and in what.
 */
export function serviceSubLine(s: LogisticsService, venueAddress: string): string {
  const word = TYPE_WORDS[s.type];
  const type = s.title.trim().toLowerCase() === word.toLowerCase() ? "" : word;
  const where = isAway(s, venueAddress) ? `at ${s.address}` : "";
  const extra = isClientServiceType(s.type) ? [s.clientContactName, s.clientContactPhone, s.clientVehicle] : [s.vehicleDescription, tripsText(s)];
  return [type, truckText(s), where, ...extra].filter(Boolean).join(" · ");
}

/** `Peter Miller, Jayden Nawotka`, `Hanako Manning · A2`, three or more as `A, B +2`; empty with nobody on. */
export function peopleText(m: CrewCellModel): string {
  const names = m.people.map((p) => p.name);
  const shown = names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(", ");
  return shown ? [shown, m.role?.name].filter(Boolean).join(" · ") : "";
}

/** A run short on only some of its days names them (`Tue, Wed short`); empty for a one-day or an evenly short run. */
export function shortDaysWords(s: LogisticsService): string {
  const partial = partialShortDays(s);
  if (!partial.length || !s.date || !s.endDate) return "";
  return shortDaysText({ date: Date.parse(s.date), endDate: Date.parse(s.endDate), shortDays: partial.map((day) => ({ day })) });
}

/** The call's start for the phone row (`17:30`); the truck time for a transport run with no call window. */
export function startText(s: LogisticsService): string {
  return s.startTime ?? s.scheduledTime ?? "";
}

/** Google Maps directions to a point, or null without coordinates. */
export function directionsTo(latitude: number | null | undefined, longitude: number | null | undefined): string | null {
  if (latitude == null || longitude == null) return null;
  return "https://www.google.com/maps/dir/?api=1&destination=" + latitude + "," + longitude;
}

export function directionsHref(s: LogisticsService): string | null {
  return directionsTo(s.latitude, s.longitude);
}
