import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertStrLen, assertArrayMax } from "./lib/fieldGuards";
import * as enums from "./lib/validators";

/**
 * Browser-direct "Report Issue" write (FEATUREDOCS/64-incident-reporting.md — GitHub
 * #898). The in-app successor to the deleted Discord `/fault` command: creates a
 * `maintenanceRecords` row (type=REPAIR, incidentType/incidentSeverity set) AND flips
 * the reported asset's status IMMEDIATELY (product decision — no triage delay):
 * BROKEN_DAMAGED / NEEDS_SERVICE -> IN_MAINTENANCE, LOST_MISSING -> LOST.
 *
 * Deliberately NOT built on `maintenanceWrites.createNative`: that mutation's
 * `holdAssets` helper only transitions AVAILABLE -> IN_MAINTENANCE, so it silently
 * no-ops on the CHECKED_OUT assets this flow targets. This mutation instead
 * unconditionally patches the resolved asset's status once report-worthiness is
 * established (mirrors `warehouseWrites.forceReturnAsset`'s single-guard-then-patch
 * shape), independent of the maintenance hold/release state machine.
 *
 * Security bar (exact order): assertWritesEnabled(maintenance) ->
 * enforceBrowserWriteLimit -> requireOrgPermission(maintenance, create) ->
 * resolveActor. Every doc fetched by a GLOBAL by_cuid index is org-re-checked.
 * ConvexError only.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/** Statuses reported issues fall out of the available pool onto. */
function targetAssetStatus(incidentType: "BROKEN_DAMAGED" | "LOST_MISSING" | "NEEDS_SERVICE"): "IN_MAINTENANCE" | "LOST" {
  return incidentType === "LOST_MISSING" ? "LOST" : "IN_MAINTENANCE";
}

const INCIDENT_TYPE_LABEL: Record<string, string> = {
  BROKEN_DAMAGED: "Broken/damaged",
  LOST_MISSING: "Lost/missing",
  NEEDS_SERVICE: "Needs service",
};

async function requireLineInProject(
  ctx: MutationCtx,
  lineItemId: string,
  orgId: string,
  projectId: string,
): Promise<Doc<"projectLineItems">> {
  const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineItemId)).unique();
  if (!l || l.organizationId !== orgId || l.projectId !== projectId) {
    throw new ConvexError("Line item not found in project");
  }
  return l;
}

async function requireAssetInOrg(ctx: MutationCtx, assetId: string, orgId: string): Promise<Doc<"assets">> {
  const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).unique();
  if (!a || a.organizationId !== orgId) throw new ConvexError("Asset not found in organization: " + assetId);
  return a;
}

/**
 * Resolve the reported asset: an explicit assetId (asset detail page — no line
 * item in play), or via the reported line item (project / warehouse tabs),
 * falling back to the line's bulk asset for pooled items. Throws unless a
 * reportable (non-RETIRED) asset was found.
 */
async function resolveReportedAsset(
  ctx: MutationCtx,
  a: { orgId: string; assetId?: string; lineItemId?: string; projectId?: string },
): Promise<Doc<"assets">> {
  let resolvedAssetId = a.assetId || "";
  if (a.lineItemId) {
    if (!a.projectId) throw new ConvexError("projectId is required when reporting against a line item");
    const line = await requireLineInProject(ctx, a.lineItemId, a.orgId, a.projectId);
    resolvedAssetId = resolvedAssetId || line.assetId || line.bulkAssetId || "";
  }
  if (!resolvedAssetId) throw new ConvexError("An asset is required to report an issue");

  const asset = await requireAssetInOrg(ctx, resolvedAssetId, a.orgId);
  if (asset.status === "RETIRED") throw new ConvexError("Cannot report an issue on a retired asset");
  return asset;
}

/** Idempotent per (recordId, assetId) pair; rejects a link-id collision (mirrors maintenanceWrites.insertLink). */
async function linkIncidentAsset(ctx: MutationCtx, recordId: string, linkId: string, assetId: string): Promise<void> {
  const pair = await ctx.db
    .query("maintenanceRecordAssets")
    .withIndex("by_maintenanceRecordId_assetId", (q) => q.eq("maintenanceRecordId", recordId).eq("assetId", assetId))
    .first();
  if (pair) return;
  const idDup = await ctx.db.query("maintenanceRecordAssets").withIndex("by_cuid", (q) => q.eq("id", linkId)).unique();
  if (idDup) throw new ConvexError("Maintenance link id collision");
  await ctx.db.insert("maintenanceRecordAssets", { id: linkId, maintenanceRecordId: recordId, assetId });
}

