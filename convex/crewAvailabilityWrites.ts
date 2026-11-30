import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { assertStrLen } from "./lib/fieldGuards";
import * as enums from "./lib/validators";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import type { MutationCtx } from "./_generated/server";

/**
 * Native CREW-AVAILABILITY write mutations (Phase 3 browser-direct — replaces
 * addAvailability/removeAvailability in src/server/crew-availability.ts). Gates on
 * crew:update. Availability scopes via the crew member, so both ops verify the member
 * belongs to the caller's org. Dates arrive as epoch-ms from the hook.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/**
 * Mirrors `crewAvailabilitySchema` (src/lib/validations/crew.ts) string-length bounds +
 * its required `crewMemberId` — `v.string()` only enforces type, not these business
 * constraints, so a browser-direct caller bypassing the client Zod parse would
 * otherwise skip them entirely (R-8.6.2).
 */
function assertAvailabilityFields(f: { crewMemberId: string; reason?: string; startTime?: string; endTime?: string }): void {
  assertStrLen(f.crewMemberId, "crewMemberId", { min: 1 });
  assertStrLen(f.reason, "reason", { max: 500 });
  assertStrLen(f.startTime, "startTime", { max: 5 });
  assertStrLen(f.endTime, "endTime", { max: 5 });
}

export const addNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    crewMemberId: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    type: enums.AvailabilityType,
    reason: v.optional(v.string()),
    isAllDay: v.boolean(),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crewAvailability");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);

    // Boundary validation (parity with crewAvailabilitySchema — the mutation is the
    // public boundary; the hook's zod runs client-side only). R-8.6.2.
    assertAvailabilityFields(a);

    const member = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", a.crewMemberId)).first();
    if (!member || member.organizationId !== a.orgId) throw new ConvexError("Crew member not found");

    const dup = await ctx.db.query("crewAvailabilities").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (dup) throw new ConvexError("Availability record already exists");

    await ctx.db.insert("crewAvailabilities", {
      id: a.id, crewMemberId: a.crewMemberId, organizationId: a.orgId,
      startDate: a.startDate, endDate: a.endDate, type: a.type,
      reason: a.reason || undefined, isAllDay: a.isAllDay,
      startTime: a.startTime || undefined, endTime: a.endTime || undefined,
      createdAt: a.now, updatedAt: a.now,
    });

    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "crew_member",
      entityId: a.crewMemberId, entityName: `${member.firstName} ${member.lastName}`,
      userId: actor.userId, userName: actor.userName,
      summary: `Added ${a.type.toLowerCase()} availability for ${member.firstName} ${member.lastName}`, createdAt: a.now,
    });
    return { id: a.id };
  },
});

export const removeNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { id: v.string(), orgId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crewAvailability");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    await resolveActor(ctx, a.actor);

    const record = await ctx.db.query("crewAvailabilities").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (!record) throw new ConvexError("Availability record not found");
    // Availability scopes via its crew member — confirm the member is in this org.
    const member = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", record.crewMemberId)).first();
    if (!member || member.organizationId !== a.orgId) throw new ConvexError("Availability record not found");

    await ctx.db.delete(record._id);
    return { ok: true };
  },
});

// ─── Edit an availability block (BK-P) ─────────────────────────────────────────
//
// `Edit availability block…` on the crew record. A full-form edit (absent reason / times = cleared, as the add form
// treats them) with an EXACT Undo: the forward write records the before/after of only the changed fields in its own
// audit row (`recordFieldEdit`, on the crew member's history) and `undoUpdateNative` takes ids only.

const EDIT_FIELDS = ["startDate", "endDate", "type", "reason", "isAllDay", "startTime", "endTime"] as const;

async function loadBlockInOrg(ctx: MutationCtx, orgId: string, id: string) {
  const record = await ctx.db.query("crewAvailabilities").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!record) throw new ConvexError("Availability record not found");
  const member = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", record.crewMemberId)).first();
  if (!member || member.organizationId !== orgId) throw new ConvexError("Availability record not found");
  return { record, member };
}

export const updateNative = mutation({
  returns: v.object({ id: v.string(), changed: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    startDate: v.number(),
    endDate: v.number(),
    type: enums.AvailabilityType,
    reason: v.optional(v.string()),
    isAllDay: v.boolean(),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crewAvailability");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);
    const { record, member } = await loadBlockInOrg(ctx, a.orgId, a.id);
    assertAvailabilityFields({ crewMemberId: record.crewMemberId, reason: a.reason, startTime: a.startTime, endTime: a.endTime });
    if (a.endDate < a.startDate) throw new ConvexError("The block can't end before it starts.");

    const next = {
      startDate: a.startDate, endDate: a.endDate, type: a.type, reason: a.reason || undefined, isAllDay: a.isAllDay,
      startTime: a.isAllDay ? undefined : a.startTime || undefined, endTime: a.isAllDay ? undefined : a.endTime || undefined,
    };
    const diff = diffFields(record, next, EDIT_FIELDS);
    if (!diff) return { id: a.id, changed: false };
    await ctx.db.patch(record._id, { ...next, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: "crew_member", entityId: record.crewMemberId, entityName: `${member.firstName} ${member.lastName}`,
      auditId: a.auditId, actor, now: a.now, diff, extraDetails: { availabilityId: a.id },
      summary: `Edited ${a.type.toLowerCase()} availability for ${member.firstName} ${member.lastName}`,
    });
    return { id: a.id, changed: true };
  },
});

/** The exact Undo of `updateNative`: ids only (the block + the FORWARD `auditId`). */
export const undoUpdateNative = mutation({
  returns: v.object({ restored: v.array(v.string()) }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crewAvailability");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);
    const { record, member } = await loadBlockInOrg(ctx, a.orgId, a.id);
    const forward = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.forwardAuditId)).first();
    if ((forward?.details as { availabilityId?: string } | undefined)?.availabilityId !== a.id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
    }
    return await undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: "crew_member", entityId: record.crewMemberId, entityName: `${member.firstName} ${member.lastName}`,
      auditId: a.forwardAuditId, actor, now: a.now,
      load: async () => (await loadBlockInOrg(ctx, a.orgId, a.id)).record,
      apply: async (doc, plan) => {
        const patch: Record<string, unknown> = { ...plan.set, updatedAt: a.now };
        for (const f of plan.clear) patch[f] = undefined;
        await ctx.db.patch(doc._id, patch);
      },
    });
  },
});

// See docs/designs/api-mcp-reimplementation.md §9 for the classification rubric.
// A crew member's own availability/time-off block is closer to a personal
// schedule entry than a business record — trivially reversible (add mirrors
// remove) and gates nothing else in the system. `low`.
export const agentOps: AgentOpsAnnotations = {
  addNative: { danger: "low" },
  removeNative: { danger: "low" },
  updateNative: { danger: "low" },
  undoUpdateNative: { danger: "low" },
};
