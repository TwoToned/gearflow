import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertEmitSideEffectsAgentTrue } from "./lib/agentArgs";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { reserveProjectNumberCounter } from "./lib/projectNumberCounter";
import { renderProjectNumber, scopeKeyFor } from "./lib/projectNumber";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { assertProjectMoneyFields, assertFinite } from "./lib/moneyGuards";
import { assertStrLen, assertTags } from "./lib/fieldGuards";
import { MAX_TAGS } from "./lib/tagLimits";
import { assertBulkSizeOk } from "./lib/rateLimiter";
import { assertDatesMovable } from "./lib/projectDatesLock";
import { assertRefInOrg, assertClientContactBelongsToClient, assertMemberInOrg } from "./lib/orgRef";
import { assertJobTypeAssignable } from "./lib/jobTypesRead";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { getKitByCuid } from "./lib/kits";
import { assertNoBlockingCommentsInMutation } from "./lib/blockingCommentsGate";
import { enqueueWebhookEvent } from "./lib/webhookEnqueue";
import {
  assertPricingUnlocked,
  crossesIntoSnapshotStatus,
  LOCKED_PROJECT_FIELDS,
  requireCanUnlockPricing,
  pricingLockRaiseFields,
} from "./lib/projectLocks";
import { captureProjectSnapshot } from "./lib/projectSnapshots";
import { hasAcceptedQuote } from "./lib/quoteState";
import { emitProjectActivityEvent } from "./lib/activityEvents";

/** Forward status transitions that a project's open BLOCKING comments must gate
 *  (parity with src/server/projects.ts BLOCKED_FORWARD_PROJECT_STATUSES). */
const BLOCKED_FORWARD_STATUSES = new Set(["PREPPING", "CHECKED_OUT", "ON_SITE"]);
const blockedForwardLabel = (status: string): string =>
  `move this project to ${status.toLowerCase().replaceAll("_", " ")}`;
import { sanitizeClientSet } from "./lib/sanitizeSet";
import { writeActivityLog } from "./lib/audit";
import { diffFields, recordFieldEdit } from "./lib/fieldEditUndo";
import { bumpProjectCounters } from "./lib/counters";
import * as enums from "./lib/validators";
import { projectWriteFields } from "./projects";
import { setAssetsStatus } from "./warehouseOps";
import { removeLineItemCascadeCore } from "./projectLineItems";
import { deleteCrewAssignmentCascadeCore } from "./crewAssignments";
import { deleteAllForProjectCore } from "./projectCategories";
import { liveRows, versionRows } from "./lib/versionScope";
import { applyLineageAdd, applyVersionDeletePool } from "./lib/lineagePool";
import { stampLocationMovement } from "./lib/locationMovement";
import { isTextLine } from "./lib/textLine";
import { listProjectVersions, createLiveVersionForProject } from "./lib/projectVersionState";

/**
 * Native PROJECT write mutations (Phase 5) — the MONEY-FREE project writes only:
 * status change, notes, archive. Each does RBAC(requireOrgPermission "project",
 * "update") + invariant + atomic audit in one transaction.
 *
 * The financial writes (createProject/updateProject and every line-item write) call
 * recalculateProjectTotals and are deliberately NOT here — those stay server-side so
 * the totals math is untouched (parity preserved by construction) until they get the
 * dedicated recalc-parity treatment. Browser-direct (the NATIVE_PROJECT_WRITES legacy server-action gate was removed in the cutover).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/** Resolved auto project-number config, passed by the caller (the format/reset/
 *  padding originate in Postgres `organization.metadata`, which has no Convex
 *  mirror, and `parts` are computed in the org timezone server-side). When
 *  present + `projectNumber` is omitted, createNative allocates the number
 *  in-mutation (scopeKey → reserve sequence → render → clash-guard → retry). */
const autoNumberValidator = v.object({
  format: v.string(),
  reset: v.union(v.literal("NONE"), v.literal("YEARLY"), v.literal("MONTHLY"), v.literal("DAILY")),
  padding: v.number(),
  parts: v.object({ year: v.number(), month: v.number(), day: v.number() }),
});
/** How the Activity rail names a note field (never its text). */
const NOTE_LABEL = { crewNotes: "crew notes", internalNotes: "internal notes", clientNotes: "client notes" } as const;

const NOTES_FIELD = v.union(
  v.literal("crewNotes"),
  v.literal("internalNotes"),
  v.literal("clientNotes"),
);

/**
 * Mirrors `projectSchema` (src/lib/validations/project.ts) string-length/format bounds
 * not already covered by `assertProjectMoneyFields` — name, projectNumber, description,
 * the site-contact fields, and the three long-form notes fields. `v.string()` only
 * enforces type, not these business constraints, so a browser-direct caller bypassing
 * the client Zod parse could otherwise write an unbounded string (R-8.6.2). `null`/
 * `undefined` fields are left untouched by the caller — `assertStrLen` skips them.
 */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `set` is v.any(): validate + normalise a supplied `tags` in place (R-8.6.2). */
function guardSetTags(setObj: Record<string, unknown>): void {
  if ("tags" in setObj) setObj.tags = assertTags(setObj.tags) ?? [];
}
function assertProjectFields(f: {
  name?: string | null;
  projectNumber?: string | null;
  description?: string | null;
  siteContactName?: string | null;
  siteContactPhone?: string | null;
  siteContactEmail?: string | null;
  accessNote?: string | null;
  crewNotes?: string | null;
  internalNotes?: string | null;
  clientNotes?: string | null;
}): void {
  assertStrLen(f.name, "name", { min: 1, max: 200 });
  assertStrLen(f.projectNumber, "projectNumber", { max: 50 });
  assertStrLen(f.description, "description", { max: 2000 });
  assertStrLen(f.siteContactName, "siteContactName", { max: 200 });
  assertStrLen(f.siteContactPhone, "siteContactPhone", { max: 50 });
  assertStrLen(f.accessNote, "accessNote", { max: 500 });
  // No shared email-format primitive in fieldGuards.ts — small local inline check
  // (mirrors projectSchema's `.email().max(200)`, empty string allowed — the schema's
  // `.or(z.literal(""))` escape hatch for "no contact email set").
  if (f.siteContactEmail != null && f.siteContactEmail !== "") {
    if (f.siteContactEmail.length > 200 || !EMAIL_RE.test(f.siteContactEmail)) {
      throw new ConvexError({ code: "INVALID_FIELD", message: "siteContactEmail must be a valid email address." });
    }
  }
  assertStrLen(f.crewNotes, "crewNotes", { max: 5000 });
  assertStrLen(f.internalNotes, "internalNotes", { max: 5000 });
  assertStrLen(f.clientNotes, "clientNotes", { max: 5000 });
}

/**
 * THE project status transition (its gates, snapshot, lock raise, audit row and
 * webhook). `updateStatusNative` and `discardDraftNative`'s cancel both run through
 * it, so no caller can move a job's status around those rules with a raw patch.
 * The caller has already checked permission, the project's org and that it is not a template.
 */
export async function transitionProjectStatus(
  ctx: MutationCtx,
  { orgId, project, status, actor, auditId, emitSideEffects, now }: {
    orgId: string;
    project: Doc<"projects">;
    status: Doc<"projects">["status"] & string;
    actor: { userId: string; userName: string };
    auditId: string;
    emitSideEffects?: boolean;
    now: number;
  },
): Promise<{ id: string }> {
  const id = project.id;
  const from = project.status ?? "";
  // Open blocking comments gate a FORWARD move into PREPPING/CHECKED_OUT/ON_SITE (parity
  // with the deleted server action). Only on an actual status change (template excluded above).
  if (from !== status && BLOCKED_FORWARD_STATUSES.has(status)) {
    await assertNoBlockingCommentsInMutation(ctx, orgId, id, { actionLabel: blockedForwardLabel(status) });
  }

  // #1230: the HARD_LOCKED tier (and its revert-out-of gate) is deleted along
  // with the rest of the 4-tier lock system — #987 already made a client's
  // stored document immutable regardless of project status, so a status
  // revert out of COMPLETED/INVOICED needs no separate protection. A status
  // change is always structural — never gated.

  // #986 (decision 3): a project may not advance to CONFIRMED until a quote
  // revision has been ACCEPTED — confirming a job the client never agreed to
  // price is the failure the whole revision model exists to prevent.
  // Overridable by `canUnlockPricing`'s audience (D42 — owner/admin/manager,
  // or this project's own PM). #1230 drops the freeform justification text
  // this override used to require — `logActivity` already records who/what/
  // when on every write, so a permission check is the whole gate now.
  // Deliberately only on an actual transition INTO CONFIRMED: re-saving a
  // project that is already CONFIRMED never re-prompts, and a later revision
  // superseding the accepted one doesn't retroactively invalidate the status.
  const confirmingWithoutQuote = from !== status && status === "CONFIRMED" && !(await hasAcceptedQuote(ctx, orgId, id, now));
  if (confirmingWithoutQuote) {
    await requireCanUnlockPricing(ctx, orgId, id, actor.userId);
  }

  await ctx.db.patch(project._id, { status, updatedAt: now });
  await bumpProjectCounters(ctx, orgId, project, { ...project, status });

  // #792: whole-project snapshot on every crossing into CONFIRMED/COMPLETED —
  // forward advance OR a revert-then-re-advance re-crossing. Read AFTER the
  // status patch above so the snapshot's own `project` entry carries the new
  // status too (statusFrom/statusTo record the transition separately).
  if (crossesIntoSnapshotStatus(from, status)) {
    const patched = await ctx.db.get(project._id);
    if (patched) {
      await captureProjectSnapshot(ctx, {
        orgId,
        project: patched,
        reason: status as "CONFIRMED" | "COMPLETED",
        statusFrom: from,
        statusTo: status,
        actor,
        now,
      });
    }
  }

  // The whole rule (#1230, D-table): pricing locks when the project REACHES
  // CONFIRMED. Idempotent (never re-stamps an already-locked project) and
  // one-directional — a later revert (CONFIRMED -> QUOTING) deliberately
  // does NOT clear it (D57): "this job has a quote out" stays true; only a
  // person lowers the flag, via `unlockPricingNative`.
  let pricingJustLocked = false;
  if (from !== status && status === "CONFIRMED" && project.pricingLocked !== true) {
    await ctx.db.patch(project._id, pricingLockRaiseFields(actor, now));
    pricingJustLocked = true;
  }

  await writeActivityLog(ctx, {
    id: auditId,
    organizationId: orgId,
    action: "STATUS_CHANGE",
    entityType: "project",
    entityId: id,
    entityName: project.projectNumber,
    userId: actor.userId,
    userName: actor.userName,
    summary: `Changed project ${project.projectNumber} status from ${from} to ${status}${pricingJustLocked ? " — pricing locked" : ""}`,
    details: { changes: [{ field: "status", from, to: status }] },
    metadata: pricingJustLocked ? { pricingLocked: true } : undefined,
    projectId: id,
    createdAt: now,
  });

  // Fired only on an actual status change (folded from the server tail's
  // `emitWebhookEvent("project.status_changed")`, now in the same transaction).
  // Best-effort: a webhook read/insert failure must never roll back the status write.
  if (emitSideEffects === true && from !== status) {
    try {
      await enqueueWebhookEvent(ctx, orgId, "project.status_changed", {
        projectId: id,
        projectNumber: project.projectNumber,
        name: project.name,
        from,
        to: status,
      }, now);
    } catch {
      // swallow — mirrors src/server/projects.ts `void emitWebhookEvent(...)`.
    }
  }

  return { id };
}

