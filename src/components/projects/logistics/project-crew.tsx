"use client";

/**
 * Project crew (spec §8): the whole job's crew as a table under the timeline. A
 * summary line (`6 on the job · 3 confirmed · est. labour $2,400`), the four
 * crew verbs as buttons (`Offer all · n`, `Message crew`, `Request availability`,
 * `Call sheet`), and one row per call with Role, Service, When, Availability, Rate
 * and a status word that is its own menu. Phase groups keep their headers.
 *
 * The same rows the By person view lists, with the single-row verbs in the row ⋯
 * and no checkboxes here (bulk verbs live in By person). The est. labour figure
 * and the Rate column are individual crew pay: present only when the server sent
 * it for EVERY row (below the pay line `estimatedCost` is absent), never a `$0`.
 */
import { Button } from "@/components/ui/button";
import { LineRowList } from "@/components/ui/line-row";
import { useFormatters } from "@/components/providers/format-provider";
import { formatCurrency, formatDateDayMonth, type FormatConfig } from "@/lib/formatters";
import { rateText, type LogisticsService } from "@/lib/logistics-model";
import type { ActionMenuSpec, Fact, FactColumn, LineRowData } from "@/lib/primitives/types";
import { CREW_STATUSES } from "@/lib/row-actions/crew";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";
import { StatusAndActions } from "./crew-ui";
import { assignmentName, groupCrew, type CrewAssignmentRow } from "./people-view";
import type { Conflict } from "./use-logistics-data";

const STATUS_OPTIONS = CREW_STATUSES.map((s) => ({ key: s, label: assignmentStatusLabels[s] }));

const shortDay = (v: string | null | undefined, config: FormatConfig) => (v ? formatDateDayMonth(new Date(v), config, "UTC") : "");

function whenOf(a: CrewAssignmentRow, config: FormatConfig): string {
  const to = a.endDate && a.endDate !== a.startDate ? shortDay(a.endDate, config) : "";
  const days = [shortDay(a.startDate, config), to].filter(Boolean).join(" – ");
  const times = [a.startTime, a.endTime].filter(Boolean).join(" – ");
  return [days, times].filter(Boolean).join(" · ") || "—";
}

function projectCrewColumns(showRate: boolean): FactColumn[] {
  return [
    { id: "role", header: "Role" },
    { id: "service", header: "Service" },
    { id: "when", header: "When" },
    { id: "availability", header: "Availability" },
    ...(showRate ? [{ id: "rate", header: "Rate", align: "end" as const }] : []),
    { id: "status", header: "Status" },
  ];
}

/** `6 on the job · 3 confirmed · est. labour $2,400` (labour only when every row carries its cost). */
export function projectCrewSummary(crew: readonly CrewAssignmentRow[]): string {
  const live = crew.filter((a) => a.status !== "DECLINED" && a.status !== "CANCELLED");
  const confirmed = live.filter((a) => a.status === "CONFIRMED" || a.status === "COMPLETED").length;
  const payVisible = live.length > 0 && live.every((a) => a.estimatedCost !== undefined);
  const labour = live.reduce((n, a) => n + (a.estimatedCost && a.estimatedCost > 0 ? a.estimatedCost : 0), 0);
  return [`${live.length} on the job`, `${confirmed} confirmed`, payVisible && labour > 0 ? `est. labour ${formatCurrency(labour)}` : null]
    .filter(Boolean)
    .join(" · ");
}

/** `★ PM` and `no email`, the two things worth a tag on a crew row. */
function crewRowTags(a: CrewAssignmentRow): string[] | undefined {
  const tags = [a.isProjectManager ? "★ PM" : null, a.crewMember.email ? null : "no email"].filter((t): t is string => !!t);
  return tags.length ? tags : undefined;
}

/** The advisory availability word: the clash label, `Available` once dated, else a dash. */
function availabilityText(a: CrewAssignmentRow, conflict?: Conflict): string {
  if (conflict) return conflict.label;
  return a.startDate ? "Available" : "—";
}

function availabilityClass(conflict?: Conflict): string {
  if (!conflict) return "text-table-cell text-muted";
  return conflict.severity === "hard" ? "text-table-cell font-medium text-t-out" : "text-table-cell font-medium text-warn";
}

function crewRowFacts(a: CrewAssignmentRow, o: { conflict?: Conflict; rate: string | null; showRate: boolean; config: FormatConfig }): Record<string, Fact> {
  return {
    role: { kind: "text", label: a.crewRole?.name ?? "" },
    service: { kind: "text", label: a.service?.title ?? "No service" },
    when: { kind: "time", at: whenOf(a, o.config) },
    availability: { kind: "text", label: availabilityText(a, o.conflict) },
    ...(o.showRate ? { rate: { kind: "text" as const, label: o.rate ?? "" } } : {}),
  };
}

