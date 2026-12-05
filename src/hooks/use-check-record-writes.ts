"use client";

import { useMutation } from "convex/react";
import { toast } from "sonner";
import { createId } from "@paralleldrive/cuid2";
import { useSession, useActiveOrganization } from "@/lib/auth-client";
import type { CheckRecordFormValues } from "@/lib/validations/check-item";
import { api } from "../../convex/_generated/api";
import { autoStatusToast } from "@/lib/project-status-automation";
import type { CheckConditionValue } from "../../convex/lib/assetCondition";

/**
 * Browser-direct CHECK-RECORD writes (Phase 3 — replaces the 7 composite writes in
 * src/server/check-records.ts). Each method calls the guarded
 * `api.checkRecordWrites.*` mutation, which folds the check-record insert + the
 * line/unit state transition + inline predictive maintenance into ONE atomic Convex
 * mutation. The client mints every id: one recordId per submitted check, and one
 * maintenance triple (maintenanceId / maintenanceLinkId / auditId) per DISTINCT
 * FAILED check item id (the predictive-maintenance plan). Dates → epoch ms.
 *
 * Signatures mirror the deleted server actions so the warehouse + check page rewires
 * are minimal.
 */

type Check = CheckRecordFormValues;
type Context = "PREP" | "RETURN";

/** Each submitted check + a fresh client-minted record id. */
function buildChecks(checks: Check[]) {
  return checks.map((c) => ({
    recordId: createId(),
    checkItemId: c.checkItemId,
    result: c.result,
    ...(c.value ? { value: c.value } : {}),
    ...(c.notes ? { notes: c.notes } : {}),
    ...(c.photos && c.photos.length ? { photos: c.photos } : {}),
  }));
}

/** One maintenance-id bundle per DISTINCT failed check item id (predictive plan). */
function buildPlan(checks: Check[]) {
  const failed = [...new Set(checks.filter((c) => c.result === "FAIL").map((c) => c.checkItemId))];
  return failed.map((checkItemId) => ({
    checkItemId,
    maintenanceId: createId(),
    maintenanceLinkId: createId(),
    auditId: createId(),
  }));
}

/** One maintenance-id bundle per DISTINCT failed check item id (immediate incident
 * report plan — distinct ids from buildPlan's predictive-maintenance bundle, since
 * a FAIL creates two separate maintenance records: the immediate REPAIR report and,
 * if the 2-of-3 threshold trips, the PREVENTATIVE trend record). */
function buildIncidentPlan(checks: Check[]) {
  const failed = [...new Set(checks.filter((c) => c.result === "FAIL").map((c) => c.checkItemId))];
  return failed.map((checkItemId) => ({
    checkItemId,
    maintenanceId: createId(),
    maintenanceLinkId: createId(),
    auditId: createId(),
  }));
}