export const updateStatusNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    status: enums.ProjectStatus,
    actor: actorValidator,
    auditId: v.string(),
    // Gate for the folded `project.status_changed` webhook. OPTIONAL + only honored
    // when `=== true`, so the pre-fold app image (never passes it) does NOT double-emit
    // — its own server tail still emits during the deploy window; the new app/browser
    // passes emitSideEffects:true once its tail is gated off by `!nativeProjectWrites()`.
    // Expand-contract (mirrors convex/lineItemWrites.ts).
    emitSideEffects: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, status, actor: suppliedActor, auditId, emitSideEffects, now }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "update");
    await assertEmitSideEffectsAgentTrue(ctx, emitSideEffects);
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    if (project.isTemplate) {
      throw new ConvexError({ code: "TEMPLATE_STATUS", message: "Templates don't have a status." });
    }
    return transitionProjectStatus(ctx, { orgId, project, status, actor, auditId, emitSideEffects, now });
  },
});

export const updateNotesNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    field: NOTES_FIELD,
    notes: v.union(v.string(), v.null()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, field, notes, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // projectSchema bounds crewNotes/internalNotes/clientNotes to 5000 chars — a
    // browser-direct caller bypassing the client Zod parse would otherwise be able to
    // write an unbounded note (R-8.6.2).
    assertStrLen(notes, field, { max: 5000 });

    // `undefined` clears the field (matches the server action's notes || null).
    await ctx.db.patch(project._id, { [field]: notes ?? undefined, updatedAt: now });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "project",
      entityId: id,
      entityName: project.projectNumber,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Updated ${field} on project ${project.projectNumber}`,
      projectId: id,
      createdAt: now,
    });
    // The Activity rail + the notes card's "Saved · Sam · Thu 6 Nov" line (derived from
    // this event; no stored `updatedBy`). It names the field only: NEVER the note text, which
    // for Internal notes must not reach a feed everyone with job read can see.
    await emitProjectActivityEvent(ctx, {
      orgId, projectId: id, actor, now, action: "note_updated", targetType: "notes", targetId: field,
      summary: `updated the ${NOTE_LABEL[field]}`, metadata: { field },
    });

    return { id };
  },
});

export const archiveNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    await ctx.db.patch(project._id, { status: "CANCELLED", updatedAt: now });
    await bumpProjectCounters(ctx, orgId, project, { ...project, status: "CANCELLED" });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "project",
      entityId: id,
      entityName: project.projectNumber,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Archived project ${project.projectNumber}`,
      details: { archived: true },
      projectId: id,
      createdAt: now,
    });

    return { id };
  },
});

/**
 * The recalc-OWNED money totals. They are derived from the full line-item/service/
 * sub-hire/assignment set by `recalcProjectTotals` (convex/lib/recalc.ts) and must NEVER
 * come from a client — a browser-direct caller could otherwise `set:{ total:0, margin:1e9 }`
 * and forge the project's financials. The legit server path never sends these (createProject
 * omits them; updateProject builds a Zod-validated set with no totals), so stripping is
 * non-breaking. `taxRate`/`discountPercent` are recalc INPUTS and stay settable.
 */
const PROJECT_MONEY_ANCHORS = [
  "equipmentRevenue", "serviceCostTotal", "labourCostTotal", "subHireCostTotal",
  "subtotal", "discountAmount", "taxAmount", "total", "margin",
  // WS1 (#940) — depositPaid/invoicedTotal are now DERIVED from this
  // project's invoices (convex/lib/recalc.ts), same anchor treatment as the
  // rest of this list — never client-writable, regardless of lock tier.
  "depositPaid", "invoicedTotal",
  // T3 (#1091, docs/designs/tax-model.md §5) — recalc OUTPUTS alongside
  // taxAmount: the per-rate breakdown and the EXEMPT/UNSET/COMPUTED
  // disambiguator. Same anchor treatment — never client-writable.
  "taxBreakdown", "taxStatus",
] as const;

/**
 * SERVER-OWNED project fields that no client patch may set, for the same reason
 * as `PROJECT_MONEY_ANCHORS` but a different authority. `revision` (#986) is the
 * shared quote/project version counter — written ONLY by `createNative` (seeded
 * to 1) and `quotesWrites.newVersionNative`. A client-settable revision would let
 * a browser caller renumber, skip or rewind versions, which breaks monotonicity
 * and would silently orphan the quote rows keyed to those numbers.
 *
 * `liveRevision` (#1080/#1085) is the NEW pointer at the version currently
 * projected onto the live tables — `revision` stays the allocator (highest
 * number ever handed out). Written only by `createNative` (seeded to 1) and
 * `quotesWrites.newVersionNative` (the older `saveVersionNative`/promote
 * mutations that also used to write it were deleted in #1229 Phase 3,
 * superseded by `convex/versions.ts`'s `createNative`/`makeLiveNative` on the
 * real `projectVersions` table). A client-settable `liveRevision` would let a
 * browser caller point the project at an arbitrary version with no restore,
 * silently desyncing the live tables from what the pointer claims is live.
 */
const PROJECT_SERVER_OWNED = ["revision", "liveRevision"] as const;

/** Immutable on a general `updateNative` patch: the money anchors + the
 * server-owned fields + `isTemplate` (a project is never flipped to a template in
 * place — that's a saveAsTemplate copy). `projectNumber` stays editable (a legit
 * code edit). */
export const PROJECT_UPDATE_IMMUTABLE = [...PROJECT_MONEY_ANCHORS, ...PROJECT_SERVER_OWNED, "isTemplate"] as const;

const PROJECT_NEVER_CLEAR = new Set<string>([
  "id", "organizationId", "projectNumber", ...PROJECT_UPDATE_IMMUTABLE,
]);

/**
 * clientContactId (WS9 #948) validate/clear-on-client-change for the general
 * `updateNative` set/clear patch — split out of the handler to keep its own
 * complexity from growing further (that function is already a pre-existing
 * complexity hotspot). Validates against the project's (possibly
 * reassigned-in-this-same-call) clientId when explicitly set; throws on an
 * invalid pairing. Returns true when the caller's `setObj`/`clear` should have
 * `clientContactId` cleared — a contact tied to the OLD client must never
 * silently carry over onto a newly-assigned (or newly-cleared) client.
 */
async function shouldClearStaleClientContactId(
  ctx: MutationCtx,
  orgId: string,
  project: { clientId?: string; clientContactId?: string },
  setObj: Record<string, unknown>,
  clear: string[],
): Promise<boolean> {
  const effectiveClientId = typeof setObj.clientId === "string" ? setObj.clientId : project.clientId;
  if (typeof setObj.clientContactId === "string") {
    if (!effectiveClientId) {
      throw new ConvexError({ code: "INVALID_FIELD", message: "clientContactId requires a clientId." });
    }
    await assertClientContactBelongsToClient(ctx, setObj.clientContactId, effectiveClientId, orgId);
    return false;
  }
  const clientIdChanged = typeof setObj.clientId === "string" && setObj.clientId !== project.clientId;
  const clientIdCleared = clear.includes("clientId");
  return (clientIdChanged || clientIdCleared) && !!project.clientContactId;
}

/**
 * clientContactId (WS9 #948) validate-on-create — must belong to the SAME client
 * being set, or a caller could pin the project's PDFs/Xero mapping at another
 * client's contact.
 */
async function assertClientContactOnCreate(
  ctx: MutationCtx,
  orgId: string,
  clientId: string | undefined,
  clientContactId: string | undefined,
): Promise<void> {
  if (!clientContactId) return;
  if (!clientId) {
    throw new ConvexError({ code: "INVALID_FIELD", message: "clientContactId requires a clientId." });
  }
  await assertClientContactBelongsToClient(ctx, clientContactId, clientId, orgId);
}

/** True when `existing` was made by this very create call retried: the caller's own CREATE audit row, this org and project. */
async function isReplayOfCreate(
  ctx: MutationCtx,
  existing: { id: string; organizationId: string },
  orgId: string,
  auditId: string,
  userId: string,
): Promise<boolean> {
  if (existing.organizationId !== orgId) return false;
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", auditId)).first();
  return !!row && row.organizationId === orgId && row.entityId === existing.id && row.action === "CREATE" && row.userId === userId;
}

/**
 * The project fields `recalcProjectTotals` reads (its INPUTS; the outputs are
 * `PROJECT_MONEY_ANCHORS`). Writing one without recalculating leaves the stored
 * totals stale until some later line write, so `updateNative` decides here, in the
 * same transaction, rather than trusting each client to remember a follow-up call.
 */
const RECALC_INPUT_FIELDS = ["taxRate", "discountPercent"] as const;

/**
 * The edit's ONE audit row. It carries the exact-Undo snapshot (`details.fieldEdit`: before/after of ONLY
 * the fields that changed, `lib/fieldEditUndo.ts`), which `projectEditUndo.undoUpdateNative` reads back, ids
 * only. The activity readers redact that snapshot by field name with the same lists as `details.changes`
 * (`lib/activityPay.ts`), so no field is hand-picked here. A save that changed nothing writes a plain row.
 */
async function auditProjectEdit(
  ctx: MutationCtx,
  a: {
    orgId: string; project: Doc<"projects">; setObj: Record<string, unknown>; clear: string[];
    actor: { userId: string; userName: string }; auditId: string; now: number; summary: string;
    /** The write opted into the dates lock (`lockDates`): recorded, so the exact Undo honours it too. */
    lockDates?: boolean;
  },
): Promise<void> {
  const fields = [...Object.keys(a.setObj), ...a.clear].filter((f) => f !== "updatedAt");
  const after = await ctx.db.get(a.project._id);
  const diff = after ? diffFields(a.project as Record<string, unknown>, after as Record<string, unknown>, fields) : null;
  const base = {
    orgId: a.orgId, entityType: "project", entityId: a.project.id, entityName: a.project.projectNumber,
    auditId: a.auditId, actor: a.actor, summary: a.summary, now: a.now, links: { projectId: a.project.id },
  };
  if (diff) return recordFieldEdit(ctx, { ...base, diff, ...(a.lockDates ? { extraDetails: { lockDates: true } } : {}) });
  await writeActivityLog(ctx, {
    id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "project", entityId: a.project.id,
    entityName: a.project.projectNumber, userId: a.actor.userId, userName: a.actor.userName, summary: a.summary,
    projectId: a.project.id, createdAt: a.now,
  });
}

