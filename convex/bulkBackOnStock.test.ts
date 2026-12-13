// @vitest-environment node
//
// `bulkAssetsWrites.markFoundNative` / `markRepairedNative`: missing or damaged bulk stock (a job
// return, bulkOffStock.ts) goes back on the total AND the shelf, audited with the exact-Undo snapshot that the existing
// `undoUpdateNative` reverses (ids only).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "admin" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
async function seed(t: T, missing: number, org = ORG, damaged = 0) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("models", { id: "mdl1", organizationId: org, name: "Mic belt" });
    await ctx.db.insert("bulkAssets", {
      id: "bk1", organizationId: org, modelId: "mdl1", assetTag: "BELT", isActive: true, status: "ACTIVE",
      totalQuantity: 19, availableQuantity: 19, ...(missing ? { missingQuantity: missing } : {}), ...(damaged ? { damagedQuantity: damaged } : {}),
    });
  });
}
const bulk = (t: T) => t.run(async (ctx) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "bk1")).first());
const found = (t: T, quantity: number, auditId = "a1") =>
  t.withIdentity(asUser).mutation(api.bulkAssetsWrites.markFoundNative, { id: "bk1", orgId: ORG, quantity, now: NOW, actor, auditId });

describe("bulkAssetsWrites.markFoundNative", () => {
  test("puts the found units back on the total and the shelf", async () => {
    const t = makeT(); await seed(t, 2);
    const r = await found(t, 1);
    expect(r.undoable).toBe(true);
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.availableQuantity).toBe(20);
    expect(b?.missingQuantity).toBe(1);
  });

  test("its Undo is the existing undoUpdateNative, restoring exactly", async () => {
    const t = makeT(); await seed(t, 1);
    await found(t, 1);
    expect((await bulk(t))?.missingQuantity ?? 0).toBe(0);
    await t.withIdentity(asUser).mutation(api.bulkAssetsWrites.undoUpdateNative, { id: "bk1", orgId: ORG, auditId: "a1", now: NOW + 1, actor });
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(19);
    expect(b?.availableQuantity).toBe(19);
    expect(b?.missingQuantity).toBe(1);
  });

  test("refuses more than is missing, and a non-whole count", async () => {
    const t = makeT(); await seed(t, 1);
    await expect(found(t, 2)).rejects.toThrow(/missing/i);
    await expect(found(t, 0.5, "a2")).rejects.toThrow();
    expect((await bulk(t))?.missingQuantity).toBe(1);
  });

  test("a bulk asset of another org is not found", async () => {
    const t = makeT(); await seed(t, 1, "org_2");
    await expect(found(t, 1)).rejects.toThrow(/not found/i);
  });
});

const repaired = (t: T, quantity: number, auditId = "r1") =>
  t.withIdentity(asUser).mutation(api.bulkAssetsWrites.markRepairedNative, { id: "bk1", orgId: ORG, quantity, now: NOW, actor, auditId });

describe("bulkAssetsWrites.markRepairedNative", () => {
  test("puts repaired units back on the total and the shelf, leaving missing alone", async () => {
    const t = makeT(); await seed(t, 1, ORG, 3);
    const r = await repaired(t, 2);
    expect(r.undoable).toBe(true);
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(21);
    expect(b?.availableQuantity).toBe(21);
    expect(b?.damagedQuantity).toBe(1);
    expect(b?.missingQuantity).toBe(1);
  });

  test("its Undo is the existing undoUpdateNative, restoring exactly", async () => {
    const t = makeT(); await seed(t, 0, ORG, 2);
    await repaired(t, 2);
    expect((await bulk(t))?.damagedQuantity ?? 0).toBe(0);
    await t.withIdentity(asUser).mutation(api.bulkAssetsWrites.undoUpdateNative, { id: "bk1", orgId: ORG, auditId: "r1", now: NOW + 1, actor });
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(19);
    expect(b?.availableQuantity).toBe(19);
    expect(b?.damagedQuantity).toBe(2);
  });

  test("refuses more than is damaged", async () => {
    const t = makeT(); await seed(t, 5, ORG, 1);
    await expect(repaired(t, 2)).rejects.toThrow(/damaged/i);
    expect((await bulk(t))?.damagedQuantity).toBe(1);
  });
});
