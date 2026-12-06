"use client";

/**
 * Every write the Logistics tab makes, in one place: each toasts, and each
 * genuinely reversible one hands its toast an Undo backed by ONE closure (a
 * second surface that wants the same undo reuses that closure, never a second
 * implementation — playbook §3.4). Deletes and sent offers are not reversible,
 * so they confirm first and toast without Undo.
 */
import { toast } from "sonner";

import { useCrewAssignmentWrites } from "@/hooks/use-crew-assignment-writes";
import { refreshProjectCrew } from "@/hooks/use-project-crew";
import { refreshProjectDetail } from "@/hooks/use-project-detail";
import { refreshProjectServices, refreshProjectServicesSummary } from "@/hooks/use-project-services";
import { useProjectServiceWrites } from "@/hooks/use-project-service-writes";
import { daysBetween, dayKeyOf, reverseMoves, type LogisticsService, type ServiceStatus, type ShiftMove } from "@/lib/logistics-model";
import { assignmentStatusLabels } from "@/lib/status-labels";
import { sendCrewOffers } from "@/server/crew-communication";

type Undo = () => Promise<void>;

export function refreshLogistics(projectId: string): void {
  refreshProjectServices(projectId);
  refreshProjectServicesSummary(projectId);
  refreshProjectDetail(projectId);
  refreshProjectCrew(projectId);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Group ids by their previous value so one bulk call per distinct previous status restores them. */
function groupByPrevious(ids: string[], prev: Map<string, string>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const p = prev.get(id);
    if (p) groups.set(p, [...(groups.get(p) ?? []), id]);
  }
  return groups;
}

export function useLogisticsWrites(projectId: string) {
  const svc = useProjectServiceWrites();
  const asg = useCrewAssignmentWrites();

  /** Runs `fn`, refreshes, toasts; `undo` (when given) becomes the toast's Undo and refreshes too. */
  async function run<T>(fn: () => Promise<T>, message: (r: T) => string, undo?: Undo): Promise<T | undefined> {
    try {
      const r = await fn();
      refreshLogistics(projectId);
      const text = message(r);
      if (!undo) toast.success(text);
      else
        toast.success(text, {
          action: {
            label: "Undo",
            onClick: () => {
              undo().then(
                () => { refreshLogistics(projectId); toast.success("Undone"); },
                (e: Error) => toast.error(e.message),
              );
            },
          },
        });
      return r;
    } catch (e) {
      toast.error((e as Error).message);
      return undefined;
    }
  }

  const setServiceStatus = (rows: LogisticsService[], status: ServiceStatus) => {
    const prev = new Map(rows.map((s) => [s.id, s.status as string]));
    const ids = rows.map((s) => s.id);
    return run(
      () => svc.bulkSetStatus(ids, status),
      () => (ids.length === 1 ? "Status updated" : `Updated ${plural(ids.length, "service")}`),
      async () => {
        for (const [p, group] of groupByPrevious(ids, prev)) await svc.bulkSetStatus(group, p as ServiceStatus);
      },
    );
  };

  /**
   * Set crew calls' status by hand (`setStatusManyNative`: the ONE verb table's `set`, no mail). The Undo
   * is the server's exact one, ids + the forward audit ids only; a call someone changed since is kept and
   * named, never overwritten.
   */
  const setCrewStatus = async (rows: { id: string }[], status: string) => {
    try {
      const r = await asg.setStatusMany(rows.map((x) => x.id), status);
      refreshLogistics(projectId);
      const word = assignmentStatusLabels[status] ?? status;
      const skipped = r.skipped.length ? ` · ${r.skipped.length} skipped (${[...new Set(r.skipped.map((k) => k.reason))].join(", ")})` : "";
      if (r.changed.length === 0) { toast.success(`Nothing changed${skipped}`); return; }
      const changed = r.changed;
      toast.success(`${changed.length === 1 ? "Set" : `Set ${plural(changed.length, "call")}`} to ${word}${skipped}`, {
        action: {
          label: "Undo",
          onClick: () => {
            asg.undoSetStatusMany(changed).then(
              (u) => {
                refreshLogistics(projectId);
                toast.success(u.kept.length ? `Undone · ${u.kept.length} kept (${[...new Set(u.kept.map((k) => k.reason))].join(", ")})` : "Undone");
              },
              (e: Error) => toast.error(e.message),
            );
          },
        },
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  /** Atomic shift of services + their crew calls; Undo is the same call, negative offsets. */
  const shiftServices = (moves: ShiftMove[], message: (r: { services: number; crewCalls: number }) => string) =>
    run(() => svc.shiftSchedule(projectId, { moves }), message, async () => {
      await svc.shiftSchedule(projectId, { moves: reverseMoves(moves) });
    });

  const moveServiceToDay = (s: LogisticsService, targetDay: string) => {
    const offsetDays = daysBetween(dayKeyOf(s.date), targetDay);
    if (offsetDays === 0) return Promise.resolve(undefined);
    return shiftServices(
      [{ offsetDays, serviceIds: [s.id] }],
      (r) => `${s.title} moved${r.crewCalls ? ` with ${plural(r.crewCalls, "crew call")}` : ""}`,
    );
  };

  const deleteServices = (ids: string[]) =>
    run(() => svc.bulkDelete(ids), (r) => `Deleted ${plural(r.deleted, "service")}`);

  /** Duplicate: the Undo takes the forward call's ids only (it reads its own audit row). */
  const duplicateService = (s: LogisticsService) => {
    let made: { id: string; auditId: string } | undefined;
    return run(
      async () => (made = await svc.duplicate(s.id)),
      () => `Duplicated ${s.title}`,
      async () => { if (made) await svc.undoDuplicate(made); },
    );
  };

  /** Preferred crew: the Undo is the exact one (nothing to undo when the call was already so). */
  const setPreferred = async (id: string, preferred: boolean) => {
    try {
      const r = await asg.setPreferred(id, preferred);
      refreshLogistics(projectId);
      if (!r.auditId) { toast.success(preferred ? "Already preferred" : "Not marked preferred"); return; }
      const auditId = r.auditId;
      toast.success(preferred ? "Marked preferred" : "Preferred mark removed", {
        action: {
          label: "Undo",
          onClick: () => {
            asg.undoSetPreferred(id, auditId).then(
              () => { refreshLogistics(projectId); toast.success("Undone"); },
              (e: Error) => toast.error(e.message),
            );
          },
        },
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const removeCrew = (ids: string[]) =>
    run(() => asg.bulkDelete(ids), (r) => `Removed ${plural(r.deleted, "assignment")}`);

  const sendOffers = (assignmentIds: string[]) =>
    run(
      () => sendCrewOffers({ assignmentIds }),
      (r) =>
        r.errors.length
          ? `Sent ${r.sent} of ${r.total} offers. ${r.errors[0]}`
          : `${plural(r.sent, "offer")} sent`,
    );

  return {
    svc, asg, run,
    setServiceStatus, setCrewStatus, shiftServices, moveServiceToDay,
    deleteServices, removeCrew, sendOffers, duplicateService, setPreferred,
  };
}