export async function recalcIfInputsWritten(
  ctx: MutationCtx,
  orgId: string,
  id: string,
  setObj: Record<string, unknown>,
  clear: string[],
  now: number,
): Promise<void> {
  if (!RECALC_INPUT_FIELDS.some((f) => f in setObj || clear.includes(f))) return;
  await recalcProjectTotals(ctx, id, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), now);
}

/**
 * updateNative — general project field patch (set/clear) + UPDATE audit, atomic.
 * RBAC(project, update). STALE-COMMENT FIX: the former `updateProject` server action
 * this mutation replaced is gone — `projectSchema.parse()` now runs client-side in
 * `use-native-project-writes.ts` `update()` before calling this mutation directly, and
 * the conditional recalc (only when taxRate changes) is a separate best-effort
 * `recalcNative` call from that same hook, not a server-side step. Because a
 * browser-direct caller can skip the client Zod parse entirely, `assertProjectMoneyFields`
 * + `assertProjectFields` re-enforce the same bounds here, server-side (R-8.6.2).
 */
export const updateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    set: v.any(),
    clear: v.array(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
    // The Schedule's date move (UX Phase 18): refuse a date change on a job whose dates are locked
    // (gear out, or finished). Opt-in, so the job's own edit and Logistics surfaces are unchanged.
    lockDates: v.optional(v.boolean()),
  },
  handler: async (ctx, { id, orgId, set, clear, actor: suppliedActor, auditId, now, lockDates }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    if (lockDates) assertDatesMovable(project.status, [...Object.keys(sanitizeClientSet(set, PROJECT_UPDATE_IMMUTABLE)), ...clear]);

    // strip organizationId/id (no cross-tenant reassign) + the recalc-owned money anchors,
    // the server-owned `revision` counter (#986) and isTemplate (no client-forged totals,
    // no client-renumbered revisions, no in-place template flip).
    const setObj = sanitizeClientSet(set, PROJECT_UPDATE_IMMUTABLE);
    guardSetTags(setObj);

    // #1230: setting or clearing a locked project field (taxRate/discountPercent)
    // is a MONEY write, gated by `pricingLocked` — the project row itself is
    // always "live" (no versionId concept on `projects`).
    const touchesLockedField = LOCKED_PROJECT_FIELDS.some((f) => f in setObj || clear.includes(f));
    if (touchesLockedField) assertPricingUnlocked(project);

    // Bound-check the recalc-INPUT money fields — `set` is v.any() (Convex only
    // enforces "is a number", not range/finiteness), and a browser-direct caller
    // bypasses the client Zod schema entirely. Without this, a forged
    // `taxRate: -1e9` or `discountPercent: NaN` would poison recalcProjectTotals.
    assertProjectMoneyFields({
      taxRate: typeof setObj.taxRate === "number" ? setObj.taxRate : undefined,
      discountPercent: typeof setObj.discountPercent === "number" ? setObj.discountPercent : undefined,
      billingWeeksOverride: typeof setObj.billingWeeksOverride === "number" ? setObj.billingWeeksOverride : undefined,
      billingDaysOverride: typeof setObj.billingDaysOverride === "number" ? setObj.billingDaysOverride : undefined,
    });

    // Bound-check the string fields projectSchema constrains (same rationale as the
    // money bound-check above — `set` is v.any()).
    assertProjectFields({
      name: typeof setObj.name === "string" ? setObj.name : undefined,
      projectNumber: typeof setObj.projectNumber === "string" ? setObj.projectNumber : undefined,
      description: typeof setObj.description === "string" ? setObj.description : undefined,
      siteContactName: typeof setObj.siteContactName === "string" ? setObj.siteContactName : undefined,
      siteContactPhone: typeof setObj.siteContactPhone === "string" ? setObj.siteContactPhone : undefined,
      siteContactEmail: typeof setObj.siteContactEmail === "string" ? setObj.siteContactEmail : undefined,
      accessNote: typeof setObj.accessNote === "string" ? setObj.accessNote : undefined,
      crewNotes: typeof setObj.crewNotes === "string" ? setObj.crewNotes : undefined,
      internalNotes: typeof setObj.internalNotes === "string" ? setObj.internalNotes : undefined,
      clientNotes: typeof setObj.clientNotes === "string" ? setObj.clientNotes : undefined,
    });

    // rentalStartDate/rentalEndDate feed the double-booking overlap check in
    // convex/lib/availabilityCore.ts (`start <= end && end >= start` comparisons) — every
    // comparison against NaN evaluates false in JS, so a forged `rentalStartDate: NaN`
    // would silently make every overlap check report "no conflict" and defeat the
    // double-booking guard for this project's future line-item adds.
    assertFinite(typeof setObj.rentalStartDate === "number" ? setObj.rentalStartDate : undefined, "rentalStartDate");
    assertFinite(typeof setObj.rentalEndDate === "number" ? setObj.rentalEndDate : undefined, "rentalEndDate");
    // projectStartDate/projectEndDate (WS2 #941) — same NaN hazard via getProjectWindow.
    assertFinite(typeof setObj.projectStartDate === "number" ? setObj.projectStartDate : undefined, "projectStartDate");
    assertFinite(typeof setObj.projectEndDate === "number" ? setObj.projectEndDate : undefined, "projectEndDate");

    // Org-validate a reassigned clientId — `set` is v.any(), and clientId is read via a
    // GLOBAL by_cuid index (src/lib/clients-read.ts getClientById), never re-checked
    // against the project's org at that read site. Without this, a browser-direct caller
    // could point their own project at another org's client and leak its full PII record
    // (name/contact/billing address) onto their project detail page.
    if (typeof setObj.clientId === "string") {
      await assertRefInOrg(ctx, "clients", setObj.clientId, orgId);
    }
    // Same class as clientId (a sibling the earlier IDOR fix missed): locationId is
    // resolved by service-token server reads (crew-calendar/project-services) via a GLOBAL
    // by_cuid `getLocationById` that no-ops requireOrgReadDoc for service tokens — so a
    // browser-direct caller could point their project at another org's location and leak
    // its name + physical street address. Validate on write (the only reliable guard).
    if (typeof setObj.locationId === "string") {
      await assertRefInOrg(ctx, "locations", setObj.locationId, orgId);
    }
    // The type must be in the org's job type list; a REMOVED type may stay on a job that has it, never be newly given.
    if ("type" in setObj) await assertJobTypeAssignable(ctx, orgId, setObj.type, project.type);

    // clientContactId (WS9 #948) — validate/clear-on-client-change, extracted to
    // keep this already-large handler's own complexity from growing further.
    if (await shouldClearStaleClientContactId(ctx, orgId, project, setObj, clear)) {
      delete setObj.clientContactId;
      if (!clear.includes("clientContactId")) clear = [...clear, "clientContactId"];
    }

    // A general update that also moves the status FORWARD into PREPPING/CHECKED_OUT/ON_SITE
    // must clear the blocking-comment gate too (parity with the server updateProject path).
    const nextStatus = typeof setObj.status === "string" ? setObj.status : undefined;
    if (nextStatus && nextStatus !== project.status && BLOCKED_FORWARD_STATUSES.has(nextStatus) && !project.isTemplate) {
      await assertNoBlockingCommentsInMutation(ctx, orgId, id, { actionLabel: blockedForwardLabel(nextStatus) });
    }
    if (clear.length === 0) {
      await ctx.db.patch(project._id, setObj);
      await bumpProjectCounters(ctx, orgId, project, { ...project, ...setObj });
    } else {
      const { _id, _creationTime, ...rest } = project;
      const merged: Record<string, unknown> = { ...rest, ...setObj };
      for (const k of clear) {
        if (PROJECT_NEVER_CLEAR.has(k)) continue;
        delete merged[k];
      }
      await ctx.db.replace(project._id, merged as typeof rest);
      await bumpProjectCounters(ctx, orgId, project, merged);
    }

    await recalcIfInputsWritten(ctx, orgId, id, setObj, clear, now);

    const name = (typeof setObj.name === "string" ? setObj.name : undefined) ?? project.name;
    await auditProjectEdit(ctx, {
      orgId, project, setObj, clear, actor, auditId, now, summary: `Updated project ${project.projectNumber} - ${name}`, lockDates,
    });

    return { id };
  },
});

const tagBatchArgs = {
  orgId: v.string(),
  ids: v.array(v.string()),
  tag: v.string(),
  actor: actorValidator,
  auditId: v.string(),
  now: v.number(),
};

type TagBatchArgs = {
  orgId: string; ids: string[]; tag: string;
  actor: { userId: string; userName: string }; auditId: string; now: number;
};

/**
 * Shared body of addTagNative/removeTagNative: the tag is applied to the CURRENT tags
 * read inside the transaction (never a client-computed array, so a concurrent edit of a
 * row's other tags is never lost). Every id is org-checked through the global by_cuid
 * index. Returns the ids whose tags actually changed — Undo of an add calls remove on
 * exactly those, so a tag a row already had survives the Undo.
 */
async function applyTagBatch(
  ctx: MutationCtx,
  a: TagBatchArgs,
  mode: "add" | "remove",
): Promise<{ changed: string[]; full: string[] }> {
  const tag = assertTags([a.tag])![0];
  await assertWritesEnabled(ctx, "project");
  await enforceBrowserWriteLimit(ctx);
  await assertBulkSizeOk(ctx, a.ids.length);
  await requireOrgPermission(ctx, a.orgId, "project", "update");
  const actor = await resolveActor(ctx, a.actor);
  const changed: { id: string; name: string }[] = [];
  const full: string[] = [];
  for (const id of new Set(a.ids)) {
    const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!p) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (p.organizationId !== a.orgId) throw new ConvexError("Forbidden: organization mismatch.");
    const next = nextTags(p.tags ?? [], tag, mode);
    if (!next) {
      if (mode === "add" && isTagListFull(p.tags ?? [], tag)) full.push(id);
      continue;
    }
    await ctx.db.patch(p._id, { tags: next, updatedAt: a.now });
    changed.push({ id, name: p.name });
  }
  // One activity row PER changed job (each job's own Activity must show it), sharing one
  // summary. Bounded by assertBulkSizeOk above; `${auditId}:${i}` keeps each row idempotent
  // (the scanIntake pattern).
  const summary = `${mode === "add" ? "Tagged" : "Removed tag from"} ${changed.length} job${changed.length === 1 ? "" : "s"}: ${tag}`;
  for (const [i, c] of changed.entries()) {
    await writeActivityLog(ctx, {
      id: `${a.auditId}:${i}`, organizationId: a.orgId, action: "UPDATE", entityType: "project",
      entityId: c.id, entityName: c.name,
      userId: actor.userId, userName: actor.userName,
      summary,
      createdAt: a.now,
    });
  }
  return { changed: changed.map((c) => c.id), full };
}

