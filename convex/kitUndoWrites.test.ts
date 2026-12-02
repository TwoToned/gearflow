// @vitest-environment node
//
// BK-A: exact Undos for kit Retire, Reinstate and Remove-from-kit. Ids only; each reads its own forward audit row.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_2";
const asUser = { subject: "user_1", orgId: ORG };
const asOther = { subject: "user_2", orgId: ORG };
const ACTOR = { userId: "user_1", userName: "Alice" };
const NOW = 1_800_000_000_000;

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
    await ctx.db.insert("members", { id: "mv", organizationId: ORG, userId: "user_v", role: "viewer" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "K-1", name: "Cables", status: "AVAILABLE", isActive: true });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mdl", assetTag: "A-1", status: "AVAILABLE", isActive: true, kitId: "k1" });
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "mdl", assetTag: "A-2", status: "AVAILABLE", isActive: true, kitId: "k1" });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", position: "Top", addedById: "user_1", addedAt: 1 });
    await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: "user_1", addedAt: 1 });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "bm", assetTag: "B-1", totalQuantity: 10, availableQuantity: 6, status: "ACTIVE", isActive: true });
    await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 4, addedById: "user_1", addedAt: 1 });
  });
}
const W = (t: T, who = asUser) => t.withIdentity(who);
const retire = (t: T, auditId = "r1") => W(t).mutation(api.kitWrites.archiveNative, { id: "k1", orgId: ORG, actor: ACTOR, auditId, now: NOW });
const undoRetire = (t: T, auditId = "r1", who = asUser) => W(t, who).mutation(api.kitUndoWrites.undoArchiveNative, { id: "k1", orgId: ORG, auditId, now: NOW + 1, actor: ACTOR });
const removeAsset = (t: T, assetId = "a1", auditId = "x1") => W(t).mutation(api.kitWrites.removeSerializedItemNative, { orgId: ORG, kitId: "k1", assetId, actor: ACTOR, auditId, now: NOW });
const removeBulk = (t: T, auditId = "x2") => W(t).mutation(api.kitWrites.removeBulkItemNative, { orgId: ORG, kitId: "k1", bulkItemId: "kb1", actor: ACTOR, auditId, now: NOW });
const undoRemove = (t: T, auditId: string, who = asUser) => W(t, who).mutation(api.kitUndoWrites.undoRemoveNative, { orgId: ORG, kitId: "k1", auditId, now: NOW + 1, actor: ACTOR });

const state = (t: T) =>
  t.run(async (ctx) => ({
    kit: await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "k1")).first(),
    a1: await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).first(),
    members: (await ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", "k1")).collect()).map((m) => m.id).sort(),
    bulk: (await ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", "k1")).collect()).map((m) => m.id),
    avail: (await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).first())!.availableQuantity,
  }));

describe("Retire kit Undo", () => {
  test("puts the kit and every released member back exactly, once", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    let s = await state(t);
    expect(s).toMatchObject({ members: [], bulk: [], avail: 10 });
    expect(s.kit).toMatchObject({ status: "RETIRED", isActive: false });
    expect(s.a1!.kitId).toBeUndefined();

    expect(await undoRetire(t)).toEqual({ id: "k1", restored: 3 });
    s = await state(t);
    expect(s).toMatchObject({ members: ["ks1", "ks2"], bulk: ["kb1"], avail: 6 });
    expect(s.kit).toMatchObject({ status: "AVAILABLE", isActive: true });
    expect(s.a1).toMatchObject({ kitId: "k1", status: "AVAILABLE" });
    await expect(undoRetire(t)).rejects.toThrow(/already undone/);
  });

  test("refuses, changing nothing, when someone else's write moved a member on", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    // the released unit went into another kit in the meantime
    await t.run(async (ctx) => {
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).first();
      await ctx.db.patch(a!._id, { kitId: "k2", updatedAt: NOW + 50 });
    });
    await expect(undoRetire(t)).rejects.toThrow(/kept as it is/);
    expect((await state(t)).kit).toMatchObject({ status: "RETIRED" });
    expect((await state(t)).members).toEqual([]);
  });

  test("refuses once the released bulk stock was used (the whole Undo rolls back)", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    await t.run(async (ctx) => {
      const b = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).first();
      await ctx.db.patch(b!._id, { availableQuantity: 2 });
    });
    await expect(undoRetire(t)).rejects.toThrow(/Insufficient stock/);
    expect((await state(t)).kit).toMatchObject({ status: "RETIRED" });
    expect((await state(t)).members).toEqual([]);
  });

  test("author only, and nobody outside the org", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    await expect(undoRetire(t, "r1", asOther)).rejects.toThrow(/Only the person/);
    await expect(W(t, { subject: "user_9", orgId: OTHER }).mutation(api.kitUndoWrites.undoArchiveNative, { id: "k1", orgId: OTHER, auditId: "r1", now: NOW + 1, actor: ACTOR })).rejects.toThrow();
    expect((await state(t)).kit).toMatchObject({ status: "RETIRED" });
  });

  test("refuses once the kit was edited after the retire", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    await t.run(async (ctx) => {
      const k = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "k1")).first();
      await ctx.db.patch(k!._id, { updatedAt: NOW + 99 });
    });
    await expect(undoRetire(t)).rejects.toThrow(/kept as it is/);
  });
});

