"use client";

/**
 * The Crew view (the Logistics redesign, 2026-12): every call on the job in ONE list,
 * grouped by the day it starts, calls with no service under `Whole job`. It replaced
 * both By person and the Project crew table under the timeline (the crew were listed
 * twice). Columns Name · Role · Service · When · Status, each one line; checkboxes and
 * the crew bulk bar as before; the status word is a menu (set by hand, nobody is
 * emailed); single-call verbs in the row ⋯. The header line counts the job's crew and,
 * only when the server sent pay for every call, the est. labour (never a `$0`).
 */
import { Button } from "@/components/ui/button";
import { LineRowList } from "@/components/ui/line-row";
import { DEFAULT_FORMAT_CONFIG, formatCurrency, formatDateDayMonth, type FormatConfig } from "@/lib/formatters";
import { dayKeyOf, dayLabel } from "@/lib/logistics-model";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";
import type { ActionMenuSpec, FactColumn, LineRowData, RowSelection } from "@/lib/primitives/types";
import { CrewStatusMenu } from "./crew-ui";

/* The project crew rows come from a Convex composite typed loosely at the boundary. */
export interface CrewAssignmentRow {
  id: string;
  status: string;
  phase?: string | null;
  isProjectManager?: boolean;
  preferred?: boolean;
  serviceId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  estimatedCost?: number | null;
  crewMember: { id: string; firstName: string; lastName: string; email: string | null };
  crewRole?: { id: string; name: string } | null;
  service?: { id: string; title: string } | null;
}

export const CREW_VIEW_COLUMNS: FactColumn[] = [
  { id: "role", header: "Role" },
  { id: "service", header: "Service" },
  { id: "when", header: "When" },
  { id: "status", header: "Status" },
];

/** A stored calendar day (UTC midnight) as the org's day-month label. */
const shortDay = (v: string | null | undefined, config: FormatConfig) => (v ? formatDateDayMonth(v, config, "UTC") : "");

export const assignmentName = (a: CrewAssignmentRow) => a.crewMember.firstName + " " + a.crewMember.lastName;

/** `12 Nov – 14 Nov · 08:00–16:00`, or the times alone on a one-day call (the group head names the day). */
function whenText(a: CrewAssignmentRow, config: FormatConfig): string {
  const multi = !!a.endDate && dayKeyOf(a.endDate) !== dayKeyOf(a.startDate ?? null);
  const days = multi ? [shortDay(a.startDate, config), shortDay(a.endDate, config)].join(" – ") : "";
  const times = [a.startTime, a.endTime].filter(Boolean).join("–");
  return [days, times].filter(Boolean).join(" · ") || "—";
}

/** `★ PM`, `preferred` and `no email`: the things worth a tag on a crew row. */
function crewTags(a: CrewAssignmentRow): string[] | undefined {
  const tags = [a.isProjectManager ? "★ PM" : "", a.preferred ? "preferred" : "", a.crewMember.email ? "" : "no email"].filter(Boolean);
  return tags.length ? tags : undefined;
}

export const WHOLE_JOB = "whole";

/**
 * Day groups in date order (an undated service call under `Unscheduled`), then `Whole job`
 * for the calls on no service. A multi-day call sits under the day it starts.
 */
export function groupCrewByDay(rows: readonly CrewAssignmentRow[]): { key: string; title: string; rows: CrewAssignmentRow[] }[] {
  const groups = new Map<string, CrewAssignmentRow[]>();
  for (const r of rows) {
    const key = r.serviceId ? dayKeyOf(r.startDate ?? null) : WHOLE_JOB;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const days = [...groups.keys()].filter((k) => k !== WHOLE_JOB).sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)));
  const order = groups.has(WHOLE_JOB) ? [...days, WHOLE_JOB] : days;
  return order.map((key) => ({
    key,
    title: key === WHOLE_JOB ? "Whole job" : dayLabel(key),
    // Managers first, then by name: a stable read across renders.
    rows: groups.get(key)!.slice().sort((x, y) => Number(!!y.isProjectManager) - Number(!!x.isProjectManager) || assignmentName(x).localeCompare(assignmentName(y))),
  }));
}

