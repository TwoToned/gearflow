import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { writeActivityLog } from "./lib/audit";
import { assertStrLen } from "./lib/fieldGuards";

/**
 * Native CLIENT-CONTACT write mutations (WS9 #948 — multiple contacts per client,
 * expand phase). Gates on `client:update` (no new RBAC resource — contacts are a
 * sub-resource of the client they belong to) and folds every audit row under
 * `entityType: "client"` / `entityId: <clientId>` so it appears in the existing
 * client `ActivityTimeline` unchanged (spec decision).
 *
 * Standard shape: 4 guards (assertWritesEnabled + enforceBrowserWriteLimit +
 * requireOrgPermission + resolveActor) + per-row org re-check (client AND contact
 * rows are fetched by the GLOBAL by_cuid index) + atomic audit — mirrors
 * modelBulkAccessoriesWrites.ts. `isPrimary` semantics mirror mediaWrites.ts's
 * setPrimaryNative: exclusive-per-client, "absent = false", and removing the
 * primary promotes the next-lowest `sortOrder` contact (never leaves a client with
 * contacts but no primary).
 *
 * Usefulness floor (spec decision): at least one of {name, email, phone} —
 * `assertClientContactFields` re-enforces the same bound as `clientContactSchema`
 * (src/lib/validations/client-contact.ts) since a browser-direct caller bypassing
 * the client Zod `.parse()` would otherwise skip it (R-8.6.2). Duplicate email on
 * one client is ALLOWED (spec decision — UI warns, no hard uniqueness). Cap 50
 * contacts/client (bounds the child-list collect on `detail`).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const MAX_CONTACTS_PER_CLIENT = 50;

/** Mirrors clientContactSchema (src/lib/validations/client-contact.ts). */
function assertClientContactFields(f: { name?: string; role?: string; email?: string; phone?: string; notes?: string }): void {
  assertStrLen(f.name, "name", { max: 200 });
  assertStrLen(f.role, "role", { max: 100 });
  assertStrLen(f.email, "email", { max: 200 });
  assertStrLen(f.phone, "phone", { max: 50 });
  assertStrLen(f.notes, "notes", { max: 500 });
}

/** Usefulness floor: a contact must carry at least a name, email, or phone. */
function assertContactHasSubstance(f: { name?: string; email?: string; phone?: string }): void {
  if (!f.name && !f.email && !f.phone) {
    throw new ConvexError({ code: "INVALID_FIELD", message: "Provide at least a name, email, or phone number." });
  }
}

export const clientContactFields = {
  name: v.optional(v.string()),
  role: v.optional(v.string()),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  notes: v.optional(v.string()),
  isPrimary: v.optional(v.boolean()),
};

async function guards(ctx: MutationCtx, orgId: string) {
  await assertWritesEnabled(ctx, "clientContact");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "client", "update");
}