/** True when `tag` cannot be added because the list is at MAX_TAGS (and doesn't already hold it). */
function isTagListFull(current: string[], tag: string): boolean {
  return !current.includes(tag) && current.length >= MAX_TAGS;
}

/** The tags after the change, or null when nothing would change (already there / absent / full). */
function nextTags(current: string[], tag: string, mode: "add" | "remove"): string[] | null {
  if (mode === "remove") return current.includes(tag) ? current.filter((t) => t !== tag) : null;
  if (current.includes(tag) || isTagListFull(current, tag)) return null;
  return [...current, tag];
}

/** Add one tag to many jobs; returns the ids it was newly added to and the ids skipped because their tag list is full. */
export const addTagNative = mutation({
  args: tagBatchArgs,
  returns: v.object({ changed: v.array(v.string()), full: v.array(v.string()) }),
  handler: async (ctx, a) => applyTagBatch(ctx, a, "add"),
});

/** Remove one tag from many jobs (Undo of addTagNative, over exactly the ids it changed). */
export const removeTagNative = mutation({
  args: tagBatchArgs,
  returns: v.object({ changed: v.array(v.string()), full: v.array(v.string()) }),
  handler: async (ctx, a) => applyTagBatch(ctx, a, "remove"),
});

// ─── setPackerNative — the floor's `Assign packer…` (Phase 4) ───────────────
// One call sets each listed job's packer (a member of this org, or null for
// "no packer"). Its return is the jobs' PREVIOUS packers in the same shape, so
// the floor's Undo replays them through this same mutation: one write, one
// reverse. A floor write, so it needs `warehouse:check_out` (the warehouse role
// assigns packers without `project:update`). Bounded by assertBulkSizeOk; one
// activity row per changed job.
const packerAssignment = v.object({ id: v.string(), packerUserId: v.union(v.string(), v.null()) });

async function loadProjectsInOrg(ctx: MutationCtx, orgId: string, ids: readonly string[]) {
  const out = [];
  for (const id of new Set(ids)) {
    const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!p || p.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (p.isTemplate) throw new ConvexError("Templates have no packer.");
    out.push(p);
  }
  return out;
}

export const setPackerNative = mutation({
  args: { orgId: v.string(), assignments: v.array(packerAssignment), actor: actorValidator, auditId: v.string(), now: v.number() },
  returns: v.object({ previous: v.array(packerAssignment) }),
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await assertBulkSizeOk(ctx, a.assignments.length);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_out");
    const actor = await resolveActor(ctx, a.actor);

    const target = new Map(a.assignments.map((x) => [x.id, x.packerUserId]));
    for (const userId of new Set([...target.values()].filter((u): u is string => !!u))) {
      await assertMemberInOrg(ctx, a.orgId, userId);
    }
    const projects = await loadProjectsInOrg(ctx, a.orgId, [...target.keys()]);
    const previous: Array<{ id: string; packerUserId: string | null }> = [];
    for (const [i, p] of projects.entries()) {
      const next = target.get(p.id) ?? null;
      const was = p.packerUserId ?? null;
      previous.push({ id: p.id, packerUserId: was });
      if (was === next) continue;
      await ctx.db.patch(p._id, { packerUserId: next ?? undefined, updatedAt: a.now });
      await writeActivityLog(ctx, {
        id: `${a.auditId}:${i}`, organizationId: a.orgId, action: "UPDATE", entityType: "project",
        entityId: p.id, entityName: p.name, userId: actor.userId, userName: actor.userName,
        summary: next ? "Assigned a packer" : "Cleared the packer", projectId: p.id, createdAt: a.now,
      });
    }
    return { previous };
  },
});

/**
 * createNative — insert a project with the unique-project-number check + CREATE
 * audit, atomic. RBAC(project, create).
 *
 * Two number paths (mutually exclusive per call):
 *  - MANUAL/TEMPLATE: caller passes `projectNumber` — mirrors createWithUniqueNumber,
 *    returns {created:false} without inserting/auditing when the number clashes
 *    (the caller surfaces DUPLICATE_PROJECT_CODE), {created:true} + audit on success.
 *  - AUTO: caller omits `projectNumber` and passes `autoNumber` config — the number
 *    is allocated IN-mutation (fold of the former server generateProjectNumber loop):
 *    scopeKey → reserveProjectNumberCounter → renderProjectNumber → the org-scoped
 *    clash-guard; on a rendered-code clash the counter advances and we retry
 *    (bounded), so a lagging counter skips past manually-entered codes. Atomic — the
 *    sequence bump and the create commit (or roll back) together.
 *
 * Handler complexity 15 (R-3.6 ceiling) — the field-bound-check gauntlet
 * (money/dates/strings/clientId/clientContactId/locationId) plus the two
 * mutually-exclusive number paths account for the branch count; each guard is
 * already its own named assertion function, so further splitting would only
 * relocate the branches, not reduce them.
 */
