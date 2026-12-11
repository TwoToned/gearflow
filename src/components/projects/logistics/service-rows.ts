/**
 * Shared, pure facts about a Logistics service the day cards, the print runsheet and the tab's money
 * line read: its status as a dot-word value, a crew member's name, the plain where-line, and what the
 * cost view may show. No hooks, no JSX.
 */
import { SERVICE_STATUS_LABELS } from "@/lib/constants/services";
import { isClientServiceType } from "../../../../convex/lib/serviceTypes";
import { truckText, type LogisticsAssignment, type LogisticsService } from "@/lib/logistics-model";
import type { StatusValue, TotalLine } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";

export const serviceStatusValue = (s: LogisticsService): StatusValue => ({
  label: SERVICE_STATUS_LABELS[s.status] ?? s.status,
  intent: getStatusIntent("service", s.status),
  outline: s.status === "COMPLETED" || s.status === "CANCELLED",
});

export const personName = (a: LogisticsAssignment): string => `${a.crewMember.firstName} ${a.crewMember.lastName}`;

/** Where, as one muted line (the print runsheet): address · truck · vehicle · trips. */
export function whereLine(s: LogisticsService, opts: { truck?: boolean } = {}): string {
  const truck = opts.truck === false ? "" : truckText(s);
  // A client pick up / drop off happens at our counter: no truck, no trips.
  if (isClientServiceType(s.type)) {
    return [s.address, truck, s.clientContactName, s.clientContactPhone, s.clientVehicle].filter(Boolean).join(" · ");
  }
  const trips = s.numberOfTrips && s.numberOfTrips > 1 ? `${s.numberOfTrips} trips` : "";
  return [s.address, truck, s.vehicleDescription, trips].filter(Boolean).join(" · ");
}

/**
 * What the tab's cost view may show — decided by what the SERVER sent, never by
 * the client's role. The headline's cost / margin is JOB cost (the summary's
 * `internalTotal`, present for a caller with job cost: invoice:read, not a
 * noFinancials key — owner ruling 2026-11-24). A row's own cost is individual
 * pay (each service's `costTotal`, present only above the pay line).
 * `Show cost` is offered when either exists; each part shows only what came.
 */
export function logisticsCostView(
  summary: { internalTotal?: number } | undefined,
  services: readonly Pick<LogisticsService, "costTotal">[],
  toggledOn: boolean,
): { canSeeCost: boolean; footer: boolean; rows: boolean } {
  const jobCost = summary?.internalTotal !== undefined;
  const rowCost = services.some((s) => s.costTotal !== undefined);
  return { canSeeCost: jobCost || rowCost, footer: toggledOn && jobCost, rows: toggledOn && rowCost };
}

/** The job's logistics money: On quote, then (with Show cost) Cost and Margin. The headline prints these words. */
export function logisticsTotalLines(
  summary: { serviceCount: number; onDocumentsTotal: number; internalTotal?: number } | undefined,
  showCost: boolean,
): TotalLine[] {
  if (!summary || summary.serviceCount === 0) return [];
  // Nothing priced is blank (`—`), never `$0` ("$0 is a PRICE", CLAUDE.md).
  const blankIfZero = (n: number): number | null => (n > 0 ? n : null);
  const lines: TotalLine[] = [{ label: "On quote", amount: blankIfZero(summary.onDocumentsTotal) }];
  // The cost total is JOB cost, ABSENT for a caller without it: then no Cost and
  // no Margin line — never a $0, or a margin that back-solves the cost.
  if (showCost && summary.internalTotal !== undefined) {
    const margin = summary.onDocumentsTotal - summary.internalTotal;
    lines.push({ label: "Cost", amount: blankIfZero(summary.internalTotal) });
    lines.push({ label: "Margin", amount: summary.onDocumentsTotal > 0 || summary.internalTotal > 0 ? margin : null });
  }
  return lines;
}
