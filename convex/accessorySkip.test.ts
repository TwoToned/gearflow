// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { nextAccessoryPlan } from "./lineItemWrites";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, subject = USER) => ({ subject, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

async function seed(t: ReturnType<typeof makeT>, role = "member", lineExtra: Record<string, unknown> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("projects", { liveVersionId: "v-p1", id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", assetType: "SERIALIZED" });
    await ctx.db.insert("bulkAssets", { id: "ba-def", organizationId: ORG, modelId: "m1", assetTag: "BA-DEF", isActive: true });
    await ctx.db.insert("modelBulkAccessories", { id: "mba-def", organizationId: ORG, modelId: "m1", bulkAssetId: "ba-def", quantity: 2, addedById: USER });
    await ctx.db.insert("projectLineItems", {
      versionId: "v-p1", lineageId: "li1", id: "li1", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", modelId: "m1", quantity: 2,
      status: "CONFIRMED", isKitChild: false, checkedOutQuantity: 0, createdAt: NOW, updatedAt: NOW, ...lineExtra,
    });
    await ctx.db.insert("projectLineItems", {
      versionId: "v-p1", lineageId: "child-def", id: "child-def", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", parentLineItemId: "li1",
      isKitChild: true, childKind: "ACCESSORY", bulkAssetId: "ba-def", quantity: 4, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW,
    });
  });
}
const skipArgs = (over: Record<string, unknown> = {}) => ({
  id: "li1", organizationId: ORG, accessoryId: "ba-def", exclude: true, reason: "Client brings their own", actor: ACTOR, auditId: "a1", now: NOW, ...over,
});
const kids = (t: ReturnType<typeof makeT>) =>
  t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "li1")).collect());
const planOf = (t: ReturnType<typeof makeT>) =>
  t.run(async (ctx) => (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).unique())?.accessoryPlan);

describe("nextAccessoryPlan (pure)", () => {
  test("exclude records the key and its reason; include removes both", () => {
    const out = nextAccessoryPlan(null, "b1", true, "why", "DEFAULT");
    expect(out.excluded).toEqual(["b1"]);
    expect(out.excludedReasons).toEqual([{ bulkAssetId: "b1", reason: "why" }]);
    const back = nextAccessoryPlan(out, "b1", false, undefined, "DEFAULT");
    expect(back.excluded).toEqual([]);
    expect(back.excludedReasons).toEqual([]);
  });
  test("an OPTIONAL accessory packed after all is opted back IN", () => {
    const out = nextAccessoryPlan({ excluded: ["o1"], added: [] }, "o1", false, undefined, "OPTIONAL");
    expect(out.added).toEqual([{ bulkAssetId: "o1" }]);
  });
});

describe("lineItemWrites.setAccessoryExcludedNative", () => {
  test("Skip drops the child, stores the reason in the plan and writes one undoable audit row", async () => {
    const t = makeT();
    await seed(t);
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    expect(res).toEqual({ ok: true, changed: true });
    expect(await kids(t)).toHaveLength(0);
    expect(await planOf(t)).toMatchObject({ excluded: ["ba-def"], excludedReasons: [{ bulkAssetId: "ba-def", reason: "Client brings their own" }] });
    const log = await t.run(async (ctx) => ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", "a1")).first());
    expect(log?.details?.fieldEdit?.authorId).toBe(USER);
  });

  test("Pack anyway puts the child back", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs({ exclude: false, reason: undefined, auditId: "a2" }));
    expect((await kids(t)).map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
    expect((await planOf(t))?.excluded).toEqual([]);
  });

  test("a reason is required to skip", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs({ reason: "  " }))).rejects.toThrow();
    expect(await kids(t)).toHaveLength(1);
  });

  test("an accessory that is not on the model's list is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs({ accessoryId: "nope" }))).rejects.toThrow(/model's own list/);
  });

  test("a packed accessory must be unpacked first", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "child-def", ordinal: 0, bulkAssetId: "ba-def", quantity: 4, prepStatus: "PACKED" });
    });
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs())).rejects.toThrow(/already packed/);
    expect(await kids(t)).toHaveLength(1);
  });

  test("a viewer is refused", async () => {
    const t = makeT();
    await seed(t, "viewer");
    await expect(t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs())).rejects.toThrow(/insufficient permissions/i);
  });

  test("a caller from another org is refused", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m2", organizationId: "org_2", userId: "u2", role: "owner" }); });
    await expect(
      t.withIdentity(asUser("org_2", "u2")).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs({ organizationId: "org_2" })),
    ).rejects.toThrow();
    expect(await kids(t)).toHaveLength(1);
  });
});