export const addNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    clientId: v.string(),
    ...clientContactFields,
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { id, orgId, clientId, name, role, email, phone, notes, isPrimary, now, actor: suppliedActor, auditId }) => {
    await guards(ctx, orgId);
    const actor = await resolveActor(ctx, suppliedActor);
    assertClientContactFields({ name, role, email, phone, notes });
    assertContactHasSubstance({ name, email, phone });

    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", clientId)).first();
    if (!client || client.organizationId !== orgId) throw new ConvexError("Client not found");

    const dup = await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (dup) throw new ConvexError("Client contact already exists");

    const existing = await ctx.db
      .query("clientContacts")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .filter((q) => q.eq(q.field("organizationId"), orgId))
      .collect();
    if (existing.length >= MAX_CONTACTS_PER_CLIENT) {
      throw new ConvexError(`A client can have at most ${MAX_CONTACTS_PER_CLIENT} contacts.`);
    }

    // The client's FIRST contact is always primary (a client never ends up with
    // contacts but no primary); afterwards it's whatever the caller asked for.
    const primary = existing.length === 0 ? true : (isPrimary ?? false);
    if (primary) {
      for (const c of existing) {
        if (c.isPrimary) await ctx.db.patch(c._id, { isPrimary: false });
      }
    }
    const sortOrder = existing.reduce((max, c) => Math.max(max, c.sortOrder ?? -1), -1) + 1;

    await ctx.db.insert("clientContacts", {
      id,
      organizationId: orgId,
      clientId,
      name,
      role,
      email,
      phone,
      notes,
      isPrimary: primary,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "client",
      entityId: clientId,
      entityName: client.name,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Added contact ${name || email || phone} to client ${client.name}`,
      createdAt: now,
    });

    return { id };
  },
});

/** Only-defined-fields patch set — keeps updateNative's own branch count down. */
function contactUpdateSet(f: { name?: string; role?: string; email?: string; phone?: string; notes?: string }) {
  return {
    ...(f.name !== undefined ? { name: f.name } : {}),
    ...(f.role !== undefined ? { role: f.role } : {}),
    ...(f.email !== undefined ? { email: f.email } : {}),
    ...(f.phone !== undefined ? { phone: f.phone } : {}),
    ...(f.notes !== undefined ? { notes: f.notes } : {}),
  };
}

export const updateNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    clientId: v.string(),
    contactId: v.string(),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    notes: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { orgId, clientId, contactId, name, role, email, phone, notes, now, actor: suppliedActor, auditId }) => {
    await guards(ctx, orgId);
    const actor = await resolveActor(ctx, suppliedActor);
    assertClientContactFields({ name, role, email, phone, notes });

    const contact = await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", contactId)).first();
    if (!contact || contact.organizationId !== orgId || contact.clientId !== clientId) {
      throw new ConvexError("That contact is not on this client.");
    }

    // The floor applies to the MERGED result — an edit that would leave the
    // contact with no name/email/phone is rejected (never allow the floor's
    // guarantee to erode through a partial update).
    assertContactHasSubstance({
      name: name !== undefined ? name : (contact.name ?? undefined),
      email: email !== undefined ? email : (contact.email ?? undefined),
      phone: phone !== undefined ? phone : (contact.phone ?? undefined),
    });

    await ctx.db.patch(contact._id, { ...contactUpdateSet({ name, role, email, phone, notes }), updatedAt: now });

    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", clientId)).first();
    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "client",
      entityId: clientId,
      entityName: client?.name ?? clientId,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Edited contact ${contact.name || contact.email || contact.phone} on client ${client?.name ?? clientId}`,
      createdAt: now,
    });

    return { ok: true };
  },
});

