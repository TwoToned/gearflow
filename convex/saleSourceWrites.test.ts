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
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, sub = USER) => ({ subject: sub, orgId });

async function seed(t: T, opts: { role?: string; qty?: number; line?: Record<string, unknown> } = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: opts.role ?? "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "manager" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", liveVersionId: "v-p1" });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u" });
    // The pool is NET of the line: 7 on hand after a 3-unit new-stock sale.
    await ctx.db.insert("models", { id: "mic", organizationId: ORG, name: "SM58", saleStockQuantity: 7, assetType: "SERIALIZED" });
    await ctx.db.insert("models", { id: "other", organizationId: ORG, name: "Other" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mic", assetTag: "A-1", status: "AVAILABLE", isActive: true, condition: "GOOD", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "aw", organizationId: ORG, modelId: "other", assetTag: "A-W", status: "AVAILABLE", isActive: true, condition: "GOOD", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "mic", assetTag: "B-1", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("bulkAssets", { id: "bw", organizationId: ORG, modelId: "other", assetTag: "B-W", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("projectLineItems", {
      id: "sale", lineageId: "sale", versionId: "v-p1", organizationId: ORG, projectId: "p1", type: "SALE", saleMode: "NEW_STOCK", modelId: "mic",
      description: "SM58", quantity: opts.qty ?? 3, unitPrice: 100, pricingType: "FLAT", duration: 1, lineTotal: 300, status: "CONFIRMED", isKitChild: false, ...opts.line,
    } as never);
  });
}

const line = (t: T) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sale")).first());
const model = (t: T) => t.run(async (ctx) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", "mic")).first());
const asset = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const bulk = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const sw = (t: T, choice: Record<string, unknown>, over: Record<string, unknown> = {}, orgId = ORG, sub = USER) =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.saleSourceWrites.setSaleSourceNative, {
    id: "sale", orgId, to: "FROM_RENTAL_STOCK", ...choice, actor: { userId: sub, userName: "Al" }, auditId: "au1", now: NOW, ...over,
  });
const undo = (t: T, sub = USER, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.saleSourceWrites.undoSaleSourceNative, {
    id: "sale", orgId: ORG, forwardAuditId: "au1", actor: { userId: sub, userName: "Al" }, auditId: "au2", now: NOW + 1, ...over,
  });

describe("setSaleSourceNative", () => {
  test("new stock -> a serialised fleet unit: the pool takes the quantity back, the unit is sold, the line moves", async () => {
    const t = makeT();
    await seed(t, { qty: 1 });
    await sw(t, { assetId: "a1" });
    expect(await line(t)).toMatchObject({ saleMode: "FROM_RENTAL_STOCK", assetId: "a1", unitPrice: 100, lineTotal: 300 });
    expect((await asset(t, "a1"))?.status).toBe("SOLD");
    expect((await model(t))?.saleStockQuantity).toBe(8);
  });

  test("new stock -> a bulk row: the bulk total drops by the quantity", async () => {
    const t = makeT();
    await seed(t);
    await sw(t, { bulkAssetId: "b1" });
    expect(await line(t)).toMatchObject({ saleMode: "FROM_RENTAL_STOCK", bulkAssetId: "b1" });
    expect((await bulk(t, "b1"))?.totalQuantity).toBe(17);
    expect((await model(t))?.saleStockQuantity).toBe(10);
  });

  test("refuses a prepped line, a wrong-model unit, a serialised quantity above 1, no choice, both choices, a switched line", async () => {
    const picked = makeT();
    await seed(picked, { line: { salePickedAt: NOW } });
    await expect(sw(picked, { bulkAssetId: "b1" })).rejects.toThrow(/already been picked or prepped/);
    const out = makeT();
    await seed(out, { line: { status: "CHECKED_OUT" } });
    await expect(sw(out, { bulkAssetId: "b1" })).rejects.toThrow(/already been picked or prepped/);
    const t = makeT();
    await seed(t);
    await expect(sw(t, { bulkAssetId: "bw" })).rejects.toThrow(/not the same model/);
    await expect(sw(t, { assetId: "aw" })).rejects.toThrow(/not the same model/);
    await expect(sw(t, { assetId: "a1" })).rejects.toThrow(/one at a time/);
    await expect(sw(t, {})).rejects.toThrow(/Choose the unit/);
    await expect(sw(t, { assetId: "a1", bulkAssetId: "b1" })).rejects.toThrow(/Choose the unit/);
    expect((await line(t))?.saleMode).toBe("NEW_STOCK");
    expect((await model(t))?.saleStockQuantity).toBe(7);
    await sw(t, { bulkAssetId: "b1" });
    await expect(sw(t, { bulkAssetId: "b1" }, { auditId: "au9" })).rejects.toThrow(/not taking stock from the new-stock pool/);
  });

  test("refuses another org, a viewer, and a line that is not a sale", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(sw(t, { bulkAssetId: "b1" }, {}, OTHER)).rejects.toThrow(/organization mismatch/);
    const viewer = makeT();
    await seed(viewer, { role: "viewer" });
    await expect(sw(viewer, { bulkAssetId: "b1" })).rejects.toThrow();
    const gear = makeT();
    await seed(gear, { line: { type: "EQUIPMENT" } });
    await expect(sw(gear, { bulkAssetId: "b1" })).rejects.toThrow(/Only a sale line/);
  });
});