/** `6 on the job · 3 confirmed · est. labour $2,400` (labour only when every call carries its pay). */
export function projectCrewSummary(crew: readonly CrewAssignmentRow[]): string {
  const live = crew.filter((a) => a.status !== "DECLINED" && a.status !== "CANCELLED");
  const confirmed = live.filter((a) => a.status === "CONFIRMED" || a.status === "COMPLETED").length;
  const payVisible = live.length > 0 && live.every((a) => a.estimatedCost !== undefined);
  const labour = live.reduce((n, a) => n + (a.estimatedCost && a.estimatedCost > 0 ? a.estimatedCost : 0), 0);
  return [`${live.length} on the job`, `${confirmed} confirmed`, payVisible && labour > 0 ? `est. labour ${formatCurrency(labour)}` : null]
    .filter(Boolean)
    .join(" · ");
}

export function crewRow(
  a: CrewAssignmentRow,
  opts: {
    conflict?: { severity: "hard" | "soft"; label: string };
    menu?: ActionMenuSpec;
    onOpen?: () => void;
    /** Absent = the caller cannot change a status: the word is plain. */
    onSetStatus?: (status: string) => void;
    /** The org's format config (`useFormatters().config`); absent = the AU default. */
    config?: FormatConfig;
  },
): LineRowData {
  const { conflict } = opts;
  const status = { label: assignmentStatusLabels[a.status] ?? a.status, intent: getStatusIntent("assignment", a.status) };
  return {
    id: a.id,
    kind: "crew",
    title: assignmentName(a),
    tags: crewTags(a),
    flags: conflict ? [{ label: conflict.label, tone: conflict.severity === "hard" ? "error" : "warning" }] : undefined,
    facts: {
      role: { kind: "text", label: a.crewRole?.name ?? "" },
      service: { kind: "text", label: a.service?.title ?? "Whole job" },
      when: { kind: "time", at: whenText(a, opts.config ?? DEFAULT_FORMAT_CONFIG) },
    },
    status,
    cells: { status: <CrewStatusMenu status={a.status} name={assignmentName(a)} onSelect={opts.onSetStatus} /> },
    menu: opts.menu,
    onOpen: opts.onOpen,
  };
}

export function CrewView({
  rows, selection, rowFor, offerCount, onOffer, onMessage,
}: {
  rows: CrewAssignmentRow[];
  selection: RowSelection;
  rowFor: (a: CrewAssignmentRow) => LineRowData;
  offerCount: number;
  /** Each verb is absent for a caller who cannot edit crew. */
  onOffer?: () => void;
  onMessage?: () => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="py-10 text-center">
        <p className="text-ui-text font-medium text-ink-2">No crew on this job yet</p>
        <p className="text-caption text-muted">Add crew to a service or to the whole job with + Add.</p>
      </div>
    );
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1">
        <span className="t-mono text-caption text-muted">{projectCrewSummary(rows)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {onOffer && offerCount > 0 && <Button type="button" variant="line" size="sm" onClick={onOffer}>Send {offerCount} offer{offerCount === 1 ? "" : "s"}</Button>}
          {onMessage && <Button type="button" variant="line" size="sm" onClick={onMessage}>Message crew</Button>}
        </div>
      </div>
      {groupCrewByDay(rows).map((g, i) => (
        <section key={g.key || "unscheduled"} aria-label={g.title}>
          <h3 className="t-overline mt-4 text-ink first:mt-1">
            {g.title}
            <span className="t-mono ml-2 font-normal text-muted">{g.rows.length}</span>
          </h3>
          <LineRowList
            rows={g.rows.map(rowFor)}
            columns={CREW_VIEW_COLUMNS}
            selection={selection}
            itemHeader="Name"
            className={[
              "table-fixed [&_:is(td,th):nth-child(3)]:w-36 [&_:is(td,th):nth-child(4)]:w-56 [&_:is(td,th):nth-child(5)]:w-44 [&_:is(td,th):nth-child(6)]:w-36 [&_:is(td,th):nth-last-child(1)]:w-12",
              i > 0 ? "[&_thead]:hidden" : "",
            ].join(" ")}
          />
        </section>
      ))}
    </div>
  );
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
