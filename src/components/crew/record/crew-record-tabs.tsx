"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { usePlannerWrites } from "@/components/crew/workspace/planner/use-planner-writes";
import { QueryDialog } from "@/components/crew/workspace/timesheets/query-dialog";
import { useTimesheetWrites } from "@/components/crew/workspace/timesheets/use-timesheet-writes";
import { RecordRows } from "@/components/people/record-rows";
import { useCrewAssignmentWrites } from "@/hooks/use-crew-assignment-writes";
import {
  BLOCK_WORDS,
  CALL_WORDS,
  TIMESHEET_WORDS,
  blockRowOf,
  blocksFooter,
  callRowOf,
  callsFooter,
  entriesFooter,
  entryRowOf,
  utcRange,
  type BlockSource,
  type CallSource,
  type MemberEntrySource,
} from "@/lib/crew-record-rows";
import { buildAvailabilityBlockActions, buildCrewRecordCallActions } from "@/lib/row-actions/crew-record";
import { buildPlannerBulkActions } from "@/lib/row-actions/crew-call";
import { buildTimeEntryActions, buildTimeEntryBulkActions } from "@/lib/row-actions/time-entry";
import { showError } from "@/lib/show-error";
import { canTransition } from "../../../../convex/lib/timeEntryTransitions";

/** A handler only when the caller may (an absent handler = an absent verb). */
const when = <F,>(allowed: boolean, f: F): F | undefined => (allowed ? f : undefined);

// ─── Calls ───────────────────────────────────────────────────────────────

/**
 * Calls (spec §9m, W4): words Upcoming / Past / All, a row per call, the row ⋯ from the planner's ONE call-verb
 * table, bulk Offer / Confirm / Cancel through the planner's own writes (Offer and Cancel email the crew, so
 * each is confirmed first and its toast has no Undo; Confirm's Undo is the exact `unconfirmMany`).
 */
export function CrewCallsTab({
  calls,
  hasEmail,
  canUpdate,
  canDelete,
  todayMs,
  onChanged,
}: {
  calls: CallSource[];
  hasEmail: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  todayMs: number;
  onChanged: () => void;
}) {
  const router = useRouter();
  const asg = useCrewAssignmentWrites();
  const byId = React.useMemo(() => new Map(calls.map((c) => [c.id, c])), [calls]);
  const nameOf = (id: string) => {
    const p = byId.get(id)?.project;
    return p ? `${p.projectNumber} ${p.name}` : "Call";
  };
  const w = usePlannerWrites({ nameOf, canDelete });
  const done = (p: Promise<unknown>) => void p.finally(onChanged);
  const remove = (id: string) =>
    void asg
      .remove(id)
      .then(() => toast.success("Call removed"))
      .catch((e: unknown) => showError(e, { fallbackTitle: "Could not remove the call" }))
      .finally(onChanged);

  const rows = calls.map((c) =>
    callRowOf(
      c,
      todayMs,
      buildCrewRecordCallActions(
        { status: c.status, title: c.project ? `${c.project.projectNumber} ${c.project.name}` : "this call" },
        {
          onOffer: when(canUpdate && hasEmail, () => done(w.offer([c.id]))),
          onConfirm: when(canUpdate, () => done(w.confirm([c.id]))),
          onUnconfirm: when(canUpdate, () => done(w.unconfirm([c.id]))),
          onOpenJob: c.project ? () => router.push(`/projects/${c.project!.id}?tab=logistics`) : undefined,
          onCancel: when(canUpdate, () => done(w.cancel([c.id]))),
          onRemove: when(canDelete, () => remove(c.id)),
        },
      ),
    ),
  );
  const bulk = (ids: string[]) =>
    buildPlannerBulkActions(
      { statuses: ids.map((id) => byId.get(id)?.status), jobs: ids.map((id) => byId.get(id)?.project?.projectNumber), suggested: 0 },
      {
        onOffer: when(canUpdate && hasEmail, () => done(w.offer(ids.filter((id) => (byId.get(id)?.status ?? "PENDING") === "PENDING")))),
        onConfirm: when(canUpdate, () => done(w.confirm(ids))),
        onCancel: when(canUpdate, () => done(w.cancel(ids))),
      },
    );

  return (
    <RecordRows
      noun="call"
      itemHeader="Call"
      empty="No calls yet. Assign this crew member from the planner or a job's Logistics tab."
      rows={rows}
      words={CALL_WORDS}
      valueHeader="Hours"
      bulk={canUpdate ? bulk : undefined}
      footer={(shown) => callsFooter(shown.map((r) => byId.get(r.id)!))}
    />
  );
}

