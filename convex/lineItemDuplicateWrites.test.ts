// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { duplicateRefusal } from "./lineItemDuplicateWrites";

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

async function seed(t: T, lineExtra: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: "manager" });
    await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "mod1", organizationId: ORG, name: "Par", assetType: "SERIALIZED" } as never);
    for (let i = 0; i < 6; i++) await ctx.db.insert("assets", { id: `a${i}`, organizationId: ORG, modelId: "mod1", assetTag: `A-${i}`, status: "AVAILABLE", isActive: true });
    await ctx.db.insert("projectLineItems", {
      versionId: "v-p1", lineageId: "src", id: "src", organizationId: ORG, projectId: "p1", description: "Par", status: "CONFIRMED", type: "EQUIPMENT",
      isKitChild: false, modelId: "mod1", quantity: 2, unitPrice: 50, pricingType: "PER_DAY", duration: 1, lineTotal: 100, notes: "n", sortOrder: 0, ...lineExtra,
    } as never);
  });
}
const dup = (t: T, orgId = ORG, sub = USER, id = "src", auditId = "dup1") =>
  t.withIdentity(asUser(orgId, sub)).mutation(api.lineItemDuplicateWrites.duplicateLineNative, {
    orgId, id, newId: "copy", auditId, actor: { userId: sub, userName: "A" }, now: NOW,
  });
const undo = (t: T, sub = USER) =>
  t.withIdentity(asUser(ORG, sub)).mutation(api.lineItemDuplicateWrites.undoDuplicateLineNative, {
    orgId: ORG, id: "copy", auditId: "dup1", actor: { userId: sub, userName: "A" }, now: NOW + 5,
  });
const line = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first());

describe("lineItemDuplicateWrites", () => {
  test("copies the inputs, starts fresh on the server-owned fields", async () => {
    const t = makeT();
    await seed(t, { excludeFromRoi: true, checkedOutQuantity: 0 });
    const res = await dup(t);
    expect(res).toEqual({ id: "copy", auditId: "dup1" });
    const copy = await line(t, "copy");
    expect(copy).toMatchObject({ modelId: "mod1", quantity: 2, unitPrice: 50, lineTotal: 100, notes: "n", status: "CONFIRMED" });
    expect(copy?.excludeFromRoi).toBeUndefined();
    expect(copy?.lineageId).toBe("copy");
    expect(await line(t, "src")).not.toBeNull();
  });

  test("refuses kit members, serial-assigned, sale, custom and cross-org lines", async () => {
    const mk = (extra: Record<string, unknown>) => ({ modelId: "m", type: "EQUIPMENT", ...extra }) as never;
    expect(duplicateRefusal(mk({ isKitChild: true }))).toMatch(/copied with its parent/);
    expect(duplicateRefusal(mk({ assetId: "a" }))).toMatch(/book it twice/);
    expect(duplicateRefusal(mk({ type: "SALE" }))).toMatch(/draws on stock/);
    expect(duplicateRefusal(mk({ modelId: undefined, isCustomItem: true }))).toMatch(/catalog/);
    expect(duplicateRefusal(mk({ subHireId: "s" }))).toMatch(/sub-hire/);
    expect(duplicateRefusal(mk({}))).toBeNull();
    const t = makeT();
    await seed(t, { assetId: "asset1" });
    await expect(dup(t)).rejects.toThrow(/book it twice/);
    await expect(dup(t, OTHER)).rejects.toThrow();
  });

  test("Undo removes an untouched copy, once, author only", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await expect(undo(t, "user_2")).rejects.toThrow(/person who made/);
    expect(await line(t, "copy")).not.toBeNull();
    const res = await undo(t);
    expect(res.removed).toBe("copy");
    expect(await line(t, "copy")).toBeNull();
    expect(await line(t, "src")).not.toBeNull();
    await expect(undo(t)).rejects.toThrow(/already undone/);
  });

  test("Undo refuses once the copy was edited, prepped or has units", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await t.run(async (ctx) => { const c = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "copy")).first(); await ctx.db.patch(c!._id, { unitPrice: 75 }); });
    await expect(undo(t)).rejects.toThrow(/changed since/);
    expect(await line(t, "copy")).not.toBeNull();
    // restore the price; a unit row still blocks
    await t.run(async (ctx) => {
      const c = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "copy")).first();
      await ctx.db.patch(c!._id, { unitPrice: 50 });
      await ctx.db.insert("projectLineItemUnits", { id: "cu", organizationId: ORG, lineItemId: "copy", ordinal: 0 } as never);
    });
    await expect(undo(t)).rejects.toThrow(/changed since/);
  });

  test("a caller-minted audit id that is taken is refused", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await t.run(async (ctx) => { const c = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "copy")).first(); await ctx.db.delete(c!._id); });
    await expect(dup(t)).rejects.toThrow(/audit id/i);
  });
});