export const createNative = mutation({
  returns: v.object({ created: v.boolean(), id: v.string() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectNumber: v.optional(v.string()),
    autoNumber: v.optional(autoNumberValidator),
    name: v.string(),
    ...projectWriteFields,
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor: suppliedActor, auditId, autoNumber, projectNumber: suppliedNumber, ...fields } = args;
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, fields.organizationId, "project", "create");
    const actor = await resolveActor(ctx, suppliedActor);

    // Bound-check the recalc-INPUT money fields — same rationale as updateNative:
    // projectWriteFields only declares `v.number()` (no range/finiteness), and a
    // browser-direct caller bypasses the client Zod schema.
    assertProjectMoneyFields({
      taxRate: fields.taxRate, discountPercent: fields.discountPercent,
      billingWeeksOverride: fields.billingWeeksOverride,
      billingDaysOverride: fields.billingDaysOverride,
    });

    // See updateNative's comment — NaN here defeats the double-booking overlap check.
    assertFinite(fields.rentalStartDate, "rentalStartDate");
    assertFinite(fields.rentalEndDate, "rentalEndDate");
    // projectStartDate/projectEndDate (WS2 #941) feed getProjectWindow, which now
    // backs the SAME overlap checks rentalStartDate/rentalEndDate do — same NaN
    // hazard, same guard.
    assertFinite(fields.projectStartDate, "projectStartDate");
    assertFinite(fields.projectEndDate, "projectEndDate");

    // Bound-check the string fields projectSchema constrains — same rationale as
    // updateNative's assertProjectFields call.
    assertProjectFields({
      name: fields.name,
      projectNumber: suppliedNumber,
      description: fields.description,
      siteContactName: fields.siteContactName,
      siteContactPhone: fields.siteContactPhone,
      siteContactEmail: fields.siteContactEmail,
      accessNote: fields.accessNote,
      crewNotes: fields.crewNotes,
      internalNotes: fields.internalNotes,
      clientNotes: fields.clientNotes,
    });

    // Org-validate clientId — see updateNative's comment for the full leak scenario
    // this closes (a global by_cuid client read with no org re-check downstream).
    if (fields.clientId) {
      await assertRefInOrg(ctx, "clients", fields.clientId, fields.organizationId);
    }
    // clientContactId (WS9 #948) — extracted to a helper (keeps this already-large
    // handler's own complexity from growing further — same rationale as
    // shouldClearStaleClientContactId for updateNative).
    await assertClientContactOnCreate(ctx, fields.organizationId, fields.clientId, fields.clientContactId);
    // locationId — same cross-tenant leak class as clientId (see updateNative's comment).
    if (fields.locationId) {
      await assertRefInOrg(ctx, "locations", fields.locationId, fields.organizationId);
    }
    // The type must be one in the org's job type list now (Settings → Job types), not a removed one.
    await assertJobTypeAssignable(ctx, fields.organizationId, fields.type);

    // Discount cascade (#953 / QW-4): when the caller doesn't pass an explicit
    // discountPercent, snapshot the client's `defaultDiscount` onto the project
    // AT CREATE TIME (server-authoritative, R-9.3 — never trust a client-computed
    // discount). `== null` (not falsy) is deliberate: an explicit 0% discount is a
    // real caller choice and must win over the client default, never be silently
    // overwritten by it (the lineItemWrites.ts `unitPrice == null` lesson — see the
    // auto-pricing comment there for the truthiness bug this avoids). This is a
    // ONE-TIME snapshot: reassigning the project's client later does NOT
    // retroactively recompute discountPercent — updateNative has no equivalent
    // cascade, by design.
    let discountPercent = fields.discountPercent;
    if (discountPercent == null && fields.clientId) {
      const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", fields.clientId!)).first();
      if (client && client.organizationId === fields.organizationId && client.defaultDiscount != null) {
        discountPercent = client.defaultDiscount;
      }
    }

    // Dup-guard the client-minted cuid first (applies to both number paths). The
    // projectNumber clash-guard below is org-scoped and doesn't catch a cross-org
    // cuid collision. THROW (not the `{created:false}` number-clash signal, which
    // manual callers retry with a NEW number): a cuid collision is a hard error,
    // else another org's by_cuid reads get muddied.
    const dupId = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", fields.id)).first();
    if (dupId) {
      // A retry of THIS create (a lost response) returns the row it already made:
      // same id, same org, and the create's own audit row, written by this caller.
      if (await isReplayOfCreate(ctx, dupId, fields.organizationId, auditId, actor.userId)) {
        return { created: true as const, id: dupId.id };
      }
      throw new ConvexError("Project already exists");
    }

    // The counter row's updatedAt / render `now` — the server used one `now` for
    // both the create timestamps and the counter (byte-identical here).
    const now = typeof fields.createdAt === "number" ? fields.createdAt : Date.now();

    let projectNumber: string;
    if (suppliedNumber != null) {
      // Manual / template code — single org-scoped clash check; retry is the caller's.
      const clash = await ctx.db
        .query("projects")
        .withIndex("by_organizationId_projectNumber", (q) =>
          q.eq("organizationId", fields.organizationId).eq("projectNumber", suppliedNumber),
        )
        .unique();
      if (clash) return { created: false as const, id: clash.id };
      projectNumber = suppliedNumber;
    } else if (autoNumber) {
      // Auto-number — allocate in-mutation (fold of generateProjectNumber). Reserve a
      // sequence each attempt (matches the server: a rendered-code clash consumes the
      // value and bumps again), render, and re-check the org-scoped clash-guard.
      const scopeKey = scopeKeyFor(autoNumber.reset, autoNumber.parts);
      let resolved: string | null = null;
      for (let attempt = 0; attempt < 50; attempt++) {
        const sequence = await reserveProjectNumberCounter(ctx, fields.organizationId, scopeKey, createId(), now);
        if (!Number.isFinite(sequence)) throw new ConvexError("Invalid project-number sequence");
        const candidate = renderProjectNumber(autoNumber.format, {
          parts: autoNumber.parts,
          sequence,
          padding: autoNumber.padding,
        });
        const clash = await ctx.db
          .query("projects")
          .withIndex("by_organizationId_projectNumber", (q) =>
            q.eq("organizationId", fields.organizationId).eq("projectNumber", candidate),
          )
          .unique();
        if (!clash) {
          resolved = candidate;
          break;
        }
      }
      if (resolved == null) throw new ConvexError("Could not generate a unique project number");
      projectNumber = resolved;
    } else {
      throw new ConvexError("createNative requires either projectNumber or autoNumber config");
    }

    // Strip the recalc-owned money totals: a new project starts with none, and
    // recalcProjectTotals is the only writer. A browser-direct caller could otherwise
    // mint a project with forged financials (projectWriteFields exposes them as args).
    // Non-breaking: createProject never sends these. (bumpProjectCounters keys off
    // status/isTemplate, not money, so it's unaffected by the strip.)
    const insertFields = { ...fields, tags: assertTags(fields.tags), projectNumber, discountPercent };
    for (const k of PROJECT_MONEY_ANCHORS) delete (insertFields as Record<string, unknown>)[k];
    for (const k of PROJECT_SERVER_OWNED) delete (insertFields as Record<string, unknown>)[k];
    // #986 — every real project starts at revision 1 (its first quote is v1).
    // Templates carry no revision at all: they're never quoted, and a duplicate
    // made from one starts its own count at 1 rather than inheriting a number.
    // liveRevision (#1085) starts equal to revision — every new project's first
    // version is, trivially, its live one.
    if (!fields.isTemplate) {
      (insertFields as Record<string, unknown>).revision = 1;
      (insertFields as Record<string, unknown>).liveRevision = 1;
    }

    const newProjectDocId = await ctx.db.insert("projects", insertFields);
    // #1228 — bootstrap version 1 + liveVersionId so this project's plan
    // rows are visible to every by_versionId-family read from the moment it
    // exists (see createLiveVersionForProject's own comment for why this is
    // mandatory, not optional, on every project-creating write path).
    await createLiveVersionForProject(ctx, {
      orgId: fields.organizationId,
      projectId: fields.id,
      projectDocId: newProjectDocId,
      now,
      createdById: actor.userId,
    });
    await bumpProjectCounters(ctx, fields.organizationId, null, insertFields);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: fields.organizationId,
      action: "CREATE",
      entityType: "project",
      entityId: fields.id,
      entityName: projectNumber,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Created ${fields.isTemplate ? "template" : "project"} ${projectNumber} - ${fields.name}`,
      projectId: fields.id,
      createdAt: typeof fields.createdAt === "number" ? fields.createdAt : 0,
    });

    return { created: true as const, id: fields.id };
  },
});

/**
 * deleteNative — the FULL, atomic project-delete cascade + DELETE audit.
 * RBAC(project, delete). Parity with the (former) server `deleteProject`: only a
 * CANCELLED, non-template project may be deleted; every dependent Convex row is
 * purged in ONE transaction (no more N server→Convex round-trips, no orphan window):
 *
 *   1. Free loose checked-out/confirmed assets → setAssetsStatus (dashboard counters!)
 *   2. Free checked-out/confirmed kits inline (kits carry no counter)
 *   3. Free those kits' serialized member assets → setAssetsStatus
 *   4. Cascade every top-level line item (children + units) → removeLineItemCascadeCore
 *   5. Crew assignments (→ shifts + linked time entries) → deleteCrewAssignmentCascadeCore
 *   6. Project managers / tasks / services (inline)
 *   7. Grouping (categories / groups / slots) → deleteAllForProjectCore
 *   8. projectModelRevenues rollup (Convex-only cache — MUST purge or it orphans)
 *   then bumpProjectCounters + delete the project row + DELETE audit.
 *
 * `freedAssets`/`freedKits` are computed IN-mutation (never trusted from the client)
 * and returned + audited. `defaultLocationId` is the org's default location (resolved
 * by the caller, mirrors getDefaultLocation) applied to every freed asset/kit.
 * Convex forbids mutation→mutation, so the cascade reuses extracted `*Core` fns.
 */
/** Free a set of assets to AVAILABLE, but ONLY the ones that belong to `orgId` — a
 *  forged line/kit-member could otherwise point at a foreign asset, and setAssetsStatus
 *  resolves by the GLOBAL by_cuid index. Routes through setAssetsStatus so the sharded
 *  asset counters stay in sync. Returns the count actually freed. */
async function freeOrgAssets(
  ctx: Parameters<typeof setAssetsStatus>[0],
  assetIds: string[],
  orgId: string,
  locationId: string | null,
  now: number,
): Promise<number> {
  const owned: string[] = [];
  for (const aid of [...new Set(assetIds)]) {
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", aid)).first();
    if (asset && asset.organizationId === orgId) owned.push(aid);
  }
  if (owned.length > 0) await setAssetsStatus(ctx, owned, "AVAILABLE", locationId, true, now);
  return owned.length;
}

export const deleteNative = mutation({
  returns: v.object({ id: v.string(), freedAssets: v.number(), freedKits: v.number() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    defaultLocationId: v.union(v.string(), v.null()),
    // Legacy args — retained for wire-compat but IGNORED: the freed counts are now
    // computed in-mutation (a client must not be able to forge the audit detail).
    freedAssets: v.optional(v.number()),
    freedKits: v.optional(v.number()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, defaultLocationId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "delete");
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    if (project.status !== "CANCELLED") {
      throw new ConvexError({ code: "DELETE_GUARD", message: "Only cancelled projects can be deleted." });
    }
    if (project.isTemplate) {
      throw new ConvexError({ code: "DELETE_GUARD", message: "Templates must be deleted via deleteTemplateNative." });
    }

    // Validate the client-supplied default location belongs to this org (by_cuid is global)
    // before it's written onto freed assets/kits — else use null (clear the location).
    let safeLocationId: string | null = null;
    if (defaultLocationId != null) {
      const loc = await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", defaultLocationId)).first();
      if (loc && loc.organizationId === orgId) safeLocationId = defaultLocationId;
    }

    // ── Step 0: scan the project's line items (org-filtered) → collect the assets
    // and kits to free.
    // VERSION-SCOPE: all-versions — deleting the whole project entity must
    // cascade EVERY version's rows, not just the live one (#1228).
    const deleteVersions = await listProjectVersions(ctx, orgId, id);
    const lineItems = (
      await Promise.all(deleteVersions.map((v) => versionRows(ctx, "projectLineItems", v.id)))
    ).flat().filter((li) => li.organizationId === orgId);

    // The new-stock pool is accounted per lineage: every sale line this cascade removes gives its stock back
    // (once per lineage, whichever version holds it), before the rows go.
    await applyVersionDeletePool(ctx, { orgId, projectId: id, rows: lineItems, actor, now });

    const checkedOutAssetIds: string[] = [];
    const checkedOutKitIds: string[] = [];
    for (const li of lineItems) {
      if (li.assetId && (li.status === "CHECKED_OUT" || li.status === "CONFIRMED")) checkedOutAssetIds.push(li.assetId);
      if (li.kitId && (li.status === "CHECKED_OUT" || li.status === "CONFIRMED")) checkedOutKitIds.push(li.kitId);
    }

    // Step 1 — free loose checked-out assets (org-scoped; routes through setAssetsStatus so
    // the sharded dashboard counters stay in sync; clear location when there's no default).
    await freeOrgAssets(ctx, checkedOutAssetIds, orgId, safeLocationId, now);

    // Step 2 — free checked-out kits inline (status AVAILABLE + location; kits have
    // no counter). Leave the kit's location untouched when there's no default.
    for (const kitId of checkedOutKitIds) {
      const kit = await getKitByCuid(ctx, kitId);
      if (!kit || kit.organizationId !== orgId) continue;
      await ctx.db.patch(kit._id, {
        status: "AVAILABLE",
        ...(safeLocationId != null ? { locationId: safeLocationId } : {}),
        updatedAt: now,
      });
      await stampLocationMovement(ctx, orgId, kit.locationId, safeLocationId ?? undefined, now);
    }

    // Step 3 — free those kits' serialized member assets (org-scoped, counter-safe path).
    const kitAssetIds: string[] = [];
    for (const kitId of checkedOutKitIds) {
      const members = await ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)).collect();
      for (const m of members) if (m.organizationId === orgId) kitAssetIds.push(m.assetId);
    }
    await freeOrgAssets(ctx, kitAssetIds, orgId, safeLocationId, now);

    // Step 4 — cascade every top-level line (its children + all units go with it).
    for (const li of lineItems) {
      if (li.parentLineItemId == null) await removeLineItemCascadeCore(ctx, li.id);
    }

    // Step 5 — crew assignments (→ shifts + linked time entries + offer counter).
    const assignments = (
      await ctx.db.query("crewAssignments").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((a) => a.organizationId === orgId);
    for (const a of assignments) await deleteCrewAssignmentCascadeCore(ctx, a);

    // Step 6 — project managers / tasks / services (org-filtered inline deletes).
    // NOT a bulk-cascade helper — that would re-cascade lines/crew we already
    // handled above.
    const pms = (
      await ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of pms) await ctx.db.delete(r._id);
    const tasks = (
      await ctx.db.query("projectTasks").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of tasks) await ctx.db.delete(r._id);
    // VERSION-SCOPE: all-versions — see the line-items note above.
    const services = (
      await Promise.all(deleteVersions.map((v) => versionRows(ctx, "projectServices", v.id)))
    ).flat().filter((r) => r.organizationId === orgId);
    for (const r of services) await ctx.db.delete(r._id);

    // Step 7 — grouping (categories / groups / slots).
    await deleteAllForProjectCore(ctx, id);

    // Step 8 — projectModelRevenues rollup (Convex-only cache; no FK to cascade —
    // the (former) native stub missed this, orphaning one row per model per delete).
    const rollups = (
      await ctx.db.query("projectModelRevenues").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of rollups) await ctx.db.delete(r._id);

    // Step 9 — #792: lifecycle snapshots + entries (no FK to cascade
    // automatically — extend this list, don't forget it, the way
    // projectModelRevenues above was once missed). #1230 deleted the
    // `projectUnlockSessions` table entirely — nothing left to cascade there.
    const snapshots = (
      await ctx.db.query("projectSnapshots").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((s) => s.organizationId === orgId);
    for (const snap of snapshots) {
      const entries = (
        await ctx.db.query("projectSnapshotEntries").withIndex("by_snapshotId", (q) => q.eq("snapshotId", snap.id)).collect()
      ).filter((e) => e.organizationId === orgId);
      for (const e of entries) await ctx.db.delete(e._id);
      await ctx.db.delete(snap._id);
    }

    // Finally — project row + active-project counter + DELETE audit.
    await bumpProjectCounters(ctx, orgId, project, null);
    await ctx.db.delete(project._id);

    const freedAssets = checkedOutAssetIds.length;
    const freedKits = checkedOutKitIds.length;
    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "DELETE",
      entityType: "project",
      entityId: id,
      entityName: project.projectNumber,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Deleted project ${project.projectNumber} - ${project.name}`,
      details: { deleted: { projectNumber: project.projectNumber, name: project.name }, freedAssets, freedKits },
      projectId: id,
      createdAt: now,
    });

    return { id, freedAssets, freedKits };
  },
});