describe("undoSaleSourceNative", () => {
  test("puts the line, the unit and the pool back exactly; a second Undo is refused", async () => {
    const t = makeT();
    await seed(t, { qty: 1 });
    await sw(t, { assetId: "a1" });
    await undo(t);
    const l = await line(t);
    expect(l?.saleMode).toBe("NEW_STOCK");
    expect(l?.assetId).toBeUndefined();
    expect((await asset(t, "a1"))?.status).toBe("AVAILABLE");
    expect((await model(t))?.saleStockQuantity).toBe(7);
    await expect(undo(t, USER, { auditId: "au3" })).rejects.toThrow(/already undone/i);
  });

  test("a bulk switch is reversed with the quantity that actually left the fleet", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const b = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).first();
      await ctx.db.patch(b!._id, { availableQuantity: 18 }); // 2 are out on another job: the floor clamps nothing at 3
    });
    await sw(t, { bulkAssetId: "b1" });
    expect((await bulk(t, "b1"))?.totalQuantity).toBe(17);
    await undo(t);
    expect((await bulk(t, "b1"))?.totalQuantity).toBe(20);
    expect((await model(t))?.saleStockQuantity).toBe(7);
  });

  test("refuses after a later edit, another author, a prepped line, a consumed pool and a re-sold unit, changing nothing", async () => {
    const t = makeT();
    await seed(t, { qty: 1 });
    await sw(t, { assetId: "a1" });
    await expect(undo(t, "user_2")).rejects.toThrow(/Only the person/);

    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sale")).first();
      await ctx.db.patch(l!._id, { salePickedAt: NOW });
    });
    await expect(undo(t)).rejects.toThrow(/already been picked or prepped/);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sale")).first();
      await ctx.db.patch(l!._id, { salePickedAt: undefined, quantity: 2 });
    });
    await expect(undo(t)).rejects.toThrow(/changed since/);
    await t.run(async (ctx) => {
      const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "sale")).first();
      await ctx.db.patch(l!._id, { quantity: 1 });
      const m = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", "mic")).first();
      await ctx.db.patch(m!._id, { saleStockQuantity: 0 });
    });
    await expect(undo(t)).rejects.toThrow(/pool no longer has/);
    await t.run(async (ctx) => {
      const m = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", "mic")).first();
      await ctx.db.patch(m!._id, { saleStockQuantity: 8 });
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).first();
      await ctx.db.patch(a!._id, { status: "AVAILABLE" });
    });
    await expect(undo(t)).rejects.toThrow(/no longer marked sold/);
    expect((await line(t))?.saleMode).toBe("FROM_RENTAL_STOCK");
    expect((await model(t))?.saleStockQuantity).toBe(8);
  });

  test("refuses a forward row from another org's line", async () => {
    const t = makeT();
    await seed(t);
    await sw(t, { bulkAssetId: "b1" });
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "manager" });
    });
    await expect(t.withIdentity(asUser(OTHER)).mutation(api.saleSourceWrites.undoSaleSourceNative, {
      id: "sale", orgId: OTHER, forwardAuditId: "au1", actor: { userId: USER, userName: "Al" }, auditId: "x", now: NOW,
    })).rejects.toThrow();
  });
});
