// @vitest-environment node
// BK-A: Duplicate model copies the accessory plan and the checks (the sheet's `fields` too), and the
// exact Undo removes the copy's children only while they are exactly as copied.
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
const NOW = 1_700_000_000_000;
type Who = { userId: string; userName: string };
const OWNER: Who = { userId: "user_1", userName: "Alice" };
const idOf = (w: Who, orgId = ORG) => ({ subject: w.userId, orgId });

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m-1", organizationId: ORG, userId: OWNER.userId, role: "owner" });
    await ctx.db.insert("models", { id: "src", organizationId: ORG, name: "MAC Aura", dailyRate: 85, isActive: true, assetType: "SERIALIZED", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("bulkAssets", { id: "bx", organizationId: ORG, modelId: "other", assetTag: "BX", totalQuantity: 9, availableQuantity: 9, status: "ACTIVE", isActive: true } as never);
    await ctx.db.insert("modelBulkAccessories", { id: "ma1", organizationId: ORG, modelId: "src", bulkAssetId: "bx", quantity: 2, inclusion: "OPTIONAL", sortOrder: 1, addedById: "u" } as never);
    await ctx.db.insert("modelCustomAccessories", { id: "mc1", organizationId: ORG, modelId: "src", name: "Safety cable", quantity: 1, addedById: "u" } as never);
    await ctx.db.insert("modelCheckItems", { id: "mk1", organizationId: ORG, modelId: "src", checkItemId: "ci1", sortOrder: 0, createdAt: NOW } as never);
    // another org's row carrying the same model id must never be copied
    await ctx.db.insert("modelCheckItems", { id: "mk-x", organizationId: OTHER, modelId: "src", checkItemId: "ci9", createdAt: NOW } as never);
  });
}
const dup = (t: T, extra: Record<string, unknown> = {}) =>
  t.withIdentity(idOf(OWNER)).mutation(api.modelWrites.duplicateNative, { sourceId: "src", id: "cpy", orgId: ORG, now: NOW + 1, actor: OWNER, auditId: "a1", ...extra });
const undo = (t: T) =>
  t.withIdentity(idOf(OWNER)).mutation(api.modelWrites.undoDuplicateNative, { id: "cpy", orgId: ORG, auditId: "a1", now: NOW + 2, actor: OWNER });
const getModel = (t: T, id = "cpy") => t.run((ctx) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).first());
type Table = "modelBulkAccessories" | "modelCustomAccessories" | "modelCheckItems";
const kids = (t: T, table: Table, modelId = "cpy") => t.run((ctx) => ctx.db.query(table).withIndex("by_modelId", (q) => q.eq("modelId", modelId)).collect());
const expectKept = async (t: T) => {
  await expect(undo(t)).rejects.toThrow(/kept/);
  expect(await getModel(t)).not.toBeNull();
};

describe("duplicateNative copies the accessory plan and the checks", () => {
  test("copies bulk + custom accessories and checks into the same org; the source keeps its own", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    expect(await kids(t, "modelBulkAccessories")).toMatchObject([{ bulkAssetId: "bx", quantity: 2, inclusion: "OPTIONAL", organizationId: ORG }]);
    expect(await kids(t, "modelCustomAccessories")).toMatchObject([{ name: "Safety cable", quantity: 1 }]);
    expect(await kids(t, "modelCheckItems")).toMatchObject([{ checkItemId: "ci1", organizationId: ORG }]);
    expect(await kids(t, "modelCheckItems", "src")).toHaveLength(2); // untouched (one is the other org's)
  });

  test("the sheet's edited fields are validated and used; a bad one is refused and nothing is written", async () => {
    const t = makeT();
    await seed(t);
    await dup(t, { fields: { name: "Aura XB", dailyRate: 120 } });
    expect(await getModel(t)).toMatchObject({ name: "Aura XB", dailyRate: 120, isActive: true });
    await expect(dup(t, { id: "c2", auditId: "a2", fields: { name: "" } })).rejects.toThrow(/Name is required/);
    await expect(dup(t, { id: "c3", auditId: "a3", fields: { name: "X", dailyRate: -1 } })).rejects.toThrow(/zero or positive/);
    expect(await getModel(t, "c2")).toBeNull();
    expect(await kids(t, "modelCheckItems", "c2")).toHaveLength(0);
  });

  test("a category from another org is refused", async () => {
    const t = makeT();
    await seed(t);
    await t.run((ctx) => ctx.db.insert("categories", { id: "cat-x", organizationId: OTHER, name: "Theirs" } as never));
    await expect(dup(t, { fields: { name: "X", categoryId: "cat-x" } })).rejects.toThrow();
    expect(await getModel(t)).toBeNull();
  });
});

describe("undoDuplicateNative and the copy's children", () => {
  test("removes the copy AND its children, and leaves the source's", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await undo(t);
    expect(await getModel(t)).toBeNull();
    for (const table of ["modelBulkAccessories", "modelCustomAccessories", "modelCheckItems"] as const) expect(await kids(t, table)).toHaveLength(0);
    expect(await kids(t, "modelBulkAccessories", "src")).toHaveLength(1);
  });

  test("refuses, changing nothing, once an accessory was added to the copy", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await t.run((ctx) => ctx.db.insert("modelCustomAccessories", { id: "late", organizationId: ORG, modelId: "cpy", name: "Added later", quantity: 1, addedById: "u" } as never));
    await expectKept(t);
    expect(await kids(t, "modelCheckItems")).toHaveLength(1);
  });

  test("refuses once a copied accessory was edited", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await t.run(async (ctx) => {
      const a = await ctx.db.query("modelBulkAccessories").withIndex("by_modelId", (q) => q.eq("modelId", "cpy")).first();
      await ctx.db.patch(a!._id, { quantity: 5 });
    });
    await expectKept(t);
    expect(await kids(t, "modelBulkAccessories")).toHaveLength(1);
  });

  test("refuses once a copied check was removed", async () => {
    const t = makeT();
    await seed(t);
    await dup(t);
    await t.run(async (ctx) => {
      const c = await ctx.db.query("modelCheckItems").withIndex("by_modelId", (q) => q.eq("modelId", "cpy")).first();
      await ctx.db.delete(c!._id);
    });
    await expectKept(t);
  });
});
