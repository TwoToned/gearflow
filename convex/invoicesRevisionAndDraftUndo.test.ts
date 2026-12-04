// @vitest-environment node
//
// BK-L (Finance tab): "Raise an invoice from vN" (`createNative({ fromRevision })`) and the exact Undo of
// deleting a draft (`deleteDraftNative` -> `undoDeleteDraftNative`).
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = (orgId: string, userId = USER) => ({ subject: userId, orgId });

function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

const SNAP = {
  subtotal: 800, taxAmount: 80, total: 880, discountPercent: 0, discountAmount: 0, taxRate: 10, notes: null,
  lines: [{ sourceType: "EQUIPMENT", sourceLineItemId: "l-old", description: "Old PA", quantity: 1, unitPrice: 800, lineTotal: 800 }],
};

async function seed(t: T, role = "owner") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("clients", { id: "c1", organizationId: ORG, name: "Acme" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", clientId: "c1", status: "QUOTING", isTemplate: false,
      // The job has moved on: today's pricing is $1,100, the accepted v1 froze $880.
      subtotal: 1000, discountAmount: 0, taxAmount: 100, total: 1100, taxRate: 10, revision: 2, liveRevision: 2,
      createdAt: NOW, updatedAt: NOW, liveVersionId: "v-p1",
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("quotes", { id: "q1", organizationId: ORG, projectId: "p1", version: 1, status: "ACCEPTED", snapshot: SNAP, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("quotes", { id: "q2", organizationId: ORG, projectId: "p1", version: 2, status: "SENT", snapshot: { ...SNAP, total: 1100 }, createdAt: NOW, updatedAt: NOW });
  });
}

const create = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG)).mutation(api.invoicesWrites.createNative, {
    id: "i1", organizationId: ORG, projectId: "p1", clientId: "c1", kind: "FULL", actor, auditId: "a1", now: NOW, ...over,
  } as never);
const inv = (t: T, id = "i1") => t.run(async (ctx) => ctx.db.query("invoices").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const lines = (t: T, id = "i1") => t.run(async (ctx) => ctx.db.query("invoiceLines").withIndex("by_invoiceId", (q) => q.eq("invoiceId", id)).collect());

describe("invoicesWrites.createNative: fromRevision (Raise an invoice from vN)", () => {
  test("bills the ACCEPTED revision's frozen snapshot, not the job's current pricing", async () => {
    const t = makeT(); await seed(t);
    await create(t, { fromRevision: 1 });
    const i = await inv(t);
    expect(i).toMatchObject({ subtotal: 800, taxAmount: 80, total: 880, sourceRevision: 1, status: "DRAFT" });
    const l = await lines(t);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ description: "Old PA", lineTotal: 800, sourceType: "EQUIPMENT" });
  });

  test("without fromRevision the invoice still bills the job as it stands now (unchanged)", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    expect(await inv(t)).toMatchObject({ total: 1100, sourceRevision: 2 });
  });

  test("a partial (25% deposit) is a share of the revision's total", async () => {
    const t = makeT(); await seed(t);
    await create(t, { kind: "DEPOSIT", depositPercent: 25, fromRevision: 1 });
    expect(await inv(t)).toMatchObject({ kind: "DEPOSIT", total: 220, sourceRevision: 1 });
  });

  test("refuses a revision that was not accepted, a missing one, and a bad number", async () => {
    const t = makeT(); await seed(t);
    await expect(create(t, { fromRevision: 2 })).rejects.toThrow(/was not accepted/);
    await expect(create(t, { fromRevision: 9 })).rejects.toThrow(/no revision 9/);
    await expect(create(t, { fromRevision: 0 })).rejects.toThrow();
    expect(await inv(t)).toBeNull();
  });

  test("another org's quote at the same project id + revision is invisible (no cross-tenant read)", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("quotes", { id: "qx", organizationId: OTHER, projectId: "p1", version: 3, status: "ACCEPTED", snapshot: { ...SNAP, total: 1 }, createdAt: NOW, updatedAt: NOW });
    });
    await expect(create(t, { fromRevision: 3 })).rejects.toThrow(/no revision 3/);
  });

  test("a snapshot without frozen figures is refused (a draft carries none)", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("quotes", { id: "q3", organizationId: ORG, projectId: "p1", version: 3, status: "ACCEPTED", snapshot: null, createdAt: NOW, updatedAt: NOW });
    });
    await expect(create(t, { fromRevision: 3 })).rejects.toThrow(/no frozen figures/);
  });
});