// ─── Timesheets ──────────────────────────────────────────────────────────

/**
 * Timesheets (spec §9m, W5): words Pending / Approved / Queried, the row ⋯ and bulk from Phase 15's shared
 * time-entry builders over its ONE transition table (Submit / Approve / Query…, each with the exact guarded
 * Undo), `Log time` and `Export CSV`. The old per-row `ConfirmActionMenuItem` menu and the Submit-all /
 * Approve-all buttons are gone: ticking rows and the bulk bar replace them. This tab carries no pay.
 */
export function CrewTimesheetsTab({
  entries,
  crewMemberId,
  memberName,
  canUpdate,
  canCreate,
  canDelete,
  onLogTime,
  onEdit,
  onChanged,
}: {
  entries: MemberEntrySource[];
  crewMemberId: string;
  memberName: string;
  canUpdate: boolean;
  canCreate: boolean;
  canDelete: boolean;
  onLogTime: () => void;
  onEdit: (id: string) => void;
  onChanged: () => void;
}) {
  const byId = React.useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const nameOf = (id: string) => `${memberName} · ${byId.get(id) ? utcRange(byId.get(id)!.date, null) : "Entry"}`;
  const w = useTimesheetWrites({ nameOf, canDelete });
  const [queryIds, setQueryIds] = React.useState<string[] | null>(null);
  const done = (p: Promise<unknown>) => void p.finally(onChanged);

  const rows = entries.map((e) =>
    entryRowOf(
      e,
      buildTimeEntryActions(
        { title: nameOf(e.id), status: e.status },
        {
          onEdit: when(canUpdate, () => onEdit(e.id)),
          onSubmit: when(canUpdate, () => done(w.transition("submit", [e.id]))),
          onApprove: when(canUpdate, () => done(w.transition("approve", [e.id]))),
          onQuery: when(canUpdate, () => setQueryIds([e.id])),
          onDelete: when(canDelete, () => done(w.remove(e.id))),
        },
      ),
    ),
  );
  const bulk = (ids: string[]) =>
    buildTimeEntryBulkActions(ids.map((id) => byId.get(id)?.status ?? "DRAFT"), {
      onApprove: when(canUpdate, () => done(w.transition("approve", ids))),
      onSubmit: when(canUpdate, () => done(w.transition("submit", ids))),
      onQuery: when(canUpdate, () => setQueryIds(ids.filter((id) => canTransition(byId.get(id)?.status ?? "DRAFT", "query")))),
      onExport: () => done(w.exportRows(ids)),
    });

  return (
    <>
      <RecordRows
        noun="entry"
        itemHeader="Date"
        empty="No time logged yet."
        rows={rows}
        words={TIMESHEET_WORDS}
        valueHeader="Hours"
        bulk={bulk}
        bulkNoun="entry"
        action={canCreate ? { label: "Log time", onSelect: onLogTime } : undefined}
        tools={
          entries.length > 0 ? (
            <a className="text-caption text-muted hover:text-ink hover:underline" href={`/api/crew/timesheet?crewMemberId=${crewMemberId}`} download>
              Export CSV
            </a>
          ) : undefined
        }
        footer={(shown) => entriesFooter(shown.map((r) => byId.get(r.id)!))}
      />
      <QueryDialog ids={queryIds} onOpenChange={(open) => !open && setQueryIds(null)} onQuery={(ids, reason) => w.transition("query", ids, reason).finally(onChanged)} />
    </>
  );
}

// ─── Availability ────────────────────────────────────────────────────────

/** Availability (spec §9m, W6): a row per block with its type word, Edit… and Remove… in the ⋯ (Remove confirmed), `+ Add block`. */
export function CrewAvailabilityTab({
  blocks,
  firstName,
  canUpdate,
  onAdd,
  onEdit,
  onRemove,
}: {
  blocks: BlockSource[];
  firstName: string;
  canUpdate: boolean;
  onAdd: () => void;
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const rows = blocks.map((b) =>
    blockRowOf(b, buildAvailabilityBlockActions({ title: utcRange(b.startDate, b.endDate) }, { onEdit: when(canUpdate, () => onEdit(b.id)), onRemove: when(canUpdate, () => onRemove(b.id)) })),
  );
  return (
    <RecordRows
      noun="block"
      itemHeader="Dates"
      empty="No availability blocks. Add blocks for when this crew member is unavailable, tentative or preferred."
      rows={rows}
      words={BLOCK_WORDS}
      action={canUpdate ? { label: "+ Add block", onSelect: onAdd } : undefined}
      footer={(shown) => blocksFooter(shown.map((r) => blocks.find((b) => b.id === r.id)!), firstName)}
    />
  );
}
