// @vitest-environment node
//
// BK-P: supplierOrdersWrites.duplicateNative + undoDuplicateNative. A copy is a DRAFT with the lines (no asset link,
// no dates, no invoice); its Undo deletes the copy only while it is exactly as created.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "manager" };
const asViewer = { subject: "user_v", orgId: ORG, role: "viewer" };
const asOther = { subject: "user_o", orgId: "org_2", role: "manager" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("members", { id: "m3", organizationId: "org_2", userId: "user_o", role: "manager" });
    await ctx.db.insert("suppliers", { id: "s1", organizationId: ORG, name: "Acme" });
    await ctx.db.insert("supplierOrders", {
      id: "src", organizationId: ORG, supplierId: "s1", orderNumber: "SH-1", type: "SUBHIRE", status: "RECEIVED",
      orderDate: NOW, expectedDate: NOW, receivedDate: NOW, returnDueDate: NOW, notes: "n", createdAt: NOW, updatedAt: NOW, invoiceFileId: "f1",
    });
    await ctx.db.insert("supplierOrderItems", { id: "i1", orderId: "src", description: "Desk", quantity: 2, unitPrice: 50, lineTotal: 100, assetId: "asset1", sortOrder: 0 });
    await ctx.db.insert("supplierOrderItems", { id: "i2", orderId: "src", description: "Mic", quantity: 1, unitPrice: 10, lineTotal: 10, sortOrder: 1 });
  });
}

const dup = (t: T, over: Record<string, unknown> = {}, who = asUser) =>
  t.withIdentity(who).mutation(api.supplierOrdersWrites.duplicateNative, { id: "c1", orgId: ORG, sourceId: "src", now: NOW + 1, actor, auditId: "a1", ...over });
const undo = (t: T, over: Record<string, unknown> = {}, who = asUser) =>
  t.withIdentity(who).mutation(api.supplierOrdersWrites.undoDuplicateNative, { id: "c1", orgId: ORG, forwardAuditId: "a1", now: NOW + 2, actor, ...over });

describe("supplierOrdersWrites.duplicateNative", () => {
  test("copies header + lines as a DRAFT: no dates, no invoice, no asset link", async () => {
    const t = makeT(); await seed(t);
    const res = await dup(t);
    expect(res).toEqual({ id: "c1", orderNumber: "SH-1 (copy)" });
    const o = await t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "c1")).first());
    expect(o).toMatchObject({ status: "DRAFT", supplierId: "s1", type: "SUBHIRE", notes: "n", createdById: USER });
    expect(o?.orderDate).toBeUndefined();
    expect(o?.returnDueDate).toBeUndefined();
    expect(o?.invoiceFileId).toBeUndefined();
    expect(o?.total).toBeCloseTo(121); // 110 + the 10% default tax
    const lines = await t.run(async (ctx) => ctx.db.query("supplierOrderItems").withIndex("by_orderId", (q) => q.eq("orderId", "c1")).collect());
    expect(lines.map((l) => l.description).sort()).toEqual(["Desk", "Mic"]);
    expect(lines.every((l) => l.assetId === undefined)).toBe(true);
  });

  test("a second copy takes the next free number", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    const second = await dup(t, { id: "c2", auditId: "a2" });
    expect(second.orderNumber).toBe("SH-1 (copy 2)");
  });

  test("refuses a viewer and a caller from another org", async () => {
    const t = makeT(); await seed(t);
    await expect(dup(t, {}, asViewer)).rejects.toThrow();
    await expect(dup(t, {}, asOther)).rejects.toThrow();
    await expect(dup(t, { orgId: "org_2" }, asOther)).rejects.toThrow(/Order not found/);
  });
});

describe("supplierOrdersWrites.undoDuplicateNative", () => {
  test("deletes an untouched copy and its lines", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await undo(t);
    const left = await t.run(async (ctx) => ({
      o: await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "c1")).first(),
      l: await ctx.db.query("supplierOrderItems").withIndex("by_orderId", (q) => q.eq("orderId", "c1")).collect(),
    }));
    expect(left.o).toBeNull();
    expect(left.l).toHaveLength(0);
  });

  test("refuses once the copy's header was edited", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await t.run(async (ctx) => { const o = await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "c1")).first(); await ctx.db.patch(o!._id, { updatedAt: NOW + 5 }); });
    await expect(undo(t)).rejects.toThrow(/Can't undo/);
  });

  test("refuses once a line was edited or added", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await t.run(async (ctx) => { await ctx.db.insert("supplierOrderItems", { id: "x", orderId: "c1", description: "New", quantity: 1, unitPrice: 1, lineTotal: 1, sortOrder: 9 }); });
    await expect(undo(t)).rejects.toThrow(/lines were changed/);
  });

  test("refuses a different user, and a second Undo", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m4", organizationId: ORG, userId: "user_2", role: "manager" }); });
    await expect(undo(t, { actor: { userId: "user_2", userName: "Bob" } }, { subject: "user_2", orgId: ORG, role: "manager" })).rejects.toThrow(/Only the person/);
    await undo(t);
    await expect(undo(t)).rejects.toThrow();
  });

  test("refuses when another org's caller tries it", async () => {
    const t = makeT(); await seed(t);
    await dup(t);
    await expect(undo(t, { orgId: "org_2" }, asOther)).rejects.toThrow();
  });
});

describe("supplier order poNumber", () => {
  test("create stores it trimmed, a duplicate does not copy it, an edit sets it and its Undo restores it", async () => {
    const t = makeT(); await seed(t);
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.createNative, { id: "n1", orgId: ORG, supplierId: "s1", orderNumber: "PO-9", type: "PURCHASE", poNumber: "  4500123 ", now: NOW, actor, auditId: "c1" });
    const get = (id: string) => t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", id)).first());
    expect((await get("n1"))?.poNumber).toBe("4500123");
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.duplicateNative, { id: "n2", orgId: ORG, sourceId: "n1", now: NOW + 1, actor, auditId: "c2" });
    expect((await get("n2"))?.poNumber).toBeUndefined();
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.updateNative, { id: "n1", orgId: ORG, status: "DRAFT", poNumber: "777", now: NOW + 2, actor, auditId: "e1" });
    expect((await get("n1"))?.poNumber).toBe("777");
    await t.withIdentity(asUser).mutation(api.supplierOrdersWrites.undoHireChangeNative, { id: "n1", orgId: ORG, forwardAuditId: "e1", now: NOW + 3, actor });
    expect((await get("n1"))?.poNumber).toBe("4500123");
  });

  test("rejects a PO number over the 100-char bound", async () => {
    const t = makeT(); await seed(t);
    await expect(t.withIdentity(asUser).mutation(api.supplierOrdersWrites.createNative, { id: "n1", orgId: ORG, supplierId: "s1", orderNumber: "PO-9", type: "PURCHASE", poNumber: "9".repeat(101), now: NOW, actor, auditId: "c1" })).rejects.toThrow(/poNumber/);
  });
});
