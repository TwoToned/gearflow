// @vitest-environment node
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

/**
 * The warehouse adds INTERNAL gear only (warehouseInternalWrites.ts): never a billable line, no money, an exact
 * ids-only Undo while untouched, a Remove for an untouched Internal line.
 */
const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Pat" };
const V = "v1";

function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;

async function seed(t: T, role: string) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, liveVersionId: V, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: V, organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", dailyRate: 100, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectCategories", { id: "billable", organizationId: ORG, projectId: "p1", versionId: V, lineageId: "billable", name: "Audio", sortOrder: 0 });
    await ctx.db.insert("projectCategories", { id: "inside", organizationId: ORG, projectId: "p1", versionId: V, lineageId: "inside", name: "Rigging", sortOrder: 1, internal: true });
    for (let i = 1; i <= 12; i++) {
      await ctx.db.insert("assets", { id: `s${i}`, organizationId: ORG, modelId: "m1", assetTag: `S-${i}`, status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    }
    await ctx.db.insert("projectLineItems", {
      id: "billed", organizationId: ORG, projectId: "p1", versionId: V, lineageId: "billed", type: "EQUIPMENT", modelId: "m1", quantity: 2,
      unitPrice: 100, lineTotal: 200, categoryId: "billable", sortOrder: 0, status: "CONFIRMED", isKitChild: false, createdAt: NOW, updatedAt: NOW,
    } as never);
  });
}

const lines = (t: T) => t.run(async (ctx) => (await ctx.db.query("projectLineItems").collect()));
const line = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const add = (t: T, extra: Record<string, unknown> = {}, auditId = "aud1") =>
  t.withIdentity(asUser).mutation(api.warehouseInternalWrites.addInternalNative, {
    orgId: ORG, projectId: "p1", modelId: "m1", quantity: 3, now: NOW, actor: ACTOR, auditId, ...extra,
  });