describe("Remove from kit Undo", () => {
  test("a removed asset goes back in with its position; once only", async () => {
    const t = makeT();
    await seed(t);
    await removeAsset(t);
    expect((await state(t)).members).toEqual(["ks2"]);
    expect(await undoRemove(t, "x1")).toEqual({ id: "k1", restored: 1 });
    const s = await state(t);
    expect(s.members).toEqual(["ks1", "ks2"]);
    expect(s.a1).toMatchObject({ kitId: "k1" });
    const m = await t.run((ctx) => ctx.db.query("kitSerializedItems").withIndex("by_cuid", (q) => q.eq("id", "ks1")).first());
    expect(m).toMatchObject({ position: "Top", assetId: "a1" });
    await expect(undoRemove(t, "x1")).rejects.toThrow(/already undone/);
  });

  test("a removed bulk row goes back and the stock is taken again; refused if the stock went", async () => {
    const t = makeT();
    await seed(t);
    await removeBulk(t);
    expect(await state(t)).toMatchObject({ bulk: [], avail: 10 });
    await undoRemove(t, "x2");
    expect(await state(t)).toMatchObject({ bulk: ["kb1"], avail: 6 });

    const t2 = makeT();
    await seed(t2);
    await removeBulk(t2);
    await t2.run(async (ctx) => {
      const b = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).first();
      await ctx.db.patch(b!._id, { availableQuantity: 1 });
    });
    await expect(undoRemove(t2, "x2")).rejects.toThrow(/Insufficient stock/);
    expect((await state(t2)).bulk).toEqual([]);
  });

  test("refused when the asset moved on, for another user, and for a non-remove audit id", async () => {
    const t = makeT();
    await seed(t);
    await removeAsset(t);
    await expect(undoRemove(t, "x1", asOther)).rejects.toThrow(/Only the person/);
    await t.run(async (ctx) => {
      const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).first();
      await ctx.db.patch(a!._id, { status: "IN_MAINTENANCE", updatedAt: NOW + 5 });
    });
    await expect(undoRemove(t, "x1")).rejects.toThrow(/kept as it is/);
    await retire(t, "r9");
    await expect(undoRemove(t, "r9")).rejects.toThrow(/not found/);
  });
});

describe("Reinstate", () => {
  test("a retired kit comes back available and active; its Undo retires it again, exactly", async () => {
    const t = makeT();
    await seed(t);
    await retire(t);
    const r = await W(t).mutation(api.kitUndoWrites.reinstateNative, { orgId: ORG, id: "k1", auditId: "ri1", now: NOW + 2, actor: ACTOR });
    expect(r).toEqual({ id: "k1", changed: true });
    expect((await state(t)).kit).toMatchObject({ status: "AVAILABLE", isActive: true });
    await W(t).mutation(api.kitUndoWrites.undoReinstateNative, { orgId: ORG, id: "k1", auditId: "ri1", now: NOW + 3, actor: ACTOR });
    expect((await state(t)).kit).toMatchObject({ status: "RETIRED", isActive: false });
  });

  test("only a retired kit can be reinstated; a viewer cannot; the Undo refuses after a later edit", async () => {
    const t = makeT();
    await seed(t);
    await expect(W(t).mutation(api.kitUndoWrites.reinstateNative, { orgId: ORG, id: "k1", auditId: "ri0", now: NOW, actor: ACTOR })).rejects.toThrow(/not retired/);
    await retire(t);
    await expect(W(t, { subject: "user_v", orgId: ORG }).mutation(api.kitUndoWrites.reinstateNative, { orgId: ORG, id: "k1", auditId: "ri2", now: NOW, actor: ACTOR })).rejects.toThrow(/insufficient permissions/i);
    await W(t).mutation(api.kitUndoWrites.reinstateNative, { orgId: ORG, id: "k1", auditId: "ri3", now: NOW + 2, actor: ACTOR });
    await t.run(async (ctx) => {
      const k = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "k1")).first();
      await ctx.db.patch(k!._id, { status: "IN_MAINTENANCE" });
    });
    await expect(W(t).mutation(api.kitUndoWrites.undoReinstateNative, { orgId: ORG, id: "k1", auditId: "ri3", now: NOW + 3, actor: ACTOR })).rejects.toThrow(/changed since/);
  });
});
