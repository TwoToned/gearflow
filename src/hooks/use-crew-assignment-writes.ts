"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { useSession, useActiveOrganization } from "@/lib/auth-client";
import { api } from "../../convex/_generated/api";
import { crewAssignmentSchema, type CrewAssignmentFormValues } from "@/lib/validations/crew";

/**
 * Browser-direct CREW-ASSIGNMENT + shift writes (Phase 3 — replaces createAssignment/
 * updateAssignment/updateAssignmentStatus/deleteAssignment/bulkDeleteAssignments/
 * bulkUpdateAssignmentStatus/generateShifts). The rate cascade + CONFIRMED stamp + shift
 * generation live in the guarded `api.crewAssignmentsWrites.*` mutations. create/update
 * run crewAssignmentSchema.parse. Readers refresh via refreshProjectCrew/…LabourCost.
 */
export type AssignStatus = "PENDING" | "OFFERED" | "ACCEPTED" | "DECLINED" | "CONFIRMED" | "CANCELLED" | "COMPLETED";

export function useCrewAssignmentWrites() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  const createM = useMutation(api.crewAssignmentsWrites.createNative);
  const updateM = useMutation(api.crewAssignmentsWrites.updateNative);
  const statusM = useMutation(api.crewAssignmentsWrites.updateStatusNative);
  const deleteM = useMutation(api.crewAssignmentsWrites.deleteNative);
  const bulkDeleteM = useMutation(api.crewAssignmentsWrites.bulkDeleteNative);
  const bulkStatusM = useMutation(api.crewAssignmentsWrites.bulkStatusNative);
  const genShiftsM = useMutation(api.crewAssignmentsWrites.generateShiftsNative);
  const confirmManyM = useMutation(api.crewAssignmentsWrites.confirmManyNative);
  const unconfirmManyM = useMutation(api.crewAssignmentsWrites.unconfirmManyNative);
  const cancelManyM = useMutation(api.crewAssignmentsWrites.cancelManyNative);
  const setPreferredM = useMutation(api.crewAssignmentsWrites.setPreferredNative);
  const undoSetPreferredM = useMutation(api.crewAssignmentsWrites.undoSetPreferredNative);
  const markUnconfirmedManyM = useMutation(api.crewAssignmentsWrites.markUnconfirmedManyNative);
  const undoMarkUnconfirmedManyM = useMutation(api.crewAssignmentsWrites.undoMarkUnconfirmedManyNative);
  const setStatusManyM = useMutation(api.crewAssignmentsWrites.setStatusManyNative);
  const undoSetStatusManyM = useMutation(api.crewAssignmentsWrites.undoSetStatusManyNative);

  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => { if (!orgId) throw new Error("No active organization"); return orgId; };
  const toMs = (d: unknown): number | undefined => (d ? new Date(d as string).getTime() : undefined);

  const fields = (data: CrewAssignmentFormValues) => {
    const p = crewAssignmentSchema.parse(data);
    return {
      crewMemberId: p.crewMemberId,
      crewRoleId: p.crewRoleId || undefined,
      serviceId: p.serviceId || undefined,
      status: p.status,
      phase: p.phase || undefined,
      isProjectManager: p.isProjectManager,
      startDate: toMs(p.startDate), startTime: p.startTime || undefined,
      endDate: toMs(p.endDate), endTime: p.endTime || undefined,
      rateOverride: p.rateOverride ?? undefined,
      rateType: p.rateType || undefined,
      estimatedHours: p.estimatedHours ?? undefined,
      notes: p.notes || undefined,
      internalNotes: p.internalNotes || undefined,
      _generateShifts: p.generateShifts,
    };
  };

  return {
    create: async (projectId: string, data: CrewAssignmentFormValues): Promise<{ id: string }> => {
      const org = requireOrg();
      const { _generateShifts, ...f } = fields(data);
      const id = createId();
      await createM({ id, orgId: org, projectId, ...f, generateShifts: _generateShifts, now: Date.now(), actor: actor(), auditId: createId() } as Parameters<typeof createM>[0]);
      return { id };
    },
    update: async (id: string, data: CrewAssignmentFormValues): Promise<{ id: string }> => {
      const org = requireOrg();
      const { _generateShifts: _drop, ...f } = fields(data);
      await updateM({ id, orgId: org, ...f, now: Date.now(), actor: actor(), auditId: createId() } as Parameters<typeof updateM>[0]);
      return { id };
    },
    updateStatus: async (id: string, status: string): Promise<{ id: string }> => {
      const org = requireOrg();
      return await statusM({ id, orgId: org, status: status as AssignStatus, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** Structural — never gated by pricingLocked (#1230). */
    remove: async (id: string): Promise<{ id: string }> => {
      const org = requireOrg();
      return await deleteM({ id, orgId: org, now: Date.now(), actor: actor(), auditId: createId() });
    },
    bulkDelete: async (ids: string[]): Promise<{ deleted: number; skipped: number }> => {
      const org = requireOrg();
      return await bulkDeleteM({ orgId: org, ids, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** Mark / unmark a call as preferred crew. `auditId` is null when nothing changed (no Undo). */
    setPreferred: async (id: string, preferred: boolean): Promise<{ id: string; auditId: string | null }> => {
      return await setPreferredM({ id, orgId: requireOrg(), preferred, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** The exact Undo of one `setPreferred` (ids only). */
    undoSetPreferred: async (id: string, auditId: string): Promise<void> => {
      await undoSetPreferredM({ id, orgId: requireOrg(), auditId, now: Date.now(), actor: actor() });
    },
    bulkStatus: async (ids: string[], status: string): Promise<{ updated: number; skipped: number }> => {
      const org = requireOrg();
      return await bulkStatusM({ orgId: org, ids, status: status as AssignStatus, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** Planner `Confirm n` (ACCEPTED → CONFIRMED). Returns the `stamp` its Undo needs. */
    confirmMany: async (ids: string[]): Promise<{ confirmed: string[]; skipped: string[]; stamp: number }> => {
      const org = requireOrg();
      const stamp = Date.now();
      return { ...(await confirmManyM({ orgId: org, ids, now: stamp, actor: actor(), auditId: createId() })), stamp };
    },
    /** The exact Undo of one `confirmMany` call: its own `confirmed` ids + `stamp`. */
    unconfirmMany: async (result: { confirmed: string[]; stamp: number }): Promise<{ count: number }> => {
      const org = requireOrg();
      return await unconfirmManyM({ orgId: org, ids: result.confirmed, stamp: result.stamp, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** `Mark unconfirmed` (CONFIRMED back to the crew member's own last state). Returns the `stamp` its Undo needs. No mail. */
    markUnconfirmedMany: async (ids: string[]): Promise<{ unconfirmed: string[]; skipped: string[]; stamp: number }> => {
      const org = requireOrg();
      const stamp = Date.now();
      return { ...(await markUnconfirmedManyM({ orgId: org, ids, now: stamp, actor: actor(), auditId: createId() })), stamp };
    },
    /** The exact Undo of one `markUnconfirmedMany` call: its own `unconfirmed` ids + `stamp`. */
    undoMarkUnconfirmedMany: async (result: { unconfirmed: string[]; stamp: number }): Promise<{ count: number }> => {
      const org = requireOrg();
      return await undoMarkUnconfirmedManyM({ orgId: org, ids: result.unconfirmed, stamp: result.stamp, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** Set the status by hand (Logistics' status menu). Nobody is emailed. `changed` is what its exact Undo needs. */
    setStatusMany: async (ids: string[], status: AssignStatus | string): Promise<{ changed: { id: string; auditId: string }[]; skipped: { id: string; reason: string }[] }> => {
      return await setStatusManyM({ orgId: requireOrg(), ids, status: status as AssignStatus, now: Date.now(), actor: actor(), auditId: createId() });
    },
    /** The exact Undo of one `setStatusMany` call: its own `changed` ids only. Keeps (and names) a call changed since. */
    undoSetStatusMany: async (changed: { id: string; auditId: string }[]): Promise<{ restored: string[]; kept: { id: string; reason: string }[] }> => {
      return await undoSetStatusManyM({ orgId: requireOrg(), items: changed, now: Date.now(), actor: actor() });
    },
    /** Planner `Cancel n`. `toTell` are the calls whose crew member must get the cancellation mail. No Undo. */
    cancelMany: async (ids: string[]): Promise<{ cancelled: string[]; toTell: string[]; skipped: string[] }> => {
      const org = requireOrg();
      return await cancelManyM({ orgId: org, ids, now: Date.now(), actor: actor(), auditId: createId() });
    },
    generateShifts: async (assignmentId: string): Promise<{ count: number }> => {
      const org = requireOrg();
      return await genShiftsM({ assignmentId, orgId: org });
    },
  };
}