/**
 * deleteTemplateNative — the atomic template-delete cascade. RBAC(project, delete).
 * Parity with the (former) server `deleteTemplate`: a template has NO CANCELLED
 * precondition, frees NO assets/kits (a template holds none checked out), has NO
 * crew cascade and writes NO audit. Cascade: PM/tasks/services → grouping → line
 * items → projectModelRevenues → the project row (+ counter).
 */
/**
 * A template is archived first (`projectTemplateWrites.archiveTemplatesNative`, with an exact
 * Undo); only an archived one may be deleted for real, which has no Undo.
 */
function assertArchivedTemplate(project: Doc<"projects">): void {
  if (!project.isTemplate) {
    throw new ConvexError({ code: "NOT_A_TEMPLATE", message: "That ID points at a project, not a template." });
  }
  if (project.status !== "CANCELLED") {
    throw new ConvexError({ code: "DELETE_GUARD", message: "Archive the template first; only an archived template can be deleted." });
  }
}

export const deleteTemplateNative = mutation({
  returns: v.object({ success: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, now }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "delete");
    await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Template not found." });
    if (project.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    assertArchivedTemplate(project);

    // Project managers / tasks (org-filtered inline deletes).
    const pms = (
      await ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of pms) await ctx.db.delete(r._id);
    const tasks = (
      await ctx.db.query("projectTasks").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of tasks) await ctx.db.delete(r._id);
    // VERSION-SCOPE: all-versions — deleting the whole template entity must
    // cascade EVERY version's rows, not just the live one (#1228).
    const templateDeleteVersions = await listProjectVersions(ctx, orgId, id);
    const services = (
      await Promise.all(templateDeleteVersions.map((v) => versionRows(ctx, "projectServices", v.id)))
    ).flat().filter((r) => r.organizationId === orgId);
    for (const r of services) await ctx.db.delete(r._id);

    // Grouping (categories / groups / slots).
    await deleteAllForProjectCore(ctx, id);

    // Template line items (top-level cascade → children + units). VERSION-SCOPE: all-versions.
    const lineItems = (
      await Promise.all(templateDeleteVersions.map((v) => versionRows(ctx, "projectLineItems", v.id)))
    ).flat().filter((li) => li.organizationId === orgId);
    for (const li of lineItems) {
      if (li.parentLineItemId == null) await removeLineItemCascadeCore(ctx, li.id);
    }

    // projectModelRevenues rollup (Convex-only cache).
    const rollups = (
      await ctx.db.query("projectModelRevenues").withIndex("by_projectId", (q) => q.eq("projectId", id)).collect()
    ).filter((r) => r.organizationId === orgId);
    for (const r of rollups) await ctx.db.delete(r._id);

    // Delete the template row (+ active-project counter — templates never count as
    // active, so the delta is 0, but keep the call uniform with deleteNative).
    await bumpProjectCounters(ctx, orgId, project, null);
    await ctx.db.delete(project._id);

    return { success: true };
  },
});

/** Sanitize a numeric that will feed recalc — a non-finite client value falls
 *  back to null (the org-default path). */
const finiteOrNull = (n: number | null): number | null => (n != null && Number.isFinite(n) ? n : null);

const DUPLICATED_TEXT_SCALARS = [
  "type", "clientId", "description", "locationId", "siteContactName", "siteContactPhone", "siteContactEmail",
  "accessNote", "crewNotes", "internalNotes", "clientNotes",
] as const;
const DUPLICATED_NUMBER_SCALARS = ["discountPercent", "taxRate"] as const;

/** Copy the project SCALARS a duplicate carries forward (parity with the server
 *  createWithUniqueNumber call in duplicateProject). Dates / depositPaid /
 *  invoicedTotal / notes-money are deliberately NOT copied. */
function duplicateProjectScalars(source: {
  type?: string; clientId?: string; description?: string; locationId?: string;
  siteContactName?: string; siteContactPhone?: string; siteContactEmail?: string; accessNote?: string;
  crewNotes?: string; internalNotes?: string; clientNotes?: string;
  discountPercent?: number;
  taxRate?: number;
  tags?: string[];
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DUPLICATED_TEXT_SCALARS) if (source[k]) out[k] = source[k];
  for (const k of DUPLICATED_NUMBER_SCALARS) if (source[k] != null) out[k] = source[k];
  return {
    ...out,
    tags: source.tags ?? [],
    // billingWeeksOverride/billingDaysOverride deliberately NOT copied — a
    // duplicated project starts with fresh (unset) dates, so a copied override
    // would silently pin the wrong billing summary until the new dates are set.
    // Matches the pre-existing "dates not copied" behaviour this scalar list
    // already documents just above.
  };
}

type SrcLine = {
  id: string; organizationId: string; type?: string; modelId?: string; bulkAssetId?: string;
  kitId?: string; supplierId?: string; description?: string; quantity?: number; unitPrice?: number;
  pricingType?: string; duration?: number; discount?: number; lineTotal?: number; sortOrder?: number;
  groupName?: string; notes?: string; isOptional?: boolean; showSubhireOnDocs?: boolean;
  pricingMode?: string; childKind?: string; isKitChild?: boolean; parentLineItemId?: string;
  categoryId?: string; groupId?: string;
  /** A SALE line's mode (NEW_STOCK / FROM_RENTAL_STOCK): carried by duplicate so the copy keeps its stock semantics. */
  saleMode?: string;
  /** #1249 — the ROI opt-out, carried through duplicate/save-as-template. */
  excludeFromRoi?: boolean;
  internal?: boolean;
  /** BK-E4 — billed beside its group's bundle, carried through duplicate/save-as-template. */
  chargeAsExtra?: boolean;
};

/**
 * duplicateNative — deep-copy a source project into a fresh project (status
 * ENQUIRY, isTemplate false), atomic. RBAC(project, create). Parity with the
 * (former) server duplicateProject: copies categories → groups (remapped
 * categoryId) → line items parent-then-children (remapped categoryId/groupId,
 * status QUOTED) → project managers, then recalcProjectTotals. Deliberately does
 * NOT copy categorySlots / services / tasks / crew. Secondary-row cuids are minted
 * inline (Convex tolerates createId()); the project's `newId` is client-passed +
 * dup-guarded. A number clash on `newProjectNumber` throws (the caller supplies a
 * user-chosen code, not a retry loop).
 */
/** What `duplicateCore` made, by id, so `applyTemplateNative`'s Undo can remove exactly that. */
export interface CopiedPlan {
  categories: string[];
  groups: string[];
  lines: string[];
  managers: string[];
}

interface DuplicateCoreArgs {
  sourceId: string;
  newId: string;
  newProjectNumber: string;
  newName: string;
  orgId: string;
  now: number;
  actor: { userId: string; userName: string };
  auditId: string;
}

/** Step 1 of a duplicate: the new project row and its live version (#1228). Returns the version id every copied row is stamped with. */
async function insertDuplicateProject(ctx: MutationCtx, a: DuplicateCoreArgs, source: Doc<"projects">): Promise<string> {
  const newProjectDocId = await ctx.db.insert("projects", {
    id: a.newId,
    organizationId: a.orgId,
    projectNumber: a.newProjectNumber,
    name: a.newName,
    status: "ENQUIRY",
    isTemplate: false,
    ...duplicateProjectScalars(source),
    createdAt: a.now,
    updatedAt: a.now,
  });
  // #1228 — bootstrap version 1 + liveVersionId (see createNative's identical
  // note). Every row inserted by the copy is stamped with THIS new version's id
  // and a FRESH lineageId (a duplicate starts its own lineage — it does not
  // inherit the source's).
  return createLiveVersionForProject(ctx, {
    orgId: a.orgId, projectId: a.newId, projectDocId: newProjectDocId, now: a.now, createdById: a.actor.userId,
  });
}

/**
 * The deep copy behind `duplicateNative` AND `applyTemplateNative` (R-3.1: one copy of
 * how a plan is copied). With `into` the target project already exists (a wizard draft):
 * its live version receives the copy and nothing else about the project row, its number
 * or its audit is touched. The caller has checked permission and resolved the actor.
 */