function projectCrewRow(
  a: CrewAssignmentRow,
  o: {
    conflict?: Conflict;
    rate: string | null;
    showRate: boolean;
    config: FormatConfig;
    menu?: ActionMenuSpec;
    onSetStatus?: (status: string) => void;
    onOpen?: () => void;
  },
): LineRowData {
  const status = { label: assignmentStatusLabels[a.status] ?? a.status, intent: getStatusIntent("assignment", a.status) };
  return {
    id: a.id,
    kind: "crew",
    title: assignmentName(a),
    tags: crewRowTags(a),
    selectable: false,
    facts: crewRowFacts(a, o),
    cells: {
      availability: <span className={availabilityClass(o.conflict)}>{availabilityText(a, o.conflict)}</span>,
      status: (
        <StatusAndActions
          status={status}
          options={STATUS_OPTIONS.filter((s) => s.key !== a.status)}
          onSelect={o.onSetStatus}
          label={`${assignmentName(a)} status`}
          menu={o.menu}
        />
      ),
    },
    status,
    onOpen: o.onOpen,
  };
}

/** Phone: the crew verbs under the day's crew: `Offer all · n`, then `Call sheet · Message crew`. */
export function DayCrewFooter({
  offerCount, onOfferAll, onMessage, onCallSheet,
}: { offerCount: number; onOfferAll?: () => void; onMessage?: () => void; onCallSheet: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-1 py-3">
      {onOfferAll && offerCount > 0 && <Button type="button" variant="line" size="sm" onClick={onOfferAll}>Offer all · {offerCount}</Button>}
      <Button type="button" variant="line" size="sm" onClick={onCallSheet}>Call sheet</Button>
      {onMessage && <Button type="button" variant="line" size="sm" onClick={onMessage}>Message crew</Button>}
    </div>
  );
}

export function ProjectCrewSection({
  crew, services, conflicts, menuFor, onSetStatus, onOpen,
  offerCount, onOfferAll, onMessage, onRequestAvailability, onCallSheet,
}: {
  crew: CrewAssignmentRow[];
  services: LogisticsService[];
  conflicts: Record<string, Conflict>;
  menuFor: (a: CrewAssignmentRow) => ActionMenuSpec | undefined;
  /** Absent = the caller cannot edit crew: the status is a plain word. */
  onSetStatus?: (a: CrewAssignmentRow, status: string) => void;
  onOpen: (a: CrewAssignmentRow) => void;
  offerCount: number;
  /** Each verb is absent for a caller who cannot edit crew. */
  onOfferAll?: () => void;
  onMessage?: () => void;
  onRequestAvailability?: () => void;
  onCallSheet: () => void;
}) {
  const { config } = useFormatters();
  if (crew.length === 0) return null;
  const rates = new Map(services.flatMap((s) => s.crewAssignments.map((a) => [a.id, rateText(a)] as const)));
  // The Rate column exists only when the server sent pay for every row.
  const showRate = crew.every((a) => a.estimatedCost !== undefined);
  return (
    <section aria-label="Project crew" className="space-y-2 pt-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="t-overline text-ink">Project crew</h3>
        <span className="t-mono text-caption text-muted">{projectCrewSummary(crew)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onOfferAll && offerCount > 0 && <Button type="button" variant="line" size="sm" onClick={onOfferAll}>Offer all · {offerCount}</Button>}
          {onMessage && <Button type="button" variant="line" size="sm" onClick={onMessage}>Message crew</Button>}
          {onRequestAvailability && <Button type="button" variant="line" size="sm" onClick={onRequestAvailability}>Request availability</Button>}
          <Button type="button" variant="line" size="sm" onClick={onCallSheet}>Call sheet</Button>
        </div>
      </div>
      {groupCrew(crew).map((g, i) => (
        <div key={g.title}>
          <h4 className="t-overline mt-3 text-muted first:mt-0">
            {g.title}
            <span className="t-mono ml-2 font-normal">{g.rows.length}</span>
          </h4>
          <LineRowList
            rows={g.rows.map((a) =>
              projectCrewRow(a, {
                conflict: conflicts[a.id],
                rate: rates.get(a.id) ?? null,
                showRate,
                config,
                menu: menuFor(a),
                onSetStatus: onSetStatus ? (st) => onSetStatus(a, st) : undefined,
                onOpen: () => onOpen(a),
              }),
            )}
            columns={projectCrewColumns(showRate)}
            itemHeader="Name"
            className={i > 0 ? "[&_thead]:hidden" : undefined}
          />
        </div>
      ))}
    </section>
  );
}