export function useCheckRecordWrites() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;

  const completeCheckAndDeprepM = useMutation(api.checkRecordWrites.completeCheckAndDeprep);
  const completeCheckAndPackM = useMutation(api.checkRecordWrites.completeCheckAndPack);
  const completeCheckAndFlagM = useMutation(api.checkRecordWrites.completeCheckAndFlag);
  const completeCheckAndStoreM = useMutation(api.checkRecordWrites.completeCheckAndStore);
  const saveAdHocCheckM = useMutation(api.checkRecordWrites.saveAdHocCheck);
  const undoAdHocCheckM = useMutation(api.checkRecordWrites.undoAdHocCheckNative);
  const saveKitLevelChecksM = useMutation(api.checkRecordWrites.saveKitLevelChecks);
  const saveChildItemChecksM = useMutation(api.checkRecordWrites.saveChildItemChecks);

  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const requireOrg = (): string => {
    if (!orgId) throw new Error("No active organization");
    return orgId;
  };

  return {
    completeCheckAndDeprep: async (data: {
      projectId: string;
      lineItemId: string;
      assetId?: string;
      bulkAssetId?: string | null;
      checks: Check[];
    }): Promise<{ success: true }> => {
      return completeCheckAndDeprepM({
        orgId: requireOrg(),
        projectId: data.projectId,
        lineItemId: data.lineItemId,
        ...(data.assetId ? { assetId: data.assetId } : {}),
        ...(data.bulkAssetId ? { bulkAssetId: data.bulkAssetId } : {}),
        checks: buildChecks(data.checks),
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
    },

    completeCheckAndPack: async (data: {
      projectId: string;
      lineItemId: string;
      assetId?: string;
      bulkAssetId?: string | null;
      prepContainer?: string | null;
      /** #1296 — wins over `prepContainer` server-side, see `checkRecordOps.ts`'s `resolvePrepContainerId`. */
      containerId?: string | null;
      includeAccessoryIds?: string[];
      /** The packer confirmed taking a kit's serialised unit onto this line. */
      borrowFromKit?: boolean;
      checks: Check[];
    }): Promise<{ success: true; autoStatus: string | null }> => {
      // #1160 — packing the first item on a CONFIRMED job moves it to Prepping.
      // Announced here so the status never changes under the operator silently.
      const res = await completeCheckAndPackM({
        orgId: requireOrg(),
        projectId: data.projectId,
        lineItemId: data.lineItemId,
        ...(data.assetId ? { assetId: data.assetId } : {}),
        ...(data.bulkAssetId ? { bulkAssetId: data.bulkAssetId } : {}),
        prepContainer: data.prepContainer ?? undefined,
        containerId: data.containerId,
        ...(data.includeAccessoryIds ? { includeAccessoryIds: data.includeAccessoryIds } : {}),
        ...(data.borrowFromKit ? { borrowFromKit: true } : {}),
        checks: buildChecks(data.checks),
        maintenancePlan: buildPlan(data.checks),
        incidentPlan: buildIncidentPlan(data.checks),
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
      const copy = autoStatusToast(res.autoStatus);
      if (copy) toast(copy.title, { description: copy.description });
      return res;
    },

    completeCheckAndFlag: async (data: {
      projectId: string;
      lineItemId: string;
      assetId?: string;
      bulkAssetId?: string | null;
      checks: Check[];
      flagType: "FLAGGED_FAULTY" | "FLAGGED_TT_OVERDUE";
    }): Promise<{ success: true }> => {
      return completeCheckAndFlagM({
        orgId: requireOrg(),
        projectId: data.projectId,
        lineItemId: data.lineItemId,
        ...(data.assetId ? { assetId: data.assetId } : {}),
        ...(data.bulkAssetId ? { bulkAssetId: data.bulkAssetId } : {}),
        flagType: data.flagType,
        checks: buildChecks(data.checks),
        maintenancePlan: buildPlan(data.checks),
        incidentPlan: buildIncidentPlan(data.checks),
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
    },

    completeCheckAndStore: async (data: {
      projectId: string;
      lineItemId: string;
      assetId?: string;
      bulkAssetId?: string | null;
      checks: Check[];
      condition: "GOOD" | "DAMAGED" | "MISSING";
      notes?: string;
    }): Promise<{ success: true }> => {
      return completeCheckAndStoreM({
        orgId: requireOrg(),
        projectId: data.projectId,
        lineItemId: data.lineItemId,
        ...(data.assetId ? { assetId: data.assetId } : {}),
        ...(data.bulkAssetId ? { bulkAssetId: data.bulkAssetId } : {}),
        condition: data.condition,
        ...(data.notes ? { notes: data.notes } : {}),
        checks: buildChecks(data.checks),
        maintenancePlan: buildPlan(data.checks),
        incidentPlan: buildIncidentPlan(data.checks),
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
    },

    /**
     * Phase 16 (D50): also records the asset's condition word (`GOOD`/`FAIR`/`DAMAGED`,
     * `convex/lib/assetCondition.ts`) — the server forces DAMAGED on any FAIL and writes
     * only a changed word — and check-level `notes`. Returns the forward `auditId`,
     * which is all {@link undoAdHocCheck} needs.
     */
    saveAdHocCheck: async (data: {
      assetId: string;
      bulkAssetId?: string;
      checks: Check[];
      condition?: CheckConditionValue;
      notes?: string;
      /** The check form's own photos (fresh check-photo uploads; the server proves each). */
      photos?: string[];
    }): Promise<{ success: true; recordIds: string[]; auditId: string; condition: string | null }> => {
      return saveAdHocCheckM({
        orgId: requireOrg(),
        assetId: data.assetId,
        ...(data.bulkAssetId ? { bulkAssetId: data.bulkAssetId } : {}),
        checks: buildChecks(data.checks),
        maintenancePlan: buildPlan(data.checks),
        incidentPlan: buildIncidentPlan(data.checks),
        ...(data.condition ? { condition: data.condition } : {}),
        ...(data.notes ? { notes: data.notes } : {}),
        ...(data.photos?.length ? { photos: data.photos } : {}),
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
    },

    /**
     * The exact reverse of one {@link saveAdHocCheck} — ids only; the server restores
     * from that save's own audit row and refuses if anything changed since. The Scan
     * page wraps this in ONE closure shared by the toast and the Last scans row.
     */
    undoAdHocCheck: async (forwardAuditId: string): Promise<{ ok: boolean }> => {
      return undoAdHocCheckM({
        orgId: requireOrg(),
        forwardAuditId,
        auditId: createId(),
        now: Date.now(),
        actor: actor(),
      });
    },

    saveKitLevelChecks: async (
      projectId: string,
      kitId: string,
      lineItemId: string,
      context: Context,
      checks: Check[],
    ): Promise<{ success: true }> => {
      return saveKitLevelChecksM({
        orgId: requireOrg(),
        projectId,
        kitId,
        lineItemId,
        context,
        checks: buildChecks(checks),
        now: Date.now(),
        actor: actor(),
      });
    },

    saveChildItemChecks: async (
      projectId: string,
      lineItemId: string,
      assetId: string | undefined,
      bulkAssetId: string | undefined | null,
      context: Context,
      checks: Check[],
    ): Promise<{ success: true }> => {
      return saveChildItemChecksM({
        orgId: requireOrg(),
        projectId,
        lineItemId,
        ...(assetId ? { assetId } : {}),
        ...(bulkAssetId ? { bulkAssetId } : {}),
        context,
        checks: buildChecks(checks),
        maintenancePlan: buildPlan(checks),
        incidentPlan: buildIncidentPlan(checks),
        now: Date.now(),
        actor: actor(),
      });
    },
  };
}
