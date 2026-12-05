// @vitest-environment node
//
// Kit accessories (Part 2, Task 11): a kit line expands its Default/Optional extras as ACCESSORY children through the
// SAME resolver a model line uses (`computeWantedAccessorySet`'s kit branch).
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { kitCustomAccessoryKey } from "./lib/fulfillment";
import { syncItemizedKitTotal } from "./lib/kitItemized";
import { kitChildrenOf } from "./lib/kits";

const modules = import.meta.glob("./**/*.ts");
function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}
type T = ReturnType<typeof makeT>;
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Al" };

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTING", isTemplate: false, liveVersionId: "v-p1", createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "par", organizationId: ORG, name: "PAR", dailyRate: 40, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "cable", organizationId: ORG, name: "Cable", dailyRate: 5, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Rack", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kits", { id: "k2", organizationId: ORG, assetTag: "KIT-2", name: "Other", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "par", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    // Stock extras: a DEFAULT cable, an OPTIONAL cable; free-text: a DEFAULT cloth and an OPTIONAL tape.
    await ctx.db.insert("bulkAssets", { id: "bDef", organizationId: ORG, modelId: "cable", assetTag: "B-D", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("bulkAssets", { id: "bOpt", organizationId: ORG, modelId: "cable", assetTag: "B-O", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("bulkAssets", { id: "bOther", organizationId: ORG, modelId: "cable", assetTag: "B-X", totalQuantity: 20, availableQuantity: 20, isActive: true });
    const row = { organizationId: ORG, kitId: "k1", addedById: USER } as const;
    await ctx.db.insert("kitAccessories", { ...row, id: "ka-def", bulkAssetId: "bDef", quantity: 2 });
    await ctx.db.insert("kitAccessories", { ...row, id: "ka-opt", bulkAssetId: "bOpt", quantity: 1, inclusion: "OPTIONAL" });
    await ctx.db.insert("kitAccessories", { ...row, id: "ka-txt", name: "Cloth", quantity: 1 });
    await ctx.db.insert("kitAccessories", { ...row, id: "ka-tape", name: "Tape", quantity: 1, inclusion: "OPTIONAL" });
    // A row on ANOTHER kit: its keys must never be accepted for k1's line.
    await ctx.db.insert("kitAccessories", { organizationId: ORG, kitId: "k2", addedById: USER, id: "ka-k2", name: "Foreign", quantity: 1 });
  });
}

const addKit = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(api.lineItemWrites.addKitNative, {
    id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE", kitLabel: "KIT-1 - Rack", emitActivity: false, actor: ACTOR, auditId: "log1", now: NOW, ...over,
  });
const updatePlan = (t: T, accessoryPlan: Record<string, unknown>, auditId = "log2") =>
  t.withIdentity(asUser).mutation(api.lineItemWrites.updateAccessoryPlanNative, {
    id: "kl1", organizationId: ORG, accessoryPlan: accessoryPlan as never, actor: ACTOR, auditId, now: NOW,
  });
const extras = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect()).filter((c) => c.childKind === "ACCESSORY"));
const keys = async (t: T) => (await extras(t)).map((c) => c.bulkAssetId ?? c.customAccessoryKey).sort();

