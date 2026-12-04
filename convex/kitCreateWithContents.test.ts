// @vitest-environment node
//
// `kitWrites.createWithContentsNative` (UX forms, the kit sheet's Contents section): the kit and its members in ONE
// all-or-nothing write with ONE exact Undo (`undoCreateNative`, extended, not forked).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
type Who = Parameters<T["withIdentity"]>[0];
const ORG = "org_1";
const asUser = { subject: "user_1", orgId: ORG };
const ACTOR = { userId: "user_1", userName: "Alice" };
const NOW = Date.now();

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "owner" });
    await ctx.db.insert("members", { id: "m3", organizationId: ORG, userId: "viewer", role: "viewer" });
    await ctx.db.insert("locations", { id: "wh", organizationId: ORG, name: "WH" });
    await ctx.db.insert("locations", { id: "van", organizationId: ORG, name: "Van" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m", assetTag: "A-1", status: "AVAILABLE", isActive: true, locationId: "van", updatedAt: 5 });
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m", assetTag: "A-2", status: "AVAILABLE", isActive: true, updatedAt: 5 });
    await ctx.db.insert("assets", { id: "a3", organizationId: "org_2", modelId: "m", assetTag: "A-3", status: "AVAILABLE", isActive: true, updatedAt: 5 });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "m", assetTag: "B-1", totalQuantity: 10, availableQuantity: 10, isActive: true });
  });
}

const args = (over: Record<string, unknown> = {}) => ({
  id: "new1", organizationId: ORG, assetTag: "K-NEW", name: "New kit", locationId: "wh", createdAt: NOW, updatedAt: NOW, actor: ACTOR, auditId: "c1",
  serialized: [{ assetId: "a1" }, { assetId: "a2", position: "top" }], bulk: [{ bulkAssetId: "b1", quantity: 3 }], ...over,
});
const create = (t: T, over: Record<string, unknown> = {}, who: Who = asUser) =>
  t.withIdentity(who).mutation(api.kitWrites.createWithContentsNative, args(over) as never);
const undo = (t: T, who: Who = asUser) =>
  t.withIdentity(who).mutation(api.kitWrites.undoCreateNative, { orgId: ORG, id: "new1", auditId: "c1", now: NOW + 1, actor: ACTOR });
const asset = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first())!);
const bulk = (t: T) => t.run(async (ctx) => (await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).first())!);
const kitExists = (t: T) => t.run(async (ctx) => (await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "new1")).first()) != null);
const memberRows = (t: T) =>
  t.run(async (ctx) => (await ctx.db.query("kitSerializedItems").collect()).length + (await ctx.db.query("kitBulkItems").collect()).length);

describe("kitWrites.createWithContentsNative", () => {
  test("creates the kit and every member in one write; assets follow the kit, stock is held", async () => {
    const t = makeT();
    await seed(t);
    expect(await create(t)).toEqual({ id: "new1" });
    expect(await kitExists(t)).toBe(true);
    expect(await memberRows(t)).toBe(3);
    expect((await asset(t, "a1")).kitId).toBe("new1");
    expect((await asset(t, "a1")).locationId).toBe("wh");
    expect((await bulk(t)).availableQuantity).toBe(7);
  });

  test("is all-or-nothing: one bad member rolls the whole thing back", async () => {
    const t = makeT();
    await seed(t);
    await expect(create(t, { bulk: [{ bulkAssetId: "b1", quantity: 99 }] })).rejects.toThrow(/Insufficient stock/);
    expect(await kitExists(t)).toBe(false);
    expect((await asset(t, "a1")).kitId).toBeUndefined();
    await expect(create(t, { serialized: [{ assetId: "a3" }] })).rejects.toThrow(/Asset not found/);
    expect(await kitExists(t)).toBe(false);
  });

  test("refuses a duplicate member, an over-large list, a viewer and another org", async () => {
    const t = makeT();
    await seed(t);
    await expect(create(t, { serialized: [{ assetId: "a1" }, { assetId: "a1" }] })).rejects.toThrow(/listed twice/);
    await expect(create(t, { serialized: Array.from({ length: 101 }, (_, i) => ({ assetId: `x${i}` })) })).rejects.toThrow(/at most 100/);
    await expect(create(t, {}, { subject: "viewer", orgId: ORG })).rejects.toThrow(/permission/i);
    await expect(create(t, {}, { subject: "user_1", orgId: "org_2" })).rejects.toThrow();
    expect(await kitExists(t)).toBe(false);
  });

  test("Undo removes the kit and exactly its members: assets return to where they were, stock to the shelf", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await expect(undo(t, { subject: "user_2", orgId: ORG })).rejects.toThrow(/Only the person/);
    await undo(t);
    expect(await kitExists(t)).toBe(false);
    expect(await memberRows(t)).toBe(0);
    const a1 = await asset(t, "a1");
    expect(a1.kitId).toBeUndefined();
    expect(a1.locationId).toBe("van");
    expect((await asset(t, "a2")).locationId).toBeUndefined();
    expect((await bulk(t)).availableQuantity).toBe(10);
    await expect(undo(t)).rejects.toThrow();
  });

  test("Undo refuses, changing nothing, once a member moved on or another was added", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await t.run(async (ctx) => {
      const a = (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).first())!;
      await ctx.db.patch(a._id, { status: "IN_MAINTENANCE", updatedAt: NOW + 5 });
    });
    await expect(undo(t)).rejects.toThrow(/contents changed since/);
    expect(await kitExists(t)).toBe(true);
    expect(await memberRows(t)).toBe(3);

    const t2 = makeT();
    await seed(t2);
    await create(t2);
    await t2.run(async (ctx) => {
      await ctx.db.insert("kitBulkItems", { id: "late", organizationId: ORG, kitId: "new1", bulkAssetId: "b1", quantity: 1, addedById: "u" });
    });
    await expect(undo(t2)).rejects.toThrow(/members, jobs, photos, checks or history/);
    expect(await kitExists(t2)).toBe(true);
  });

  test("Undo refuses when a bulk member's quantity changed", async () => {
    const t = makeT();
    await seed(t);
    await create(t);
    await t.run(async (ctx) => {
      const r = (await ctx.db.query("kitBulkItems").collect())[0];
      await ctx.db.patch(r._id, { quantity: 5 });
    });
    await expect(undo(t)).rejects.toThrow(/contents changed since/);
    expect((await bulk(t)).availableQuantity).toBe(7);
  });
});
