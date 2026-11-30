// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

const ORG = "org_1";
const OTHER = "org_other";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string) => ({ subject: USER, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

async function seed(t: T, role = "admin") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("suppliers", { id: "sup1", organizationId: ORG, name: "Acme Hire", isActive: true });
    await ctx.db.insert("models", { id: "mdl1", organizationId: ORG, name: "SL2" });
    await ctx.db.insert("models", { id: "mdl2", organizationId: ORG, name: "Par" });
    for (const p of ["p1", "p2"]) {
      const version = `v-${p}`;
      await ctx.db.insert("projects", { id: p, organizationId: ORG, projectNumber: p.toUpperCase(), name: p, status: "CONFIRMED", total: 0, taxRate: 10, liveVersionId: version });
      await ctx.db.insert("projectVersions", { id: version, organizationId: ORG, projectId: p, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      for (const [i, m] of ["mdl1", "mdl2"].entries()) {
        await ctx.db.insert("projectLineItems", {
          id: `${p}-l${i}`, organizationId: ORG, projectId: p, type: "EQUIPMENT", modelId: m, description: m, quantity: 5, unitPrice: 100,
          lineTotal: 500, isKitChild: false, status: "CONFIRMED", versionId: version, lineageId: `${p}-l${i}`,
        });
      }
    }
  });
}

const forward = (over: Record<string, unknown> = {}) => ({
  orgId: ORG,
  models: [
    { modelId: "mdl1", supplierId: "sup1", pricingType: "FLAT" as const, unitCost: 40, duration: 1, jobs: [
      { projectId: "p1", quantity: 2, newOrderId: "o1", itemId: "i1" },
      { projectId: "p2", quantity: 1, newOrderId: "o2", itemId: "i2" },
    ] },
    { modelId: "mdl2", supplierId: "sup1", pricingType: "FLAT" as const, unitCost: 10, duration: 1, jobs: [
      { projectId: "p1", quantity: 5, newOrderId: "o3", itemId: "i3" },
    ] },
  ],
  now: NOW, actor: ACTOR, auditId: "a1", ...over,
});

const state = (t: T) =>
  t.run(async (ctx) => ({
    heads: (await ctx.db.query("subHires").collect()).map((h) => h.id).sort(),
    items: (await ctx.db.query("subHireItems").collect()).map((i) => i.id).sort(),
    qty: Object.fromEntries((await ctx.db.query("projectLineItems").collect()).filter((l) => !l.subHireId).map((l) => [l.id, l.quantity])),
  }));

describe("coverShortfallManyNative", () => {
  test("covers every job's shortfall in one write; a second model for the same supplier joins the job's order", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, forward());
    expect(r.covers).toHaveLength(3);
    const s = await state(t);
    // p1 + p2 each get one order; p1's second model appended to p1's order (no o3).
    expect(s.heads).toEqual(["o1", "o2"]);
    expect(s.items).toEqual(["i1", "i2", "i3"]);
    expect(r.covers.find((c) => c.itemId === "i3")).toMatchObject({ orderId: "o1", createdOrder: false });
    // Trimmed where units remain; a fully-short line (5 of 5) keeps its quantity.
    expect(s.qty).toMatchObject({ "p1-l0": 3, "p2-l0": 4, "p1-l1": 5 });
  });

  test("all-or-nothing: one bad job rolls every cover back", async () => {
    const t = makeT();
    await seed(t);
    const bad = forward({ models: [
      { modelId: "mdl1", supplierId: "sup1", pricingType: "FLAT", unitCost: 40, duration: 1, jobs: [
        { projectId: "p1", quantity: 2, newOrderId: "o1", itemId: "i1" },
        { projectId: "p2", quantity: 99, newOrderId: "o2", itemId: "i2" },
      ] },
    ] });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, bad)).rejects.toThrow();
    expect(await state(t)).toMatchObject({ heads: [], items: [], qty: { "p1-l0": 5 } });
  });

  test("refuses another org and a caller without the permission", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity(asUser(OTHER)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, forward())).rejects.toThrow();
    await t.run(async (ctx) => ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "viewer", role: "viewer" }));
    await expect(t.withIdentity({ subject: "viewer", orgId: ORG }).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, forward())).rejects.toThrow();
    expect((await state(t)).heads).toEqual([]);
  });

  test("a job from another org is refused", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "px", organizationId: OTHER, projectNumber: "PX", name: "x", status: "CONFIRMED", total: 0, taxRate: 0 });
    });
    const f = forward({ models: [{ modelId: "mdl1", supplierId: "sup1", pricingType: "FLAT", unitCost: 1, duration: 1, jobs: [{ projectId: "px", quantity: 1, newOrderId: "o9", itemId: "i9" }] }] });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, f)).rejects.toThrow();
  });
});

describe("undoShortfallManyNative", () => {
  test("restores every line and removes every item and created order, newest first", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, forward());
    const covers = r.covers.map((c) => ({ orderId: c.orderId, itemId: c.itemId }));
    const u = await t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.undoShortfallManyNative, { orgId: ORG, covers, now: NOW, actor: ACTOR, auditId: "u1" });
    expect(u).toEqual({ ok: true, undone: 3 });
    expect(await state(t)).toEqual({ heads: [], items: [], qty: { "p1-l0": 5, "p1-l1": 5, "p2-l0": 5, "p2-l1": 5 } });
  });

  test("refuses (changing nothing) once a line was edited since", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.coverShortfallManyNative, forward());
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "p2-l0")).first();
      await ctx.db.patch(l!._id, { quantity: 2 });
    });
    const covers = r.covers.map((c) => ({ orderId: c.orderId, itemId: c.itemId }));
    await expect(t.withIdentity(asUser(ORG)).mutation(api.subHireShortfallManyWrites.undoShortfallManyNative, { orgId: ORG, covers, now: NOW, actor: ACTOR, auditId: "u1" })).rejects.toThrow();
    expect((await state(t)).items).toEqual(["i1", "i2", "i3"]);
  });
});