export async function duplicateCore(
  ctx: MutationCtx,
  a: DuplicateCoreArgs,
  into?: { versionId: string },
): Promise<{ id: string; copied: CopiedPlan; source: Doc<"projects"> }> {
  const { sourceId, newId, newProjectNumber, newName, orgId, now, actor, auditId } = a;
  const copied: CopiedPlan = { categories: [], groups: [], lines: [], managers: [] };
  {
    // newProjectNumber/newName are raw client strings — unlike create()/update() in
    // use-native-project-writes.ts, the duplicate() hook never runs them through
    // projectSchema.parse() first, so this is the ONLY bound check either ever gets
    // (R-8.6.2).
    if (!into) assertProjectFields({ name: newName, projectNumber: newProjectNumber });

    // Source project — org-checked (by_cuid is global).
    const source = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", sourceId)).first();
    if (!source || source.organizationId !== orgId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    }

    if (!into) {
      // Dup-guard the client-minted project cuid (COLLECT all — a foreign-org
      // collision must throw, not silently reuse another org's row).
      const cuidMatches = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", newId)).collect();
      if (cuidMatches.length > 0) throw new ConvexError("Project already exists");

      // Number clash (org-scoped @@unique guard) — a user-chosen code, so a hard error.
      const clash = await ctx.db
        .query("projects")
        .withIndex("by_organizationId_projectNumber", (q) => q.eq("organizationId", orgId).eq("projectNumber", newProjectNumber))
        .unique();
      if (clash) throw new ConvexError({ code: "DUPLICATE_PROJECT_CODE", message: `A project with code "${newProjectNumber}" already exists.` });
    }

    // 1. New project row + live version (children below reference them), or the draft's own version.
    const newVersionId = into ? into.versionId : await insertDuplicateProject(ctx, a, source);

    // 2. Categories (sorted) → catIdMap. LIVE-ONLY read of the source (#1228).
    const sourceCategories = (await liveRows(ctx, source, "projectCategories"))
      .filter((c) => c.organizationId === orgId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const catIdMap = new Map<string, string>();
    for (const cat of sourceCategories) {
      const nid = createId();
      catIdMap.set(cat.id, nid);
      copied.categories.push(nid);
      await ctx.db.insert("projectCategories", {
        id: nid,
        organizationId: orgId,
        projectId: newId,
        versionId: newVersionId,
        lineageId: nid,
        name: cat.name,
        ...(cat.internal === true ? { internal: true } : {}),
        sortOrder: cat.sortOrder ?? 0,
        createdAt: now,
        updatedAt: now,
      });
    }

    // 3. Groups → groupIdMap (categoryId remapped). LIVE-ONLY read (#1228).
    const sourceGroups = (await liveRows(ctx, source, "projectGroups")).filter((g) => g.organizationId === orgId);
    const groupIdMap = new Map<string, string>();
    const groupById = new Map<string, (typeof sourceGroups)[number]>();
    for (const g of sourceGroups) groupById.set(g.id, g);
    for (const group of sourceGroups) {
      const nid = createId();
      groupIdMap.set(group.id, nid);
      copied.groups.push(nid);
      await ctx.db.insert("projectGroups", {
        id: nid,
        organizationId: orgId,
        projectId: newId,
        versionId: newVersionId,
        lineageId: nid,
        ...(group.categoryId ? { categoryId: catIdMap.get(group.categoryId) } : {}),
        title: group.title,
        ...(group.description != null ? { description: group.description } : {}),
        ...(group.quantity != null ? { quantity: group.quantity } : {}),
        ...(group.price != null ? { price: group.price } : {}),
        ...(group.internal === true ? { internal: true } : {}),
        ...(group.suggestedPrice != null ? { suggestedPrice: group.suggestedPrice } : {}),
        sortOrder: group.sortOrder ?? 0,
        createdAt: now,
        updatedAt: now,
      });
    }

    // 4. Line items — parents then their children. A parent's remapped
    //    category/group is inherited by its children (parity with the server's
    //    copyLineItem, which passes newCategoryId/newGroupId down to children).
    // LIVE-ONLY read of the source (#1228).
    const allLines = (await liveRows(ctx, source, "projectLineItems")).filter(
      (li) => li.organizationId === orgId,
    ) as unknown as SrcLine[];
    const childrenByParent = new Map<string, SrcLine[]>();
    for (const li of allLines) {
      if (li.isKitChild && li.parentLineItemId) {
        const arr = childrenByParent.get(li.parentLineItemId) ?? [];
        arr.push(li);
        childrenByParent.set(li.parentLineItemId, arr);
      }
    }
    const parents = allLines
      .filter((li) => !li.isKitChild)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    for (const li of parents) {
      // Resolve the new category/group this parent (and its children) land under.
      let newGroupId: string | null = null;
      let newCatId: string | null = null;
      if (li.groupId) {
        newGroupId = groupIdMap.get(li.groupId) ?? null;
        const srcGroup = groupById.get(li.groupId);
        newCatId = srcGroup?.categoryId ? catIdMap.get(srcGroup.categoryId) ?? null : null;
      } else if (li.categoryId) {
        newCatId = catIdMap.get(li.categoryId) ?? null;
      }

      const newParentId = createId();
      copied.lines.push(newParentId);
      await ctx.db.insert("projectLineItems", {
        id: newParentId,
        organizationId: orgId,
        projectId: newId,
        versionId: newVersionId,
        lineageId: newParentId,
        ...(newCatId ? { categoryId: newCatId } : {}),
        ...(newGroupId ? { groupId: newGroupId } : {}),
        ...(li.type ? { type: li.type } : {}),
        // A SALE line keeps its mode: dropping it would turn a NEW_STOCK sale into a mode-less one that takes
        // nothing from the pool (the copy oversells) and a FROM_RENTAL_STOCK one into an undisposed sale.
        ...(li.type === "SALE" && li.saleMode ? { saleMode: li.saleMode } : {}),
        ...(li.modelId ? { modelId: li.modelId } : {}),
        ...(li.bulkAssetId ? { bulkAssetId: li.bulkAssetId } : {}),
        ...(li.kitId ? { kitId: li.kitId } : {}),
        ...(li.supplierId ? { supplierId: li.supplierId } : {}),
        ...(li.description != null ? { description: li.description } : {}),
        ...(li.quantity != null ? { quantity: li.quantity } : {}),
        ...(li.unitPrice != null ? { unitPrice: Number(li.unitPrice) } : {}),
        ...(li.pricingType ? { pricingType: li.pricingType } : {}),
        ...(li.duration != null ? { duration: Number(li.duration) } : {}),
        ...(li.discount != null ? { discount: Number(li.discount) } : {}),
        ...(li.lineTotal != null ? { lineTotal: Number(li.lineTotal) } : {}),
        ...(li.sortOrder != null ? { sortOrder: li.sortOrder } : {}),
        ...(li.groupName != null ? { groupName: li.groupName } : {}),
        ...(li.notes != null ? { notes: li.notes } : {}),
        ...(li.isOptional != null ? { isOptional: li.isOptional } : {}),
        ...(li.showSubhireOnDocs != null ? { showSubhireOnDocs: li.showSubhireOnDocs } : {}),
        ...(li.pricingMode ? { pricingMode: li.pricingMode } : {}),
        // #1249 — carry the ROI opt-out. This copy enumerates fields explicitly
        // (unlike copyPlanGraph, which spreads), so a flag left out here is
        // silently dropped: a duplicated project or a template would quietly
        // start counting gear its source had excluded. Only `true` is copied,
        // matching the absent-means-included representation everywhere else.
        ...(li.excludeFromRoi === true ? { excludeFromRoi: true } : {}),
        // Internal lines (convex/lib/internalLine.ts): the own flag is part of what the line IS, so a copy keeps it.
        ...(li.internal === true ? { internal: true } : {}),
        // BK-E4 — "Charge as extra" (billed beside its group's bundle) is part of what the line IS, so a copy keeps it.
        ...(li.chargeAsExtra === true ? { chargeAsExtra: true } : {}),
        // A text line is words and a place, nothing else: no child flag, no status (convex/lib/textLine.ts).
        ...(isTextLine(li) ? {} : { isKitChild: false, status: "QUOTED" }),
        createdAt: now,
        updatedAt: now,
      } as Record<string, unknown> as never);
      // A duplicated NEW_STOCK sale is a NEW lineage: it takes its quantity from the pool, exactly as `addNative` does.
      if (li.type === "SALE" && li.saleMode === "NEW_STOCK") {
        const copy = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", newParentId)).first();
        if (copy) await applyLineageAdd(ctx, { orgId, line: copy, actor, now });
      }

      for (const child of childrenByParent.get(li.id) ?? []) {
        const newChildId = createId();
        copied.lines.push(newChildId);
        await ctx.db.insert("projectLineItems", {
          id: newChildId,
          organizationId: orgId,
          projectId: newId,
          versionId: newVersionId,
          lineageId: newChildId,
          ...(newCatId ? { categoryId: newCatId } : {}),
          ...(newGroupId ? { groupId: newGroupId } : {}),
          ...(child.type ? { type: child.type } : {}),
          ...(child.modelId ? { modelId: child.modelId } : {}),
          ...(child.bulkAssetId ? { bulkAssetId: child.bulkAssetId } : {}),
          ...(child.description != null ? { description: child.description } : {}),
          ...(child.quantity != null ? { quantity: child.quantity } : {}),
          ...(child.unitPrice != null ? { unitPrice: Number(child.unitPrice) } : {}),
          ...(child.pricingType ? { pricingType: child.pricingType } : {}),
          ...(child.duration != null ? { duration: Number(child.duration) } : {}),
          ...(child.discount != null ? { discount: Number(child.discount) } : {}),
          ...(child.lineTotal != null ? { lineTotal: Number(child.lineTotal) } : {}),
          ...(child.excludeFromRoi === true ? { excludeFromRoi: true } : {}),
          ...(child.internal === true ? { internal: true } : {}),
          ...(child.sortOrder != null ? { sortOrder: child.sortOrder } : {}),
          ...(child.groupName != null ? { groupName: child.groupName } : {}),
          ...(child.notes != null ? { notes: child.notes } : {}),
          ...(child.childKind ? { childKind: child.childKind } : {}),
          isKitChild: true,
          parentLineItemId: newParentId,
          status: "QUOTED",
          createdAt: now,
          updatedAt: now,
        } as Record<string, unknown> as never);
      }
    }

    // 5. Project managers.
    const sourcePMs = (
      await ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", sourceId)).collect()
    ).filter((r) => r.organizationId === orgId);
    // A draft may already have the managers its author picked: never add the same person twice.
    const alreadyManaging = new Set(
      into ? (await ctx.db.query("projectManagers").withIndex("by_projectId", (q) => q.eq("projectId", newId)).take(200)).map((r) => r.userId) : [],
    );
    for (const pm of sourcePMs) {
      if (alreadyManaging.has(pm.userId)) continue;
      const pmId = createId();
      copied.managers.push(pmId);
      await ctx.db.insert("projectManagers", {
        id: pmId,
        organizationId: orgId,
        projectId: newId,
        userId: pm.userId,
        addedAt: now,
      });
    }

    // 6. Recalc totals from the copied lines (never trust client money — org default
    // tax rate resolved in-mutation from orgSettings, not the client arg above).
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);
    await recalcProjectTotals(ctx, newId, orgId, orgDefaultTaxRate, now);

    // CREATE audit for the new project (native path logs it atomically). An apply onto a draft writes its own.
    if (!into) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId: orgId,
        action: "CREATE",
        entityType: "project",
        entityId: newId,
        entityName: newProjectNumber,
        userId: actor.userId,
        userName: actor.userName,
        summary: `Duplicated project ${source.projectNumber} to ${newProjectNumber} - ${newName}`,
        projectId: newId,
        createdAt: now,
      });
    }

    return { id: newId, copied, source };
  }
}