describe("lineItemWrites.undoSetAccessoryExcludedNative", () => {
  test("restores the exact prior plan and the child", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    const res = await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a1", actor: ACTOR, now: NOW });
    expect(res.restored).toEqual(["accessoryPlan"]);
    expect(await planOf(t) ?? null).toBeNull();
    expect((await kids(t)).map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
  });

  test("refuses once, and after a later plan edit", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, {
      id: "li1", organizationId: ORG, accessoryPlan: { excluded: ["ba-def"], added: [], excludedReasons: [{ bulkAssetId: "ba-def", reason: "Edited" }] }, actor: ACTOR, auditId: "a-edit", now: NOW,
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a1", actor: ACTOR, now: NOW }),
    ).rejects.toThrow(/changed since/);
  });

  test("only the author may undo", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m3", organizationId: ORG, userId: "u3", role: "member" }); });
    await expect(
      t.withIdentity(asUser(ORG, "u3")).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a1", actor: { userId: "u3", userName: "Bob" }, now: NOW }),
    ).rejects.toThrow(/Only the person/);
  });

  test("refuses an audit row that is not a skip write (allowlist guard)", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.updateAccessoryPlanNative, {
      id: "li1", organizationId: ORG, accessoryPlan: { excluded: [], added: [] }, actor: ACTOR, auditId: "a-other", now: NOW,
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a-other", actor: ACTOR, now: NOW }),
    ).rejects.toMatchObject({ data: { code: "NOT_UNDOABLE" } });
  });

  test("refuses a snapshot that touches more than the accessory plan", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("activityLogs", {
        id: "a-forged", organizationId: ORG, action: "UPDATE", entityType: "lineItem", entityId: "li1", entityName: "x", userId: USER, userName: "Alice", summary: "forged",
        details: { accessorySkip: true, fieldEdit: { before: { accessoryPlan: { excluded: ["ba-def"], added: [] }, quantity: 9 }, after: { accessoryPlan: null, quantity: 2 }, serverSavedAt: Date.now(), authorId: USER } },
        createdAt: NOW,
      });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a-forged", actor: ACTOR, now: NOW }),
    ).rejects.toMatchObject({ data: { code: "NOT_UNDOABLE" } });
    expect((await kids(t)).map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
  });

  test("an Undo that would newly skip a packed accessory is blocked, never deleting it", async () => {
    const t = makeT();
    await seed(t);
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs());
    await t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.setAccessoryExcludedNative, skipArgs({ exclude: false, reason: undefined, auditId: "a2" }));
    // The accessory came back and was packed; undoing the Pack anyway would exclude (and delete) it again.
    const child = (await kids(t))[0]!;
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItemUnits", { id: "u9", organizationId: ORG, lineItemId: child.id, ordinal: 0, bulkAssetId: "ba-def", quantity: 4, prepStatus: "PACKED" });
    });
    await expect(
      t.withIdentity(asUser(ORG)).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "li1", organizationId: ORG, auditId: "a2", actor: ACTOR, now: NOW }),
    ).rejects.toThrow(/already packed/);
    expect((await kids(t)).map((c) => c.bulkAssetId)).toEqual(["ba-def"]);
  });
});