describe("invoicesWrites.undoDeleteDraftNative (exact Undo of Delete draft)", () => {
  const del = (t: T, auditId = "d1") => t.withIdentity(asUser(ORG)).mutation(api.invoicesWrites.deleteDraftNative, { id: "i1", orgId: ORG, actor, auditId, now: NOW + 1 });
  const undo = (t: T, who = asUser(ORG), over: Record<string, unknown> = {}) =>
    t.withIdentity(who).mutation(api.invoicesWrites.undoDeleteDraftNative, { id: "i1", orgId: ORG, forwardAuditId: "d1", actor, now: NOW + 2, ...over } as never);

  test("puts the draft and its lines back exactly as deleted, once", async () => {
    const t = makeT(); await seed(t);
    await create(t, { fromRevision: 1, notes: "Net 14" });
    const before = await inv(t);
    const beforeLines = await lines(t);
    await del(t);
    expect(await inv(t)).toBeNull();
    expect(await lines(t)).toHaveLength(0);

    await undo(t);
    // Every field comes back; only Convex's own system columns are new.
    const strip = <X extends Record<string, unknown>>(d: X | null) => { const { _id, _creationTime, ...rest } = (d ?? {}) as Record<string, unknown>; void _id; void _creationTime; return rest; };
    expect(strip(await inv(t))).toEqual(strip(before));
    expect((await lines(t)).map(strip)).toEqual(beforeLines.map(strip));

    // ONCE: a second Undo (the marker row) is refused.
    await expect(undo(t)).rejects.toThrow(/already undone|already exists/i);
  });

  test("only the author can undo, and a second person cannot", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" }); });
    await create(t);
    await del(t);
    await expect(undo(t, asUser(ORG, "user_2"), { actor: { userId: "user_2", userName: "Bob" } })).rejects.toThrow(/only the person who made a change/i);
    expect(await inv(t)).toBeNull();
  });

  test("refuses when that id exists again, and writes nothing", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await del(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("invoices", { id: "i1", organizationId: ORG, projectId: "p1", clientId: "c1", kind: "FULL", status: "DRAFT", subtotal: 1, taxAmount: 0, total: 1 });
    });
    await expect(undo(t)).rejects.toThrow(/already exists/);
  });

  test("refuses a cross-org caller and a caller who may not create invoices", async () => {
    const t = makeT(); await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "mx", organizationId: OTHER, userId: USER, role: "owner" }); });
    await create(t);
    await del(t);
    await expect(undo(t, asUser(OTHER), { orgId: OTHER })).rejects.toThrow(/not found/i);
    expect(await inv(t)).toBeNull();
  });

  test("a viewer cannot undo (invoice:create)", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await del(t);
    await t.run(async (ctx) => {
      const m = await ctx.db.query("members").collect();
      await ctx.db.patch(m[0]._id, { role: "viewer" });
    });
    await expect(undo(t)).rejects.toThrow();
    expect(await inv(t)).toBeNull();
  });

  test("refuses to bring back a partial that would exceed the job once another partial was raised", async () => {
    const t = makeT(); await seed(t);
    await create(t, { kind: "DEPOSIT", depositPercent: 60 });
    await del(t);
    await create(t, { id: "i2", auditId: "a9", kind: "DEPOSIT", depositPercent: 60 });
    await expect(undo(t)).rejects.toThrow(/another partial invoice was raised since/);
    expect(await inv(t)).toBeNull();
  });

  test("an unknown or foreign audit id is 'not found', never a restore", async () => {
    const t = makeT(); await seed(t);
    await create(t);
    await del(t);
    await expect(undo(t, asUser(ORG), { forwardAuditId: "nope" })).rejects.toThrow(/not found/i);
  });
});