export const duplicateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    sourceId: v.string(),
    newId: v.string(),
    newProjectNumber: v.string(),
    newName: v.string(),
    orgId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image.
    // The rate is ALWAYS resolved in-mutation from orgSettings — a client value is
    // never trusted (a browser caller could otherwise spoof a money-affecting tax
    // rate on the duplicated project's recalculated totals).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { sourceId, newId, newProjectNumber, newName, orgId, now, actor: suppliedActor, auditId }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "create");
    const actor = await resolveActor(ctx, suppliedActor);
    const { id } = await duplicateCore(ctx, { sourceId, newId, newProjectNumber, newName, orgId, now, actor, auditId });
    return { id };
  },
});

/**
 * saveAsTemplateNative — snapshot a source project as a TEMPLATE (isTemplate true,
 * status ENQUIRY), atomic. RBAC(project, create). Parity with the (former) server
 * saveAsTemplate: copies ONLY the line items (parents + children, status QUOTED)
 * and — critically — OMITS categoryId/groupId on every copied line (a template
 * carries no grouping structure). Copies NO categories / groups / project managers,
 * writes NO audit. `templateNumber` is resolved by the caller (generateTemplateCode,
 * a Convex-mirror template count). recalcProjectTotals recomputes totals.
 */
export const saveAsTemplateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    sourceId: v.string(),
    newId: v.string(),
    templateNumber: v.string(),
    templateName: v.string(),
    orgId: v.string(),
    // Accepted-but-IGNORED for backward-compat — see duplicateNative's comment.
    // Always resolved in-mutation from orgSettings, never trusted from the client.
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, { sourceId, newId, templateNumber, templateName, orgId, now, actor: suppliedActor }) => {
    await assertWritesEnabled(ctx, "project");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "create");
    const templateActor = await resolveActor(ctx, suppliedActor);

    // templateNumber/templateName — same "never Zod-parsed client-side" gap as
    // duplicateNative (see its comment); the ONLY bound check either ever gets (R-8.6.2).
    assertProjectFields({ name: templateName, projectNumber: templateNumber });

    const source = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", sourceId)).first();
    if (!source || source.organizationId !== orgId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    }

    // Dup-guard the client-minted template cuid (COLLECT all).
    const cuidMatches = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", newId)).collect();
    if (cuidMatches.length > 0) throw new ConvexError("Template already exists");

    // Number clash (org-scoped @@unique guard).
    const clash = await ctx.db
      .query("projects")
      .withIndex("by_organizationId_projectNumber", (q) => q.eq("organizationId", orgId).eq("projectNumber", templateNumber))
      .unique();
    if (clash) throw new ConvexError({ code: "DUPLICATE_PROJECT_CODE", message: `A template with code "${templateNumber}" already exists.` });

    // 1. Template project row. Parity: saveAsTemplate copies FEWER scalars than
    //    duplicate — no taxRate, no billingWeeksOverride/DaysOverride.
    const newTemplateDocId = await ctx.db.insert("projects", {
      id: newId,
      organizationId: orgId,
      projectNumber: templateNumber,
      name: templateName,
      status: "ENQUIRY",
      isTemplate: true,
      ...(source.type ? { type: source.type } : {}),
      ...(source.clientId ? { clientId: source.clientId } : {}),
      ...(source.description ? { description: source.description } : {}),
      ...(source.locationId ? { locationId: source.locationId } : {}),
      ...(source.siteContactName ? { siteContactName: source.siteContactName } : {}),
      ...(source.siteContactPhone ? { siteContactPhone: source.siteContactPhone } : {}),
      ...(source.siteContactEmail ? { siteContactEmail: source.siteContactEmail } : {}),
      ...(source.accessNote ? { accessNote: source.accessNote } : {}),
      ...(source.crewNotes ? { crewNotes: source.crewNotes } : {}),
      ...(source.internalNotes ? { internalNotes: source.internalNotes } : {}),
      ...(source.clientNotes ? { clientNotes: source.clientNotes } : {}),
      ...(source.discountPercent != null ? { discountPercent: source.discountPercent } : {}),
      tags: source.tags ?? [],
      createdAt: now,
      updatedAt: now,
    });
    // #1228 — bootstrap version 1 + liveVersionId (see createNative's note);
    // every copied line below carries this new version's id + a fresh lineageId.
    const newTemplateVersionId = await createLiveVersionForProject(ctx, {
      orgId, projectId: newId, projectDocId: newTemplateDocId, now, createdById: templateActor.userId,
    });

    // 2. Line items — parents then children. ★ categoryId/groupId OMITTED (parity).
    // LIVE-ONLY read of the source (#1228).
    const allLines = (await liveRows(ctx, source, "projectLineItems")).filter(
      (li) => li.organizationId === orgId,
    ) as unknown as SrcLine[];
    const childrenByParent = new Map<string, SrcLine[]>();
    for (const li of allLines) {
      if (li.isKitChild && li.parentLineItemId) {
        const arr = childrenByParent.get(li.parentLineItemId) ?? [];
        arr.push(li);
        childrenByParent.set(li.parentLineItemId, arr);
      }
    }
    const parents = allLines
      .filter((li) => !li.isKitChild)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    for (const li of parents) {
      const newParentId = createId();
      await ctx.db.insert("projectLineItems", {
        id: newParentId,
        organizationId: orgId,
        projectId: newId,
        versionId: newTemplateVersionId,
        lineageId: newParentId,
        ...(li.type ? { type: li.type } : {}),
        ...(li.modelId ? { modelId: li.modelId } : {}),
        ...(li.bulkAssetId ? { bulkAssetId: li.bulkAssetId } : {}),
        ...(li.kitId ? { kitId: li.kitId } : {}),
        ...(li.supplierId ? { supplierId: li.supplierId } : {}),
        ...(li.description != null ? { description: li.description } : {}),
        ...(li.quantity != null ? { quantity: li.quantity } : {}),
        ...(li.unitPrice != null ? { unitPrice: Number(li.unitPrice) } : {}),
        ...(li.pricingType ? { pricingType: li.pricingType } : {}),
        ...(li.duration != null ? { duration: Number(li.duration) } : {}),
        ...(li.discount != null ? { discount: Number(li.discount) } : {}),
        ...(li.lineTotal != null ? { lineTotal: Number(li.lineTotal) } : {}),
        ...(li.sortOrder != null ? { sortOrder: li.sortOrder } : {}),
        ...(li.groupName != null ? { groupName: li.groupName } : {}),
        ...(li.notes != null ? { notes: li.notes } : {}),
        ...(li.isOptional != null ? { isOptional: li.isOptional } : {}),
        ...(li.showSubhireOnDocs != null ? { showSubhireOnDocs: li.showSubhireOnDocs } : {}),
        ...(li.pricingMode ? { pricingMode: li.pricingMode } : {}),
        // #1249 — carry the ROI opt-out. This copy enumerates fields explicitly
        // (unlike copyPlanGraph, which spreads), so a flag left out here is
        // silently dropped: a duplicated project or a template would quietly
        // start counting gear its source had excluded. Only `true` is copied,
        // matching the absent-means-included representation everywhere else.
        ...(li.excludeFromRoi === true ? { excludeFromRoi: true } : {}),
        // Internal lines (convex/lib/internalLine.ts): the own flag is part of what the line IS, so a copy keeps it.
        ...(li.internal === true ? { internal: true } : {}),
        // BK-E4 — "Charge as extra" (billed beside its group's bundle) is part of what the line IS, so a copy keeps it.
        ...(li.chargeAsExtra === true ? { chargeAsExtra: true } : {}),
        // A text line is words and a place, nothing else: no child flag, no status (convex/lib/textLine.ts).
        ...(isTextLine(li) ? {} : { isKitChild: false, status: "QUOTED" }),
        createdAt: now,
        updatedAt: now,
      } as Record<string, unknown> as never);

      for (const child of childrenByParent.get(li.id) ?? []) {
        const newChildId = createId();
        await ctx.db.insert("projectLineItems", {
          id: newChildId,
          organizationId: orgId,
          projectId: newId,
          versionId: newTemplateVersionId,
          lineageId: newChildId,
          ...(child.type ? { type: child.type } : {}),
          ...(child.modelId ? { modelId: child.modelId } : {}),
          ...(child.bulkAssetId ? { bulkAssetId: child.bulkAssetId } : {}),
          ...(child.description != null ? { description: child.description } : {}),
          ...(child.quantity != null ? { quantity: child.quantity } : {}),
          ...(child.unitPrice != null ? { unitPrice: Number(child.unitPrice) } : {}),
          ...(child.pricingType ? { pricingType: child.pricingType } : {}),
          ...(child.duration != null ? { duration: Number(child.duration) } : {}),
          ...(child.discount != null ? { discount: Number(child.discount) } : {}),
          ...(child.lineTotal != null ? { lineTotal: Number(child.lineTotal) } : {}),
          ...(child.excludeFromRoi === true ? { excludeFromRoi: true } : {}),
          ...(child.internal === true ? { internal: true } : {}),
          ...(child.sortOrder != null ? { sortOrder: child.sortOrder } : {}),
          ...(child.groupName != null ? { groupName: child.groupName } : {}),
          ...(child.notes != null ? { notes: child.notes } : {}),
          isKitChild: true,
          parentLineItemId: newParentId,
          status: "QUOTED",
          createdAt: now,
          updatedAt: now,
        } as Record<string, unknown> as never);
      }
    }

    // 3. Recalc totals from the copied lines (org default tax rate resolved
    // in-mutation from orgSettings, never trusted from the client).
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);
    await recalcProjectTotals(ctx, newId, orgId, finiteOrNull(orgDefaultTaxRate), now);

    return { id: newId };
  },
});

/** Phase 4 danger classification (docs/designs/api-mcp-reimplementation.md §9). */
export const agentOps: AgentOpsAnnotations = {
  addTagNative: { summary: "Add one tag to several jobs, keeping each job's other tags; returns the ids it was newly added to (changed) and the ids skipped because their tag list is full (full).", danger: "medium" },
  removeTagNative: { summary: "Remove one tag from several jobs; returns the ids it was removed from.", danger: "medium" },
  archiveNative: { danger: "high" },
  createNative: { danger: "medium" },
  deleteNative: { danger: "high" },
  deleteTemplateNative: { danger: "high" },
  duplicateNative: { danger: "medium" },
  saveAsTemplateNative: { danger: "medium" },
  updateNative: { danger: "medium" },
  updateNotesNative: { danger: "low" },
  setPackerNative: { summary: "Set the packer (an org member, or null) on several jobs; returns each job's previous packer in the same shape, for Undo.", danger: "low" },
  // Status transitions gate the project lifecycle tiers (JUSTIFY/FINANCE_LOCKED/
  // HARD_LOCKED) and can revert OUT of HARD_LOCKED via `justification` — the
  // single most lock-sensitive write in this module.
  updateStatusNative: { danger: "high" },
};
