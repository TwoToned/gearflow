// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { purchaseOrderNumberFor } from "./subHirePurchaseOrderWrites";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

async function seed(t: T, role = "admin") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role });
    await ctx.db.insert("suppliers", { id: "sup1", organizationId: ORG, name: "Acme Hire", isActive: true });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", liveVersionId: "v-p1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("subHires", { id: "sh1", organizationId: ORG, supplierId: "sup1", createdById: USER, orderNumber: "SH-0012", status: "DRAFT", projectId: "p1", showOnDocs: false, createdAt: NOW, updatedAt: NOW });
  });
}

const create = (t: T, over: Record<string, unknown> = {}, orgId = ORG, sub = USER) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.subHirePurchaseOrderWrites.createPurchaseOrderNative, {
    id: "sh1", orgId, purchaseOrderId: "po1", now: NOW, actor: { userId: sub, userName: "Alice" }, auditId: "au1", ...over,
  });
const undo = (t: T, sub = USER, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.subHirePurchaseOrderWrites.undoCreatePurchaseOrderNative, {
    id: "sh1", orgId: ORG, forwardAuditId: "au1", now: NOW + 1, actor: { userId: sub, userName: "Alice" }, ...over,
  });
const sh = (t: T) => t.run(async (ctx) => ctx.db.query("subHires").withIndex("by_cuid", (q) => q.eq("id", "sh1")).first());
const po = (t: T, id = "po1") => t.run(async (ctx) => ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", id)).first());

describe("purchaseOrderNumberFor", () => {
  test("derives from the order number", () => {
    expect(purchaseOrderNumberFor("SH-0012")).toBe("PO-0012");
    expect(purchaseOrderNumberFor("X9")).toBe("PO-X9");
  });
});

describe("createPurchaseOrderNative", () => {
  test("creates a DRAFT PO for the order's supplier and links it, in one write", async () => {
    const t = makeT();
    await seed(t);
    const r = await create(t);
    expect(r.orderNumber).toBe("PO-0012");
    const order = await po(t);
    expect(order).toMatchObject({ supplierId: "sup1", type: "PURCHASE", status: "DRAFT", projectId: "p1", organizationId: ORG });
    expect((await sh(t))?.supplierOrderId).toBe("po1");
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "au1")).first());
    expect(log?.organizationId).toBe(ORG);
  });

  test("a taken number gets a suffix", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "x", organizationId: ORG, supplierId: "sup1", orderNumber: "PO-0012", type: "PURCHASE" });
    });
    expect((await create(t)).orderNumber).toBe("PO-0012-2");
  });

  test("refuses an order that already has a PO", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await expect(create(t, { purchaseOrderId: "po2", auditId: "au2" })).rejects.toThrow(/already has a purchase order/);
  });

  test("refuses another org's order and a reused id", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(create(t, {}, OTHER)).rejects.toThrow(/Sub-hire not found/);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrders", { id: "po1", organizationId: OTHER, supplierId: "s", orderNumber: "Z", type: "PURCHASE" });
    });
    await expect(create(t)).rejects.toThrow(/already exists/);
  });

  test("a viewer cannot create one", async () => {
    const t = makeT();
    await seed(t, "viewer");
    await expect(create(t)).rejects.toThrow();
    expect(await po(t)).toBeNull();
  });
});

describe("undoCreatePurchaseOrderNative", () => {
  test("unlinks and deletes the PO it created; a second Undo is refused", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    expect((await undo(t)).removed).toBe(true);
    expect(await po(t)).toBeNull();
    expect((await sh(t))?.supplierOrderId).toBeUndefined();
    await expect(undo(t)).rejects.toThrow(/already undone/i);
  });

  test("the Undo deletes a PO, so it needs supplier:delete (a manager has create but not delete)", async () => {
    const t = makeT();
    await seed(t, "manager");
    await create(t);
    await expect(undo(t)).rejects.toThrow();
    expect(await po(t)).not.toBeNull();
    expect((await sh(t))?.supplierOrderId).toBe("po1");
  });

  test("only the author may undo", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await expect(undo(t, "user_2")).rejects.toThrow(/Only the person/);
    expect(await po(t)).not.toBeNull();
  });

  test("refuses once the PO was edited, changing nothing", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", "po1")).first();
      await ctx.db.patch(row!._id, { status: "ORDERED", updatedAt: NOW + 5 });
    });
    await expect(undo(t)).rejects.toThrow(/edited since/);
    expect((await sh(t))?.supplierOrderId).toBe("po1");
    expect(await po(t)).not.toBeNull();
  });

  test("refuses when something else now points at the PO, and the link survives", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("supplierOrderFiles", { id: "f1", organizationId: ORG, orderId: "po1", fileId: "file", kind: "PO" });
    });
    await expect(undo(t)).rejects.toThrow(/can't be undone/);
    expect((await sh(t))?.supplierOrderId).toBe("po1");
    expect(await po(t)).not.toBeNull();
  });
});
