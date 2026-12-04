"use client";

/**
 * Crew rows under a service (spec §8 `crewChildRows`): each call as a child row
 * with avatar, name, the advisory `Booked: …` / `Pencilled: …` tag, phase and
 * window, the rate per unit (individual crew pay: present only when the server
 * sent it), a status word that is its own menu, and a ⋯ with the call verbs
 * (`crewActions`, which reads the ONE crew-call table). Beneath them,
 * `+ Add crew · n needed` and `Request availability`.
 *
 * Built from the same `LogisticsService` the parent row reads; the only
 * extra lookups are the project-crew row (email, times, phase) and the
 * conflict flags, both keyed by assignment id.
 */
import { PersonAvatar } from "@/components/ui/avatar";
import { crewShort, rateText, type LogisticsAssignment, type LogisticsService } from "@/lib/logistics-model";
import type { ActionMenuSpec, Fact, LineRowData } from "@/lib/primitives/types";
import { CREW_STATUSES } from "@/lib/row-actions/crew";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels, phaseLabels } from "@/lib/status-labels";
import type { CrewAssignmentRow } from "./people-view";
import { StatusAndActions } from "./crew-ui";
import type { Conflict } from "./use-logistics-data";

export interface CrewChildDeps {
  crewById: ReadonlyMap<string, CrewAssignmentRow>;
  conflicts: Record<string, Conflict>;
  menuFor: (a: CrewAssignmentRow) => ActionMenuSpec | undefined;
  /** Absent = the caller cannot change a status: the word is plain. */
  onSetStatus?: (assignment: LogisticsAssignment, status: string) => void;
  onAddCrew?: () => void;
  onRequestAvailability?: () => void;
}

const personName = (a: LogisticsAssignment) => `${a.crewMember.firstName} ${a.crewMember.lastName}`;

const STATUS_OPTIONS = CREW_STATUSES.map((s) => ({ key: s, label: assignmentStatusLabels[s] }));

function windowText(row: CrewAssignmentRow | undefined): string {
  if (!row) return "";
  const times = [row.startTime, row.endTime].filter(Boolean).join(" – ");
  return [row.phase ? (phaseLabels[row.phase] ?? row.phase) : "", times].filter(Boolean).join(" · ");
}

/** The crew member's avatar, the child row's leading slot (L1). */
function CrewAvatar({ a }: { a: LogisticsAssignment }) {
  return <PersonAvatar name={personName(a)} src={a.crewMember.image ?? undefined} className="size-6" />;
}

function WhoCell({ row }: { row?: CrewAssignmentRow }) {
  return <span className="t-mono text-caption text-muted">{windowText(row) || "—"}</span>;
}

/** The call's cost fact; ABSENT when the server sent no pay (never a blank or `$0` standing in). */
function crewCostFacts(a: LogisticsAssignment, label: string): Record<string, Fact> {
  const facts: Record<string, Fact> = { status: { kind: "text", label } };
  if (a.estimatedCost !== undefined) facts.charge = { kind: "money", amount: a.estimatedCost != null && a.estimatedCost > 0 ? a.estimatedCost : null };
  return facts;
}

/** The advisory clash label and `no email`, as tags. */
function crewChildTags(row: CrewAssignmentRow | undefined, conflict: Conflict | undefined): string[] | undefined {
  const noEmail = row && !row.crewMember.email ? "no email" : null;
  const tags = [conflict?.label, noEmail].filter((t): t is string => !!t);
  return tags.length ? tags : undefined;
}

function crewChildRow(s: LogisticsService, a: LogisticsAssignment, d: CrewChildDeps): LineRowData {
  const row = d.crewById.get(a.id);
  const status = { label: assignmentStatusLabels[a.status] ?? a.status, intent: getStatusIntent("assignment", a.status) };
  const rate = rateText(a);
  return {
    id: a.id,
    kind: "crew",
    title: personName(a),
    // L1: the avatar leads, the call has its own select box and its verbs in the row ⋯ (not inside the status cell).
    lead: <CrewAvatar a={a} />,
    actioned: true,
    menu: row ? d.menuFor(row) : undefined,
    tags: crewChildTags(row, d.conflicts[a.id]),
    facts: crewCostFacts(a, status.label),
    status,
    cells: {
      when: <WhoCell row={row} />,
      crew: <span className="text-table-cell text-ink-2">{row?.crewRole?.name ?? s.crewRole?.name ?? ""}</span>,
      // The rate per unit; a call with pay withheld (or none resolved) prints nothing, never `$0`.
      charge: <span className="font-mono text-table-cell tabular-nums text-ink-2">{rate ?? ""}</span>,
      status: (
        <StatusAndActions
          status={status}
          options={STATUS_OPTIONS.filter((o) => o.key !== a.status)}
          onSelect={d.onSetStatus ? (k) => d.onSetStatus!(a, k) : undefined}
          label={`${personName(a)} status`}
        />
      ),
    },
  };
}

function ActionLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" data-no-open onClick={onClick} className="text-caption font-medium text-link hover:underline">
      {children}
    </button>
  );
}

/** The footer under a service's crew: `+ Add crew · 1 needed` and `Request availability`. */
function footerRow(s: LogisticsService, d: CrewChildDeps): LineRowData | null {
  if (!d.onAddCrew && !d.onRequestAvailability) return null;
  const short = crewShort(s);
  return {
    id: `${s.id}:crew-actions`,
    kind: "crew",
    title: "",
    facts: {},
    selectable: false,
    cells: {
      crew: (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {d.onAddCrew && <ActionLink onClick={d.onAddCrew}>{short > 0 ? `+ Add crew · ${short} needed` : "+ Add crew"}</ActionLink>}
          {d.onRequestAvailability && <ActionLink onClick={d.onRequestAvailability}>Request availability</ActionLink>}
        </span>
      ),
    },
  };
}

/** The expanded rows for a service; undefined when it has no crew and nothing to add (the row is then not expandable). */
export function crewChildRows(s: LogisticsService, d: CrewChildDeps): LineRowData[] | undefined {
  const rows = s.crewAssignments.map((a) => crewChildRow(s, a, d));
  const footer = footerRow(s, d);
  if (rows.length === 0 && !(footer && crewShort(s) > 0)) return undefined;
  return footer ? [...rows, footer] : rows;
}
