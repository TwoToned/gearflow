import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { sanitizeClientSet } from "./lib/sanitizeSet";
import { writeActivityLog } from "./lib/audit";
import { diffFields, recordFieldEdit } from "./lib/fieldEditUndo";
import { recordRowOp } from "./lib/rowOpUndo";
import { CLIENT_CLEARABLE_FIELDS } from "./lib/peopleEditFields";
import { assertStrLen, assertNumRange } from "./lib/fieldGuards";
import * as enums from "./lib/validators";

/**
 * Native CLIENT write mutations (Phase 3 browser-direct — replaces the
 * createClient/updateClient/updateClientNotes/archiveClient server actions in
 * src/server/clients.ts). Clients are plain CRUD (no counters/cascades/money), so each
 * mutation is the standard shape: 4 guards (assertWritesEnabled + enforceBrowserWriteLimit
 * + requireOrgPermission + resolveActor) + per-row org re-check + atomic audit.
 *
 * There is no server action in this path — `useNativeClientWrites()`
 * (src/hooks/use-native-client-writes.ts) runs `clientSchema.parse()` client-side
 * before calling these mutations directly; `assertClientFields` re-enforces the same
 * string-length/numeric bounds here so a caller invoking the mutation directly (valid
 * session, bypassing the UI) can't skip them (R-8.6.1/R-8.6.2 — the v.* arg validators
 * only enforce shape, not these bounds).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/**
 * Mirrors `clientSchema` (src/lib/validations/client.ts) string-length/numeric
 * bounds — `v.string()`/`v.number()` only enforce type, not these business
 * constraints, so a browser-direct caller bypassing the client Zod parse would
 * otherwise skip them entirely (R-8.6.2).
 */
function assertClientFields(f: {
  name?: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  billingAddress?: string;
  shippingAddress?: string;
  taxId?: string;
  taxExemptReason?: string;
  paymentTerms?: string;
  defaultDiscount?: number;
  notes?: string;
  profileDepositPercent?: number;
}): void {
  assertStrLen(f.name, "name", { min: 1, max: 200 });
  assertStrLen(f.contactName, "contactName", { max: 200 });
  assertStrLen(f.contactEmail, "contactEmail", { max: 200 });
  assertStrLen(f.contactPhone, "contactPhone", { max: 50 });
  assertStrLen(f.billingAddress, "billingAddress", { max: 500 });
  assertStrLen(f.shippingAddress, "shippingAddress", { max: 500 });
  assertStrLen(f.taxId, "taxId", { max: 50 });
  // T3 (#1091) — same 500-char bound every other free-text client field gets.
  assertStrLen(f.taxExemptReason, "taxExemptReason", { max: 500 });
  assertStrLen(f.paymentTerms, "paymentTerms", { max: 100 });
  assertNumRange(f.defaultDiscount, "defaultDiscount", { min: 0, max: 100 });
  assertStrLen(f.notes, "notes", { max: 2000 });
  // WS1 (#940) — same 0-100 bound as defaultDiscount.
  assertNumRange(f.profileDepositPercent, "profileDepositPercent", { min: 0, max: 100 });
}

export const clientFields = {
  name: v.string(),
  type: v.optional(enums.ClientType),
  contactName: v.optional(v.string()),
  contactEmail: v.optional(v.string()),
  contactPhone: v.optional(v.string()),
  billingAddress: v.optional(v.string()),
  billingLatitude: v.optional(v.number()),
  billingLongitude: v.optional(v.number()),
  shippingAddress: v.optional(v.string()),
  shippingLatitude: v.optional(v.number()),
  shippingLongitude: v.optional(v.number()),
  taxId: v.optional(v.string()),
  // T3 (#1091, docs/designs/tax-model.md §2) — a hard short-circuit read by
  // recalcProjectTotals: an exempt client's projects produce zero tax
  // regardless of any project/line rate.
  taxExempt: v.optional(v.boolean()),
  taxExemptReason: v.optional(v.string()),
  paymentTerms: v.optional(v.string()),
  defaultDiscount: v.optional(v.number()),
  notes: v.optional(v.string()),
  // WS1 (#940) — invoice-generation payment profile (drives the "deposit not
  // yet invoiced" nudge). xeroContactId/xeroContactName are DELIBERATELY not
  // here — they're set only via the dedicated Xero contact-mapping action
  // (src/server/xero.ts linkXeroContact/unlinkXeroContact), never through the
  // general client edit form, so a client-form save can never silently
  // clobber or drop the mapping.
  paymentProfile: v.optional(enums.ClientPaymentProfile),
  profileDepositPercent: v.optional(v.number()),
  tags: v.optional(v.array(v.string())),
  isActive: v.optional(v.boolean()),
};

