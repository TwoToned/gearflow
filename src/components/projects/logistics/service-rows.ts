/**
 * Maps the Logistics data set to the one row (`LineRowData`, spec §5.1). Both
 * renderings — the desktop timeline and the phone day cards — read the same
 * facts from here, so "one rendering of one data set" (D4) holds by
 * construction. Pure: no hooks, no JSX.
 */
import { SERVICE_STATUS_LABELS } from "@/lib/constants/services";
import { isClientServiceType } from "../../../../convex/lib/serviceTypes";
import {
  crewGap, crewShort, filledOf, partialShortDays, TYPE_WORDS, truckText, whenText,
  type LogisticsAssignment, type LogisticsService,
} from "@/lib/logistics-model";
import { shortDaysText } from "@/lib/crew-short-days";
import type { LeadColumn } from "@/components/ui/line-row";
import { factText } from "@/lib/primitives/facts";
import type { ReactNode } from "react";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData, StatusValue, TotalLine } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";

/**
 * Crew · Charge · Status. When is the LEAD column before the title (L3, `timeline.tsx`); Item is the title column. The cost and margin
 * live UNDER the charge (`cost $380 · 37%`), not in columns of their own.
 */
export function logisticsColumns(): FactColumn[] {
  return [
    { id: "crew", header: "Crew" },
    { id: "charge", header: "Charge", align: "end" },
    { id: "status", header: "Status" },
  ];
}

/** When is the FIRST column (L3): a service's own When cell, and a crew child's window. Phone has no columns. */
export const logisticsLeadColumn: LeadColumn = {
  header: "When",
  cell: (row) => row.cells?.when ?? (row.facts.when ? factText(row.facts.when) : null),
};

export const serviceStatusValue = (s: LogisticsService): StatusValue => ({
  label: SERVICE_STATUS_LABELS[s.status] ?? s.status,
  intent: getStatusIntent("service", s.status),
  outline: s.status === "COMPLETED" || s.status === "CANCELLED",
});

export const personName = (a: LogisticsAssignment): string => `${a.crewMember.firstName} ${a.crewMember.lastName}`;

/** Where, folded under the title as one muted line: address · truck · vehicle · trips. */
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
 * `3 of 4`, `2 needed`, or `no crew`; the role leads when the service names one.
 * The count is the WORST day's (the per-day rule, `crewGap`), and a run short on
 * only some days names them: `Rigger · 0 of 1 · Tue, Wed short`.
 */
export function crewText(s: LogisticsService): string {
  const filled = filledOf(s).length;
  const need = s.crewCountRequired ?? 0;
  const role = s.crewRole?.name;
  if (need <= 0 && filled === 0) return "no crew";
  const gap = crewGap(s);
  const count = need > 0 ? `${gap ? gap.filled : filled} of ${need}` : `${filled}`;
  const partial = partialShortDays(s);
  const days = partial.length ? shortDaysText({ date: Date.parse(s.date!), endDate: Date.parse(s.endDate!), shortDays: partial.map((day) => ({ day })) }) : "";
  return [role, count, days].filter(Boolean).join(" · ");
}

const margin = (s: LogisticsService): number | null =>
  s.lineTotal != null && s.costTotal != null ? Number(s.lineTotal) - Number(s.costTotal) : null;

/** Charge column: the price, `internal` when only a cost exists, blank otherwise (never $0). */
function chargeFact(s: LogisticsService): Fact {
  if (s.lineTotal != null && Number(s.lineTotal) > 0) return { kind: "money", amount: Number(s.lineTotal) };
  if (s.costTotal != null && Number(s.costTotal) > 0) return { kind: "text", label: "internal" };
  return { kind: "money", amount: null };
}

/** The type as a muted tag, unless the title already says it (`Delivery · Delivery` is noise). */
function typeTag(s: LogisticsService): string[] | undefined {
  const word = TYPE_WORDS[s.type];
  return s.title.trim().toLowerCase() === word.toLowerCase() ? undefined : [word];
}

/**
 * A crew call under its service. Its cost cell exists only when the server sent
 * the cost: below the pay line `estimatedCost` is ABSENT (`redactServiceCrewPay`),
 * and so is the cell — never a blank or a $0 standing in for pay (B-2).
 */
function crewChild(a: LogisticsAssignment): LineRowData {
  const facts: Record<string, Fact> = { status: { kind: "text", label: assignmentStatusLabels[a.status] ?? a.status } };
  if (a.estimatedCost !== undefined) facts.charge = { kind: "money", amount: a.estimatedCost != null && a.estimatedCost > 0 ? a.estimatedCost : null };
  return { id: a.id, kind: "crew", title: personName(a), tags: a.preferred ? ["preferred"] : undefined, facts };
}

/**
 * What the tab's cost view may show — decided by what the SERVER sent, never by
 * the client's role. The footer's Cost / Margin is JOB cost (the summary's
 * `internalTotal`, present for a caller with job cost: invoice:read, not a
 * noFinancials key — owner ruling 2026-11-24). A row's own cost and margin is
 * individual pay (each service's `costTotal`, present only above the pay line).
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

/** The Logistics footer: On quote, then (with Show cost) Cost and Margin. */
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

type RowOpts = {
  menu?: ActionMenuSpec;
  showCost: boolean;
  onOpen?: () => void;
  /** Desktop cell overrides (the crew cell, the status menu); `facts` still feed the phone and the tests. */
  cells?: Record<string, ReactNode>;
  /** Replaces the plain crew children (the interactive ones, with their menus and footer). */
  crewChildren?: LineRowData[];
  /** Replaces the plain-text where-line (the pin and Directions link version). */
  subtitle?: ReactNode;
};

/** When · Crew · Charge, plus Cost and Margin only when asked for AND the server sent the cost. */
function serviceFacts(s: LogisticsService, showCost: boolean): Record<string, Fact> {
  const facts: Record<string, Fact> = {
    when: { kind: "time", at: whenText(s) || "—" },
    crew: { kind: "text", label: crewText(s) },
    charge: chargeFact(s),
  };
  if (showCost && s.costTotal !== undefined) {
    facts.cost = { kind: "money", amount: s.costTotal != null && Number(s.costTotal) > 0 ? Number(s.costTotal) : null };
    facts.margin = { kind: "money", amount: margin(s) };
  }
  return facts;
}

/** Where, then the service's own note, as the one muted line under the title. */
function serviceSubtitle(s: LogisticsService, truckInWhen: boolean): string | undefined {
  return [whereLine(s, { truck: !truckInWhen }), s.notes?.trim()].filter(Boolean).join(" · ") || undefined;
}

export function serviceRow(s: LogisticsService, opts: RowOpts): LineRowData {
  const short = crewShort(s);
  return {
    id: s.id,
    kind: "service",
    title: s.title,
    subtitle: opts.subtitle !== undefined ? opts.subtitle : serviceSubtitle(s, !!opts.cells?.when),
    tags: typeTag(s),
    // `n needed` lives in the crew cell on desktop; the flag by the title is the fallback when there is none.
    flags: short && !opts.cells?.crew ? [{ label: `${short} needed`, tone: "error" }] : undefined,
    facts: serviceFacts(s, opts.showCost),
    status: serviceStatusValue(s),
    menu: opts.menu,
    cells: opts.cells,
    children: opts.crewChildren ?? (s.crewAssignments.length ? s.crewAssignments.map(crewChild) : undefined),
    onOpen: opts.onOpen,
  };
}