describe("warehouse internal writes", () => {
  test("warehouse role can add an internal line", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const { id } = await add(t, { description: undefined });
    const l = await line(t, id);
    expect(l?.internal).toBe(true);
    expect(l?.modelId).toBe("m1");
    expect(l?.quantity).toBe(3);
    expect(l?.prepStatus).toBe("PENDING");
    // Default placement: the job's first Internal category.
    expect(l?.categoryId).toBe("inside");
  });

  test("warehouse role cannot place it in a billable category", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    await expect(add(t, { categoryId: "billable" })).rejects.toMatchObject({ data: { code: "INTERNAL_SECTION_MIXED" } });
    expect((await lines(t)).length).toBe(1);
  });

  test("a member without either permission is refused", async () => {
    const t = makeT();
    await seed(t, "viewer");
    await expect(add(t)).rejects.toThrow();
    expect((await lines(t)).length).toBe(1);
  });

  test("a manager (line manager, no warehouse check-out) is allowed through the other half of the gate", async () => {
    const t = makeT();
    await seed(t, "manager");
    const { id } = await add(t);
    expect((await line(t, id))?.internal).toBe(true);
  });

  test("added line holds no price and is internal", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const { id } = await add(t);
    const l = await line(t, id);
    for (const f of ["unitPrice", "lineTotal", "discount", "discountMode", "taxRate"] as const) expect(l?.[f]).toBeUndefined();
    expect(l?.internal).toBe(true);
    const custom = await add(t, { modelId: undefined, description: "Gaffer tape", quantity: 1 }, "aud2");
    const c = await line(t, custom.id);
    expect(c?.isCustomItem).toBe(true);
    expect(c?.unitPrice).toBeUndefined();
    expect(c?.internal).toBe(true);
  });

  test("undo deletes while untouched, refuses after prep", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const a = await add(t);
    await t.withIdentity(asUser).mutation(api.warehouseInternalWrites.undoAddInternalNative, { orgId: ORG, auditId: a.auditId, now: NOW, actor: ACTOR });
    expect(await line(t, a.id)).toBeNull();

    const b = await add(t, {}, "aud2");
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", b.id)).first();
      await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: b.id, ordinal: 0, status: "CONFIRMED", prepStatus: "PACKED" } as never);
      await ctx.db.patch(l!._id, { prepStatus: "PACKED" });
    });
    await expect(
      t.withIdentity(asUser).mutation(api.warehouseInternalWrites.undoAddInternalNative, { orgId: ORG, auditId: b.auditId, now: NOW, actor: ACTOR }),
    ).rejects.toMatchObject({ data: { code: "UNDO_STALE" } });
    expect(await line(t, b.id)).not.toBeNull();
  });

  test("remove refuses a billable line and a prepped internal line", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const remove = (id: string, auditId: string) =>
      t.withIdentity(asUser).mutation(api.warehouseInternalWrites.removeInternalNative, { orgId: ORG, id, now: NOW, actor: ACTOR, auditId });
    await expect(remove("billed", "r1")).rejects.toMatchObject({ data: { code: "NOT_INTERNAL" } });
    const a = await add(t);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
      await ctx.db.patch(l!._id, { prepStatus: "PACKED" });
    });
    await expect(remove(a.id, "r2")).rejects.toMatchObject({ data: { code: "LINE_IN_PROGRESS" } });
    const b = await add(t, {}, "aud3");
    await remove(b.id, "r3");
    expect(await line(t, b.id)).toBeNull();
  });

  test("quickAddAndCheckOut creates an internal line", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const res = await t.withIdentity(asUser).mutation(api.warehouseWrites.quickAddAndCheckOut, {
      orgId: ORG, projectId: "p1", modelId: "m1", now: NOW, actor: ACTOR,
    });
    const l = await line(t, res.id);
    expect(l?.internal).toBe(true);
    expect(l?.unitPrice).toBeUndefined();
    expect(l?.lineTotal).toBeUndefined();
  });

  test("scan-add of a model already billed on the job creates a separate internal line", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const res = await t.withIdentity(asUser).mutation(api.warehouseWrites.quickAddAndCheckOut, {
      orgId: ORG, projectId: "p1", modelId: "m1", quantity: 1, now: NOW, actor: ACTOR,
    });
    expect(res.id).not.toBe("billed");
    const billed = await line(t, "billed");
    expect(billed?.quantity).toBe(2);
    expect(billed?.internal).toBeUndefined();
    expect(billed?.lineTotal).toBe(200);
    expect((await line(t, res.id))?.internal).toBe(true);
    expect((await lines(t)).length).toBe(2);
  });

  test("a serial booked on an overlapping job is refused ASSET_DOUBLE_BOOKED", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    const DAY = 86_400_000;
    await t.run(async (ctx) => {
      const p1 = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", "p1")).first();
      await ctx.db.patch(p1!._id, { rentalStartDate: NOW, rentalEndDate: NOW + 3 * DAY });
      await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "P2", name: "Other", status: "CONFIRMED", isTemplate: false, liveVersionId: "v2", rentalStartDate: NOW + DAY, rentalEndDate: NOW + 2 * DAY, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
      await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", {
        id: "other", organizationId: ORG, projectId: "p2", versionId: "v2", lineageId: "other", type: "EQUIPMENT", modelId: "m1", assetId: "a1",
        quantity: 1, sortOrder: 0, status: "CONFIRMED", isKitChild: false, createdAt: NOW, updatedAt: NOW,
      } as never);
    });
    await expect(add(t, { assetId: "a1", quantity: 1 })).rejects.toMatchObject({ data: { code: "ASSET_DOUBLE_BOOKED" } });
    expect((await lines(t)).length).toBe(2);
  });

  test("a model add beyond effective stock is refused INSUFFICIENT_STOCK", async () => {
    const t = makeT();
    await seed(t, "warehouse");
    await expect(add(t, { quantity: 13 })).rejects.toMatchObject({ data: { code: "INSUFFICIENT_STOCK" } });
    expect((await lines(t)).length).toBe(1);
  });
});