/** A lost unit has nothing to photograph (a stocktake reports it missing from a bare shelf): only damage / service reports need a photo. */
function assertPhotosForIncident(photos: readonly string[], incidentType: string): void {
  if (photos.length === 0 && incidentType !== "LOST_MISSING") throw new ConvexError("At least one photo is required to report an issue");
}

// ─── reportIssueNative ─── maintenance:create
export const reportIssueNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    orgId: v.string(),
    recordId: v.string(),
    linkId: v.string(),
    projectId: v.optional(v.string()),
    lineItemId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    incidentType: enums.IncidentType,
    incidentSeverity: enums.IncidentSeverity,
    description: v.string(),
    photos: v.array(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "maintenance");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "maintenance", "create");
    const actor = await resolveActor(ctx, a.actor);

    assertStrLen(a.description, "description", { min: 1, max: 5000 });
    assertArrayMax(a.photos, "photos", 20);
    assertPhotosForIncident(a.photos, a.incidentType);

    const asset = await resolveReportedAsset(ctx, a);

    // Dup-guard by_cuid (GLOBAL): reject a cross-org collision, treat a same-org
    // collision as an idempotent retry.
    const dup = await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", a.recordId)).unique();
    if (dup && dup.organizationId !== a.orgId) throw new ConvexError("Maintenance record id already exists");
    if (dup) return { id: a.recordId };

    // The Undo finds its forward row by this id: a taken id would let it act on a row the caller did not write.
    await assertAuditIdFree(ctx, a.auditId);
    const title = `${INCIDENT_TYPE_LABEL[a.incidentType]} — ${asset.assetTag}`;

    await ctx.db.insert("maintenanceRecords", {
      id: a.recordId,
      organizationId: a.orgId,
      ...(a.projectId ? { projectId: a.projectId } : {}),
      type: "REPAIR",
      status: "SCHEDULED",
      title,
      description: a.description,
      reportedById: actor.userId,
      photos: a.photos,
      incidentType: a.incidentType,
      incidentSeverity: a.incidentSeverity,
      ...(a.lineItemId ? { lineItemId: a.lineItemId } : {}),
      createdAt: a.now,
      updatedAt: a.now,
    });

    await linkIncidentAsset(ctx, a.recordId, a.linkId, asset.id);

    // Flip the asset's status immediately — product decision: no triage delay.
    // Unconditional aside from the RETIRED guard in resolveReportedAsset (unlike
    // maintenanceWrites' holdAssets, which only transitions FROM AVAILABLE).
    const statusAfter = targetAssetStatus(a.incidentType);
    await ctx.db.patch(asset._id, { status: statusAfter, updatedAt: a.now });
    // The exact Undo's snapshot (`undoReportNative`): read back from THIS row, never supplied by the caller.
    const snapshot: IncidentReportDetails = {
      kind: "incidentReport", serverSavedAt: Date.now(), recordId: a.recordId, linkId: a.linkId,
      statusBefore: asset.status ?? null, updatedAtBefore: asset.updatedAt ?? null, statusAfter,
    };

    await writeActivityLog(ctx, {
      id: a.auditId,
      organizationId: a.orgId,
      action: "REPORT_ISSUE",
      entityType: "asset",
      entityId: asset.id,
      entityName: asset.assetTag,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Reported issue: ${title}`,
      details: snapshot,
      ...(a.projectId ? { projectId: a.projectId } : {}),
      assetId: asset.id,
      createdAt: a.now,
    });

    return { id: a.recordId };
  },
});

/** What `reportIssueNative` writes into its own audit row (server-written): everything the exact Undo restores. */
interface IncidentReportDetails {
  kind: "incidentReport";
  serverSavedAt: number;
  recordId: string;
  linkId: string;
  /** The asset's status and `updatedAt` before the flip (`null` = absent: restored as absent). */
  statusBefore: string | null;
  updatedAtBefore: number | null;
  statusAfter: string;
}

const isReportDetails = (d: unknown): d is IncidentReportDetails => {
  const x = d as Partial<IncidentReportDetails> | null;
  return !!x && x.kind === "incidentReport" && typeof x.serverSavedAt === "number" && typeof x.recordId === "string" && typeof x.linkId === "string" && typeof x.statusAfter === "string";
};

/**
 * undoReportNative — the EXACT reverse of ONE `reportIssueNative`, addressed by its forward `auditId` (a stocktake's
 * `Report missing` offers it). Ids only: the prior status and `updatedAt` come from the forward audit row. It refuses
 * as a whole, changing nothing and spending no marker, unless: the caller is the person who reported it, it is inside the
 * server-clock window, it is the first undo, the record is exactly as created (untouched, still `SCHEDULED`, one link row:
 * the one the report inserted) and the asset still carries the status the report gave it, untouched since. Then it deletes
 * the record and link and puts the asset back exactly (an absent status restored as absent).
 */
type UndoArgs = { orgId: string; assetId: string; forwardAuditId: string };
const CHANGED_SINCE = () => new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: that report was changed since." });

/** The forward audit row, proven this org's report of this asset, by this caller, inside the window and not yet undone. */
async function loadUndoableReport(ctx: MutationCtx, a: UndoArgs, actorUserId: string) {
  const forward = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.forwardAuditId)).first();
  if (!forward || forward.organizationId !== a.orgId || forward.entityType !== "asset" || forward.entityId !== a.assetId || forward.action !== "REPORT_ISSUE" || !isReportDetails(forward.details)) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That report was not found, so it can't be undone." });
  }
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", `undo:${a.forwardAuditId}`)).first();
  if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That report was already undone." });
  if (forward.userId !== actorUserId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who reported it can undo it." });
  assertWithinUndoWindow(forward.details.serverSavedAt, Date.now(), "change");
  return { forward, d: forward.details };
}

const recordUntouched = (r: Doc<"maintenanceRecords">, orgId: string, createdAt: number | undefined) =>
  r.organizationId === orgId && r.updatedAt === createdAt && r.createdAt === createdAt && (r.status ?? "SCHEDULED") === "SCHEDULED";

/** The record, its one link and the asset, each exactly as the report left them (else the whole Undo refuses). */
async function requireReportUntouched(ctx: MutationCtx, a: UndoArgs, forward: Doc<"activityLogs">, d: IncidentReportDetails) {
  const record = await ctx.db.query("maintenanceRecords").withIndex("by_cuid", (q) => q.eq("id", d.recordId)).unique();
  if (!record || !recordUntouched(record, a.orgId, forward.createdAt)) throw CHANGED_SINCE();
  const links = await ctx.db.query("maintenanceRecordAssets").withIndex("by_maintenanceRecordId", (q) => q.eq("maintenanceRecordId", d.recordId)).take(3);
  if (links.length !== 1 || links[0].id !== d.linkId || links[0].assetId !== a.assetId) throw CHANGED_SINCE();
  const asset = await requireAssetInOrg(ctx, a.assetId, a.orgId);
  if (asset.status !== d.statusAfter || asset.updatedAt !== forward.createdAt) throw CHANGED_SINCE();
  return { record, link: links[0], asset };
}

export const undoReportNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), assetId: v.string(), forwardAuditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "maintenance");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "maintenance", "create");
    const actor = await resolveActor(ctx, a.actor);
    const { forward, d } = await loadUndoableReport(ctx, a, actor.userId);
    const { record, link, asset } = await requireReportUntouched(ctx, a, forward, d);

    await ctx.db.delete(link._id);
    await ctx.db.delete(record._id);
    await ctx.db.patch(asset._id, { status: d.statusBefore ?? undefined, updatedAt: d.updatedAtBefore ?? undefined } as never);
    await writeActivityLog(ctx, {
      id: `undo:${a.forwardAuditId}`, organizationId: a.orgId, action: "UNDO", entityType: "asset", entityId: asset.id, entityName: asset.assetTag,
      userId: actor.userId, userName: actor.userName, summary: `Undid the issue report for ${asset.assetTag}`,
      details: { undoOf: a.forwardAuditId }, assetId: asset.id, createdAt: a.now,
    });
    return { ok: true };
  },
});

/**
 * Phase 4 danger classification (docs/designs/api-mcp-reimplementation.md §9).
 * Creates a maintenance record and flips the reported asset's status
 * (AVAILABLE/CHECKED_OUT -> IN_MAINTENANCE/LOST) — an ordinary, recoverable
 * report-an-issue create, not a warehouse movement or irreversible action.
 */
export const agentOps: AgentOpsAnnotations = {
  reportIssueNative: { danger: "medium" },
  // An exact reverse of one report: deletes the record and puts the asset's status back; confirm like a delete.
  undoReportNative: { danger: "high" },
};
