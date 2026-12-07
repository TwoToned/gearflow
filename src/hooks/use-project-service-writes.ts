"use client";

import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { useSession, useActiveOrganization } from "@/lib/auth-client";
import {
  projectServiceSchema,
  shiftScheduleSchema,
  type ProjectServiceFormValues,
} from "@/lib/validations/project-service";
import { api } from "../../convex/_generated/api";

type ServiceStatus = "PLANNED" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

/**
 * Browser-direct PROJECT-SERVICE writes (Phase 3 — replaces the create/update/delete/
 * status/bulk/generate/clone/convert ProjectService server actions in
 * src/server/project-services.ts). Each guarded `api.projectServicesWrites.*` mutation
 * folds permission + FK/org validation + crew reconcile + in-mutation recalcProjectTotals
 * + audit into ONE transaction. The client parses the form with the shared Zod schema,
 * mints the service/crew/audit cuids, and supplies actor/orgId/now.
 */
export function useProjectServiceWrites() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  const createM = useMutation(api.projectServicesWrites.createServiceNative);
  const updateM = useMutation(api.projectServicesWrites.updateServiceNative);
  const deleteM = useMutation(api.projectServicesWrites.deleteServiceNative);
  const statusM = useMutation(api.projectServicesWrites.updateServiceStatusNative);
  const bulkDeleteM = useMutation(api.projectServicesWrites.bulkDeleteServicesNative);
  const bulkStatusM = useMutation(api.projectServicesWrites.bulkUpdateServiceStatusNative);
  const generateM = useMutation(api.projectServicesWrites.generateServicesNative);
  const cloneM = useMutation(api.projectServicesWrites.cloneServicesNative);
  const shiftM = useMutation(api.projectServicesWrites.shiftScheduleNative);
  const convertM = useMutation(api.projectServicesWrites.convertLineItemToServiceNative);

  const actor = () => ({
    userId: session?.user.id ?? "",
    userName: session?.user.name ?? "",
  });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };

  /** Parse the form + shape it into the Convex serviceInput args (Date→ms, null lat/long
   *  → omit, ""pricingType → omit). Convex does the date-clamp + lineTotal (money stays
   *  server-authoritative). */
  const buildInput = (data: ProjectServiceFormValues) => {
    const p = projectServiceSchema.parse(data);
    return {
      input: {
        type: p.type,
        title: p.title,
        description: p.description,
        notes: p.notes,
        date: p.date ? (p.date as Date).getTime() : undefined,
        endDate: p.endDate ? (p.endDate as Date).getTime() : undefined,
        startTime: p.startTime,
        endTime: p.endTime,
        scheduledTime: p.scheduledTime,
        estimatedDuration: p.estimatedDuration,
        address: p.address,
        latitude: p.latitude ?? undefined,
        longitude: p.longitude ?? undefined,
        showOnDocuments: p.showOnDocuments,
        unitPrice: p.unitPrice,
        quantity: p.quantity,
        pricingType: p.pricingType || undefined,
        duration: p.duration,
        discount: p.discount,
        costTotal: p.costTotal,
        chargeRateOverride: p.chargeRateOverride,
        taxable: p.taxable,
        vehicleDescription: p.vehicleDescription,
        numberOfTrips: p.numberOfTrips,
        clientContactName: p.clientContactName,
        clientContactPhone: p.clientContactPhone,
        clientVehicle: p.clientVehicle,
        crewCountRequired: p.crewCountRequired,
        crewRoleId: p.crewRoleId,
        xeroAccountCode: p.xeroAccountCode || undefined,
        xeroTaxType: p.xeroTaxType || undefined,
      },
      crew: (p.crew ?? []).map((c) => ({
        id: createId(),
        crewMemberId: c.crewMemberId,
        rateOverride: c.rateOverride,
        rateType: c.rateType || undefined,
        estimatedHours: c.estimatedHours,
      })),
    };
  };

  const duplicateM = useMutation(api.projectServicesWrites.duplicateServiceNative);
  const undoDuplicateM = useMutation(api.projectServicesWrites.undoDuplicateServiceNative);
  const undoCreateM = useMutation(api.projectServicesWrites.undoCreateServiceNative);

  return {
    /** Duplicate one service (a PLANNED copy, no crew). Returns the ids its exact Undo needs. */
    duplicate: async (serviceId: string): Promise<{ id: string; auditId: string }> => {
      const auditId = createId();
      const { id } = await duplicateM({ id: serviceId, orgId: requireOrg(), newId: createId(), now: Date.now(), actor: actor(), auditId });
      return { id, auditId };
    },
    /** The exact Undo of `duplicate`: ids only. */
    undoDuplicate: async (r: { id: string; auditId: string }): Promise<void> => {
      await undoDuplicateM({ id: r.id, orgId: requireOrg(), forwardAuditId: r.auditId, now: Date.now(), actor: actor() });
    },
    /** Create one service. Returns the ids its exact Undo (`undoCreate`) needs. */
    create: async (projectId: string, data: ProjectServiceFormValues): Promise<{ id: string; auditId: string }> => {
      const { input, crew } = buildInput(data);
      const auditId = createId();
      const { id } = await createM({
        id: createId(),
        orgId: requireOrg(),
        projectId,
        ...input,
        crew,
        now: Date.now(),
        actor: actor(),
        auditId,
      });
      return { id, auditId };
    },
    /** The exact Undo of `create`: ids only. Refused once the service was edited, got crew or was linked to a line. */
    undoCreate: async (r: { id: string; auditId: string }): Promise<void> => {
      await undoCreateM({ id: r.id, orgId: requireOrg(), forwardAuditId: r.auditId, now: Date.now(), actor: actor() });
    },

    update: async (serviceId: string, data: ProjectServiceFormValues): Promise<{ id: string }> => {
      const { input, crew } = buildInput(data);
      return updateM({
        id: serviceId,
        orgId: requireOrg(),
        ...input,
        crew, // always present (even []) → reconcile crew, mirroring the server's crewMemberIds != null
        now: Date.now(),
        actor: actor(),
        auditId: createId(),
      });
    },

    /** Structural — never gated by pricingLocked (#1230). */
    remove: async (serviceId: string): Promise<{ id: string }> => {
      return deleteM({ id: serviceId, orgId: requireOrg(), now: Date.now(), actor: actor(), auditId: createId() });
    },

    setStatus: async (serviceId: string, status: ServiceStatus): Promise<{ id: string }> => {
      return statusM({ id: serviceId, orgId: requireOrg(), status, now: Date.now(), actor: actor(), auditId: createId() });
    },

    bulkDelete: async (ids: string[]): Promise<{ deleted: number; skipped: number }> => {
      return bulkDeleteM({ ids, orgId: requireOrg(), now: Date.now(), actor: actor(), auditId: createId() });
    },

    bulkSetStatus: async (ids: string[], status: ServiceStatus): Promise<{ updated: number; skipped: number }> => {
      return bulkStatusM({ ids, orgId: requireOrg(), status, now: Date.now(), actor: actor(), auditId: createId() });
    },

    /** Atomic: moves the services AND their crew calls by whole days, or nothing.
     *  Undo is this same call with the negative offset. */
    shiftSchedule: async (
      projectId: string,
      input: { moves: { offsetDays: number; serviceIds: string[] }[] },
    ): Promise<{ services: number; crewCalls: number; undated: number; confirmedMoved: number }> => {
      const p = shiftScheduleSchema.parse(input);
      return shiftM({ projectId, orgId: requireOrg(), ...p, now: Date.now(), actor: actor(), auditId: createId() });
    },

    generate: async (projectId: string): Promise<{ created: number }> => {
      return generateM({ projectId, orgId: requireOrg(), now: Date.now(), actor: actor(), auditId: createId() });
    },

    clone: async (targetProjectId: string, sourceProjectId: string): Promise<{ cloned: number }> => {
      return cloneM({ targetProjectId, sourceProjectId, orgId: requireOrg(), now: Date.now(), actor: actor(), auditId: createId() });
    },

    convertLineItem: async (lineItemId: string): Promise<{ id: string }> => {
      return convertM({ serviceId: createId(), lineItemId, orgId: requireOrg(), now: Date.now(), actor: actor(), auditId: createId() });
    },
  };
}