describe("kit accessories expand on a kit line", () => {
  test("kit add expands DEFAULT extras, not OPTIONAL", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t);
    expect(await keys(t)).toEqual(["bDef", kitCustomAccessoryKey("ka-txt")].sort());
    const cable = (await extras(t)).find((c) => c.bulkAssetId === "bDef")!;
    expect(cable).toMatchObject({ isKitChild: true, childKind: "ACCESSORY", accessoryInclusion: "DEFAULT", quantity: 2, parentLineItemId: "kl1", modelId: "cable" });
    expect(cable.lineTotal).toBeUndefined();
  });

  test("plan.added opts an OPTIONAL in", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, { accessoryPlan: { excluded: [], added: [{ bulkAssetId: "bOpt" }, { bulkAssetId: kitCustomAccessoryKey("ka-tape"), quantityPerParent: 3 }] } });
    expect(await keys(t)).toEqual(["bDef", "bOpt", kitCustomAccessoryKey("ka-tape"), kitCustomAccessoryKey("ka-txt")].sort());
    const tape = (await extras(t)).find((c) => c.customAccessoryKey === kitCustomAccessoryKey("ka-tape"))!;
    expect(tape).toMatchObject({ quantity: 3, accessoryInclusion: "OPTIONAL" });
    expect((await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first()))?.accessoryPlan).toBeTruthy();
  });

  test("plan.excluded drops a DEFAULT", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, { accessoryPlan: { excluded: ["bDef"], added: [], excludedReasons: [{ bulkAssetId: "bDef", reason: "not needed" }] } });
    expect(await keys(t)).toEqual([kitCustomAccessoryKey("ka-txt")]);
  });

  test("free-text extra expands with its k: key and name", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t);
    const cloth = (await extras(t)).find((c) => c.customAccessoryKey === "k:ka-txt")!;
    expect(cloth).toMatchObject({ description: "1x Cloth", quantity: 1, accessoryInclusion: "DEFAULT" });
    expect(cloth.bulkAssetId).toBeUndefined();
  });

  test("updateAccessoryPlanNative on a kit line reconciles", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t);
    await updatePlan(t, { excluded: [kitCustomAccessoryKey("ka-txt")], added: [{ bulkAssetId: "bOpt" }] });
    expect(await keys(t)).toEqual(["bDef", "bOpt"]);
  });

  test("a plan key from another kit, or an unknown key, is refused (add and update)", async () => {
    const t = makeT();
    await seed(t);
    await expect(addKit(t, { accessoryPlan: { excluded: [], added: [{ bulkAssetId: kitCustomAccessoryKey("ka-k2") }] } })).rejects.toThrow();
    await expect(addKit(t, { accessoryPlan: { excluded: ["bOther"], added: [] } })).rejects.toThrow();
    await addKit(t);
    await expect(updatePlan(t, { excluded: [], added: [{ bulkAssetId: "bOther" }] })).rejects.toThrow();
    await expect(updatePlan(t, { excluded: [kitCustomAccessoryKey("ka-k2")], added: [] })).rejects.toThrow();
    expect(await keys(t)).toEqual(["bDef", kitCustomAccessoryKey("ka-txt")].sort());
  });

  test("Sync accessories picks up a new kit accessory", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t);
    await t.run((ctx) => ctx.db.insert("kitAccessories", { organizationId: ORG, kitId: "k1", addedById: USER, id: "ka-new", name: "Gaffer", quantity: 2 }));
    const res = await t.withIdentity(asUser).mutation(api.lineItemWrites.resyncProjectAccessoriesNative, {
      projectId: "p1", organizationId: ORG, actor: ACTOR, auditId: "log3", now: NOW,
    });
    expect(res).toMatchObject({ linesUpdated: 1, childrenAdded: 1 });
    expect(await keys(t)).toContain(kitCustomAccessoryKey("ka-new"));
  });

  test("ITEMIZED kit total and member set are unchanged by extras", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, { pricingMode: "ITEMIZED" });
    const { total, memberIds } = await t.run(async (ctx) => {
      const parent = (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first())!;
      await syncItemizedKitTotal(ctx, parent, NOW);
      const after = (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).first())!;
      return { total: after.lineTotal, memberIds: (await kitChildrenOf(ctx, ORG, "kl1")).map((c) => c.assetId) };
    });
    expect(total).toBe(40); // only the serialised member bills
    expect(memberIds).toEqual(["a1"]); // extras are not kit members
    expect((await extras(t)).length).toBe(2);
  });

  test("extras land in the kit line's version", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t);
    expect((await extras(t)).every((c) => c.versionId === "v-p1")).toBe(true);
  });

  test("kit_added memberCount counts real members, not extras", async () => {
    const t = makeT();
    await seed(t);
    await addKit(t, { emitActivity: true });
    expect((await extras(t)).length).toBe(2);
    const events = await t.run((ctx) => ctx.db.query("activityEvents").collect());
    const added = events.find((e) => e.action === "kit_added");
    expect(added?.summary).toContain("(1 item)");
  });

  test("a kitAccessories row of another org on the same kitId is ignored by expansion", async () => {
    const t = makeT();
    await seed(t);
    await t.run((ctx) => ctx.db.insert("kitAccessories", { organizationId: "org_2", kitId: "k1", addedById: "u2", id: "ka-x", bulkAssetId: "bOther", quantity: 5 }));
    await addKit(t);
    expect(await keys(t)).toEqual(["bDef", kitCustomAccessoryKey("ka-txt")].sort());
  });

  test("a plan.custom entry reusing one of the kit's own k: keys is refused", async () => {
    const t = makeT();
    await seed(t);
    const custom = [{ key: kitCustomAccessoryKey("ka-txt"), name: "Sneaky", quantityPerParent: 1 }];
    await expect(addKit(t, { accessoryPlan: { excluded: [], added: [], custom } })).rejects.toMatchObject({ data: { code: "NOT_A_KIT_ACCESSORY" } });
    await addKit(t);
    await expect(updatePlan(t, { excluded: [], added: [], custom })).rejects.toMatchObject({ data: { code: "NOT_A_KIT_ACCESSORY" } });
  });

  test("a stock kit extra counts as stock demand on the overbooking board, like a model bulk accessory", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      // Only 3 cables exist; each job's kit carries a Default extra of 2 of them.
      for (const [id, qty] of [["bDef", 3], ["bOpt", 0], ["bOther", 0]] as const) {
        const ba = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).first();
        await ctx.db.patch(ba!._id, { totalQuantity: qty, availableQuantity: qty });
      }
      await ctx.db.insert("kits", { id: "k3", organizationId: ORG, assetTag: "KIT-3", name: "Rack 3", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitAccessories", { organizationId: ORG, kitId: "k3", addedById: USER, id: "ka-k3", bulkAssetId: "bDef", quantity: 2 });
      for (const [id, status] of [["p1", "CONFIRMED"], ["p2", "CONFIRMED"]] as const) {
        if (id === "p2") {
          await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "P2", name: "Gig 2", status, isTemplate: false, liveVersionId: "v-p2", createdAt: NOW, updatedAt: NOW });
          await ctx.db.insert("projectVersions", { id: "v-p2", organizationId: ORG, projectId: "p2", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
        }
        const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
        await ctx.db.patch(p!._id, { status, rentalStartDate: NOW, rentalEndDate: NOW + 2 * 86_400_000 });
      }
    });
    // Two jobs overlap, so the same kit cannot be on both: each job books its own kit, both carrying the same cable extra.
    await addKit(t);
    await t.withIdentity(asUser).mutation(api.lineItemWrites.addKitNative, {
      id: "kl2", organizationId: ORG, projectId: "p2", kitId: "k3", pricingMode: "KIT_PRICE", kitLabel: "KIT-3 - Rack 3", emitActivity: false, actor: ACTOR, auditId: "log9", now: NOW,
    });
    const board = await t.withIdentity(asUser).query(api.overbookingBoard.bundle, { orgId: ORG, rangeStart: NOW - 86_400_000, rangeEnd: NOW + 10 * 86_400_000 });
    expect(board.gearHard.find((r) => r.modelId === "cable")).toMatchObject({ qty: 1 });
  });
});