export const removeNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    clientId: v.string(),
    contactId: v.string(),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, { orgId, clientId, contactId, now, actor: suppliedActor, auditId }) => {
    await guards(ctx, orgId);
    const actor = await resolveActor(ctx, suppliedActor);

    const contact = await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", contactId)).first();
    if (!contact || contact.organizationId !== orgId || contact.clientId !== clientId) {
      throw new ConvexError("That contact is not on this client.");
    }
    const wasPrimary = contact.isPrimary ?? false;
    await ctx.db.delete(contact._id);

    // Promote the next-lowest-sortOrder contact if the removed one was primary
    // (mirrors mediaWrites.ts removeNative's promote-next-primary-photo logic) —
    // a client is never left with contacts but no primary.
    if (wasPrimary) {
      const remaining = await ctx.db
        .query("clientContacts")
        .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
        .filter((q) => q.eq(q.field("organizationId"), orgId))
        .collect();
      const next = remaining.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
      if (next) await ctx.db.patch(next._id, { isPrimary: true });
    }

    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", clientId)).first();
    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "client",
      entityId: clientId,
      entityName: client?.name ?? clientId,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Removed contact ${contact.name || contact.email || contact.phone} from client ${client?.name ?? clientId}`,
      createdAt: now,
    });

    return { ok: true };
  },
});

export const setPrimaryNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { orgId: v.string(), clientId: v.string(), contactId: v.string() },
  handler: async (ctx, { orgId, clientId, contactId }) => {
    await guards(ctx, orgId);

    const target = await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", contactId)).first();
    if (!target || target.organizationId !== orgId || target.clientId !== clientId) {
      throw new ConvexError("That contact is not on this client.");
    }

    const rows = await ctx.db
      .query("clientContacts")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .filter((q) => q.eq(q.field("organizationId"), orgId))
      .collect();
    for (const r of rows) {
      if (r.id === contactId) {
        if (!r.isPrimary) await ctx.db.patch(r._id, { isPrimary: true });
      } else if (r.isPrimary) {
        await ctx.db.patch(r._id, { isPrimary: false });
      }
    }
    return { id: contactId };
  },
});

export const reorderNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), clientId: v.string(), orderedIds: v.array(v.string()) },
  handler: async (ctx, { orgId, clientId, orderedIds }) => {
    await guards(ctx, orgId);
    for (let i = 0; i < orderedIds.length; i++) {
      const doc = await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", orderedIds[i])).first();
      if (doc && doc.organizationId === orgId && doc.clientId === clientId) await ctx.db.patch(doc._id, { sortOrder: i });
    }
    return { ok: true };
  },
});

/* ---------------------------------------------------------------------------------------------------------------
 * The client sheet's Contacts section (UX forms): the rows the operator added, edited and removed save as ONE
 * atomic write with ONE exact Undo. The audit row it writes is the only thing the Undo reads (ids only).
 * ------------------------------------------------------------------------------------------------------------- */

const CONTACT_TEXT_FIELDS = ["name", "role", "email", "phone", "notes"] as const;
type ContactTextField = (typeof CONTACT_TEXT_FIELDS)[number];
type ContactText = Partial<Record<ContactTextField, string>>;

/** The five text fields of a contact row, absent ones left out (so a snapshot compares with `===` per field). */
function textOf(row: ContactText): ContactText {
  const out: ContactText = {};
  for (const f of CONTACT_TEXT_FIELDS) if (row[f] !== undefined) out[f] = row[f];
  return out;
}
const sameText = (a: ContactText, b: ContactText) => CONTACT_TEXT_FIELDS.every((f) => a[f] === b[f]);

interface ContactsEditSnapshot {
  kind: "clientContactsEdit";
  serverSavedAt: number;
  added: Array<{ id: string; updatedAt: number; text: ContactText }>;
  updated: Array<{ id: string; before: ContactText; after: ContactText }>;
  removed: Array<Record<string, unknown>>;
  primary: { before: string | null; after: string | null };
}

const contactRowFields = {
  name: v.optional(v.string()),
  role: v.optional(v.string()),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  notes: v.optional(v.string()),
};

/** Every contact of one client (the by_clientId index is global, so each row is org-checked), in display order. */
async function contactsOf(ctx: MutationCtx, orgId: string, clientId: string) {
  const rows = await ctx.db.query("clientContacts").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).take(MAX_CONTACTS_PER_CLIENT + 20);
  return rows.filter((r) => r.organizationId === orgId).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/**
 * Saves the Contacts rows of the client sheet: `add` new rows, `update` (set + clear) existing ones, `remove`
 * some, and optionally name the `primaryId`. The usefulness floor and the 50-row cap hold for the RESULT; a client
 * with contacts always ends with exactly one primary (the named one, else the standing one, else the first).
 * A save that changes nothing writes nothing (`changed: false`).
 */
export const applyChangesNative = mutation({
  returns: v.object({ changed: v.boolean() }),
  args: {
    orgId: v.string(),
    clientId: v.string(),
    add: v.array(v.object({ id: v.string(), ...contactRowFields })),
    update: v.array(v.object({ contactId: v.string(), set: v.object(contactRowFields), clear: v.array(v.string()) })),
    remove: v.array(v.string()),
    primaryId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await guards(ctx, a.orgId);
    const actor = await resolveActor(ctx, a.actor);
    await assertBulkSizeOk(ctx, a.add.length + a.update.length + a.remove.length);
    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", a.clientId)).first();
    if (!client || client.organizationId !== a.orgId) throw new ConvexError("Client not found");

    const existing = await contactsOf(ctx, a.orgId, a.clientId);
    const byId = new Map(existing.map((c) => [c.id, c]));
    const touched = [...a.update.map((u) => u.contactId), ...a.remove];
    if (new Set(touched).size !== touched.length) throw new ConvexError("A contact is listed twice");
    for (const id of touched) if (!byId.has(id)) throw new ConvexError("That contact is not on this client.");
    if (new Set(a.add.map((c) => c.id)).size !== a.add.length) throw new ConvexError("A contact is listed twice");
    for (const c of a.add) {
      if (await ctx.db.query("clientContacts").withIndex("by_cuid", (q) => q.eq("id", c.id)).first()) throw new ConvexError("Client contact already exists");
    }
    if (existing.length - a.remove.length + a.add.length > MAX_CONTACTS_PER_CLIENT) throw new ConvexError(`A client can have at most ${MAX_CONTACTS_PER_CLIENT} contacts.`);

    for (const c of a.add) {
      assertClientContactFields(c);
      assertContactHasSubstance(c);
    }
    const updated: ContactsEditSnapshot["updated"] = [];
    for (const u of a.update) {
      if (u.clear.some((f) => !(CONTACT_TEXT_FIELDS as readonly string[]).includes(f))) throw new ConvexError("That field can't be cleared here");
      assertClientContactFields(u.set);
      const row = byId.get(u.contactId)!;
      const before = textOf(row);
      const after: ContactText = { ...before, ...textOf(u.set) };
      for (const f of u.clear as ContactTextField[]) delete after[f];
      assertContactHasSubstance(after);
      if (!sameText(before, after)) updated.push({ id: u.contactId, before, after });
    }

    const removedIds = new Set(a.remove);
    const survivors = existing.filter((c) => !removedIds.has(c.id));
    const finalIds = [...survivors.map((c) => c.id), ...a.add.map((c) => c.id)];
    if (a.primaryId !== undefined && !finalIds.includes(a.primaryId)) throw new ConvexError("That contact is not on this client.");
    const standing = existing.find((c) => c.isPrimary)?.id ?? null;
    const primaryAfter = finalIds.length === 0 ? null : (a.primaryId ?? (standing && finalIds.includes(standing) ? standing : finalIds[0]));
    const primaryBefore = standing;

    if (a.add.length === 0 && updated.length === 0 && a.remove.length === 0 && primaryAfter === primaryBefore) return { changed: false };

    const removed: ContactsEditSnapshot["removed"] = [];
    for (const id of a.remove) {
      const { _id, _creationTime, ...snap } = byId.get(id)!;
      void _id; void _creationTime;
      removed.push(snap);
      await ctx.db.delete(byId.get(id)!._id);
    }
    for (const u of updated) {
      const row = byId.get(u.id)!;
      const patch: Record<string, unknown> = { updatedAt: a.now };
      for (const f of CONTACT_TEXT_FIELDS) if (u.before[f] !== u.after[f]) patch[f] = u.after[f];
      await ctx.db.patch(row._id, patch);
    }
    let sortOrder = existing.reduce((max, c) => Math.max(max, c.sortOrder ?? -1), -1) + 1;
    for (const c of a.add) {
      await ctx.db.insert("clientContacts", { id: c.id, organizationId: a.orgId, clientId: a.clientId, ...textOf(c), isPrimary: c.id === primaryAfter, sortOrder: sortOrder++, createdAt: a.now, updatedAt: a.now });
    }
    for (const c of survivors) {
      if ((c.isPrimary ?? false) !== (c.id === primaryAfter)) await ctx.db.patch(c._id, { isPrimary: c.id === primaryAfter });
    }

    const details: ContactsEditSnapshot = {
      kind: "clientContactsEdit", serverSavedAt: Date.now(),
      added: a.add.map((c) => ({ id: c.id, updatedAt: a.now, text: textOf(c) })), updated, removed, primary: { before: primaryBefore, after: primaryAfter },
    };
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "client", entityId: a.clientId, entityName: client.name,
      userId: actor.userId, userName: actor.userName,
      summary: `Changed contacts on client ${client.name} (${a.add.length} added, ${updated.length} edited, ${a.remove.length} removed)`,
      details, createdAt: a.now,
    });
    return { changed: true };
  },
});

/**
 * The exact Undo of `applyChangesNative` (ids only). Refuses, changing nothing, unless: the audit row is this client's
 * contacts edit, the caller wrote it, it is inside the server window and the first undo, and every contact it touched
 * (and which one is primary) is still exactly as that save left it.
 */
export const undoChangesNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), clientId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await guards(ctx, a.orgId);
    const actor = await resolveActor(ctx, a.actor);
    const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
    const d = row?.details as ContactsEditSnapshot | undefined;
    if (!row || row.organizationId !== a.orgId || row.entityType !== "client" || row.entityId !== a.clientId || row.action !== "UPDATE" || d?.kind !== "clientContactsEdit") {
      throw new ConvexError("These contact changes can't be undone");
    }
    if (row.userId !== actor.userId) throw new ConvexError("Only the person who changed these contacts can undo it");
    assertWithinUndoWindow(d.serverSavedAt, Date.now(), "change");
    const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", `undo:${a.auditId}`)).first();
    if (marker && marker.organizationId === a.orgId) throw new ConvexError("These contact changes were already undone");
    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", a.clientId)).first();
    if (!client || client.organizationId !== a.orgId) throw new ConvexError("Client not found");

    const current = await contactsOf(ctx, a.orgId, a.clientId);
    const byId = new Map(current.map((c) => [c.id, c]));
    const moved = () => new ConvexError("These contacts changed since: the save can't be undone");
    for (const x of d.added) {
      const c = byId.get(x.id);
      if (!c || c.updatedAt !== x.updatedAt || !sameText(textOf(c), x.text)) throw moved();
    }
    for (const x of d.updated) {
      const c = byId.get(x.id);
      if (!c || !sameText(textOf(c), x.after)) throw moved();
    }
    for (const x of d.removed) if (byId.has(x.id as string)) throw moved();
    if ((current.find((c) => c.isPrimary)?.id ?? null) !== d.primary.after) throw moved();
    if (current.length - d.added.length + d.removed.length > MAX_CONTACTS_PER_CLIENT) throw moved();

    for (const x of d.added) await ctx.db.delete(byId.get(x.id)!._id);
    for (const x of d.updated) {
      const c = byId.get(x.id)!;
      const patch: Record<string, unknown> = { updatedAt: a.now };
      for (const f of CONTACT_TEXT_FIELDS) if (x.after[f] !== x.before[f]) patch[f] = x.before[f]; // undefined clears
      await ctx.db.patch(c._id, patch);
    }
    for (const snap of d.removed) {
      if (snap.organizationId !== a.orgId || snap.clientId !== a.clientId) throw moved();
      // The snapshot is the row exactly as the save found it (this write recorded it); the primary is set once, below.
      await ctx.db.insert("clientContacts", { ...(snap as unknown as Omit<Doc<"clientContacts">, "_id" | "_creationTime">), isPrimary: false });
    }
    for (const c of await contactsOf(ctx, a.orgId, a.clientId)) {
      if ((c.isPrimary ?? false) !== (c.id === d.primary.before)) await ctx.db.patch(c._id, { isPrimary: c.id === d.primary.before });
    }
    await writeActivityLog(ctx, {
      id: `undo:${a.auditId}`, organizationId: a.orgId, action: "UNDO", entityType: "client", entityId: a.clientId, entityName: client.name,
      userId: actor.userId, userName: actor.userName, summary: `Undid the contact changes on client ${client.name}`, details: { undoOf: a.auditId }, createdAt: a.now,
    });
    return { ok: true };
  },
});

export const agentOps: AgentOpsAnnotations = {
  addNative: { danger: "medium" },
  applyChangesNative: { danger: "medium", summary: "Add, edit and remove a client's contacts (and name the primary) in one write; Undo is undoChangesNative." },
  undoChangesNative: { danger: "high", summary: "Exactly undo a contacts save by its audit id (refuses if any contact it touched changed since)." },
  // Delete/archive category is high by rule (tracks the design's stated
  // categories, not this row's actual low blast-radius as a contact record).
  removeNative: { danger: "high" },
  reorderNative: { danger: "low" },
  // Exclusive primary-contact toggle — trivially reversible, gates nothing else.
  setPrimaryNative: { danger: "low" },
  updateNative: { danger: "medium" },
};