export const createNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    ...clientFields,
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor: suppliedActor, auditId, ...fields } = args;
    await assertWritesEnabled(ctx, "client");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, fields.organizationId, "client", "create");
    const actor = await resolveActor(ctx, suppliedActor);

    // Dup-guard the client-minted id (by_cuid is global + non-unique) — a reused id
    // makes another org's getById .unique() crash (and makes a retried create non-idempotent).
    const dup = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", fields.id)).first();
    if (dup) throw new ConvexError("Client already exists");
    assertClientFields(fields);
    // A caller that sends no timestamps (the API / MCP path) still gets a real one: the audit row and
    // Recent read this, and `?? 0` printed "1 Jan 1970".
    const stamp = Date.now();
    fields.createdAt ??= fields.updatedAt ?? stamp;
    fields.updatedAt ??= fields.createdAt;

    await ctx.db.insert("clients", fields);

    // The audit row is also what the sheet's create Undo reads (`peopleCreateUndo.undoCreateNative`).
    await recordRowOp(ctx, {
      orgId: fields.organizationId, entityType: "client", entityId: fields.id, entityName: fields.name, auditId, actor, now: fields.createdAt,
      action: "CREATE", summary: `Created client ${fields.name}`, op: { op: "add", table: "clients", rowId: fields.id, snapshot: null },
    });

    return { id: fields.id };
  },
});

const clientPatch = v.object({ ...clientFields, name: v.optional(v.string()), updatedAt: v.optional(v.number()) });

export const updateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    patch: clientPatch,
    /** Optional fields to EMPTY (a blank form field): an absent patch key keeps the stored value, so clearing is its own list. */
    clear: v.optional(v.array(v.string())),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, patch, clear: clearIn, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "client");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "client", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const doc = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc) throw new ConvexError("Client not found: " + id);
    if (doc.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    assertClientFields(patch);

    const set = sanitizeClientSet(patch);
    const clear = [...new Set(clearIn ?? [])];
    const refused = clear.filter((k) => !CLIENT_CLEARABLE_FIELDS.includes(k) || k in set);
    if (refused.length > 0) throw new ConvexError({ code: "INVALID_FIELD", message: `These fields can't be cleared here: ${refused.join(", ")}.` });
    const cleared = Object.fromEntries(clear.map((k) => [k, undefined]));
    await ctx.db.patch(doc._id, { ...set, ...cleared, updatedAt: now });

    // ONE audit row holding the before/after of ONLY the fields that changed: the sheet's Undo
    // (`peopleBulkWrites.undoManyNative`) reads it back and restores exactly those fields.
    const diff = diffFields(doc, { ...doc, ...set, ...cleared }, [...Object.keys(set), ...clear]);
    const entityName = patch.name ?? doc.name;
    if (diff) {
      await recordFieldEdit(ctx, { orgId, entityType: "client", entityId: id, entityName, auditId, actor, now, diff, summary: `Updated client ${entityName}` });
    } else {
      await writeActivityLog(ctx, { id: auditId, organizationId: orgId, action: "UPDATE", entityType: "client", entityId: id, entityName, userId: actor.userId, userName: actor.userName, summary: `Updated client ${entityName}`, createdAt: now });
    }

    return { id };
  },
});

export const updateNotesNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    notes: v.union(v.string(), v.null()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, notes, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "client");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "client", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const doc = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc) throw new ConvexError("Client not found: " + id);
    if (doc.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    await ctx.db.patch(doc._id, { notes: notes ?? undefined, updatedAt: now });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "client",
      entityId: id,
      entityName: doc.name,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Updated notes on client ${doc.name}`,
      createdAt: now,
    });

    return { ok: true as const };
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
    await assertWritesEnabled(ctx, "client");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "client", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const doc = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc) throw new ConvexError("Client not found: " + id);
    if (doc.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    await ctx.db.patch(doc._id, { isActive: false, updatedAt: now });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "DELETE",
      entityType: "client",
      entityId: id,
      entityName: doc.name,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Archived client ${doc.name}`,
      createdAt: now,
    });

    return { id };
  },
});

/**
 * Bulk-archive N clients in a SINGLE call (Appendix A invariant — powers the
 * clients table bulk-bar "Archive"). Same 4 guards as archiveNative, a per-row
 * org re-check (by_cuid is GLOBAL — foreign/missing ids are skipped, not thrown),
 * and one atomic audit row per newly-archived client (caller mints an auditId per
 * id). Idempotent: an already-archived client is counted but not re-audited.
 * Returns the count of org-matched clients now archived.
 */
export const archiveManyNative = mutation({
  returns: v.object({ archived: v.number() }),
  args: {
    orgId: v.string(),
    items: v.array(v.object({ id: v.string(), auditId: v.string() })),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, { orgId, items, actor: suppliedActor, now }) => {
    await assertWritesEnabled(ctx, "client");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "client", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    let archived = 0;
    const seen = new Set<string>();
    for (const { id, auditId } of items) {
      if (seen.has(id)) continue; // dedup — a repeated id must not double-count
      seen.add(id);
      const doc = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (!doc || doc.organizationId !== orgId) continue; // per-row org re-check
      archived++;
      if (doc.isActive === false) continue; // already archived — idempotent, no re-audit
      await ctx.db.patch(doc._id, { isActive: false, updatedAt: now });
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId: orgId,
        action: "DELETE",
        entityType: "client",
        entityId: id,
        entityName: doc.name,
        userId: actor.userId,
        userName: actor.userName,
        summary: `Archived client ${doc.name}`,
        createdAt: now,
      });
    }
    return { archived };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Bulk archive — archive category + bulk-destructive.
  archiveManyNative: { danger: "high" },
  archiveNative: { danger: "high" },
  createNative: { danger: "medium" },
  updateNative: { danger: "medium" },
  updateNotesNative: { danger: "low" },
};
