// @vitest-environment node
//
// Kit per-unit fulfillment (Phase 1) — docs/designs/kit-per-unit-fulfillment.md.
// Verifies that kit MEMBER UNIT rows are seeded at kit-add and flipped through
// every warehouse kit operation, while the legacy line/asset path keeps working
// (belt still owns asset status this phase).
import { convexTest } from "convex-test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import { ConvexError } from "convex/values";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const SERVICE = { subject: "gearflow-service", svc: true };
// Infer the schema-typed tester from a real call (so ctx.db inside t.run knows
// our indexes); manually applying the generic trips convexTest's constraint.
const makeT = () => {
  const tc = convexTest(schema, modules);
  registerShardedCounter(tc, "shardedCounter");
  return tc;
};
type T = ReturnType<typeof makeT>;

/** Seed a kit (serialised member A-1, optional bulk member B-1 qty 3) and build
 *  its project line items + member units via the real createKitLineItem path. */
async function seedKit(t: T, opts?: { bulk?: boolean; bulkOnly?: boolean }) {
  await t.run(async (ctx) => {
    // #1228 — createKitLineItemCore now resolves the project's live version.
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, liveVersionId: "v-p1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    if (!opts?.bulkOnly) await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    if (opts?.bulk) {
      await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "m1", assetTag: "B-1", availableQuantity: 10, totalQuantity: 10, isActive: true });
      await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "b1", quantity: 3, addedById: USER });
    }
  });
  await t.withIdentity(SERVICE).mutation(api.projectLineItems.createKitLineItem, { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE", now: NOW });
}

/** All member units under the kit parent line kl1. */
function memberUnits(t: T) {
  return t.run(async (ctx) => {
    const children = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect();
    const out = [] as Array<Record<string, unknown>>;
    for (const c of children) {
      const us = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", c.id)).collect();
      out.push(...us);
    }
    return out;
  });
}
const serialUnit = (units: Array<Record<string, unknown>>) => units.find((u) => u.assetId === "a1")!;
const bulkUnit = (units: Array<Record<string, unknown>>) => units.find((u) => u.bulkAssetId === "b1")!;
const assetStatus = (t: T) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).unique())?.status);

const co = (t: T) => t.withIdentity(SERVICE).mutation(api.warehouseOps.checkoutKit, { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", now: NOW });
const ci = (t: T, cond: "GOOD" | "DAMAGED" | "MISSING" = "GOOD") => t.withIdentity(SERVICE).mutation(api.warehouseOps.checkinKit, { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", returnCondition: cond, now: NOW });

describe("kit per-unit — seeding", () => {
  test("createKitLineItem seeds one CONFIRMED unit per serialised member", async () => {
    const t = makeT();
    await seedKit(t);
    const units = await memberUnits(t);
    expect(units).toHaveLength(1);
    expect(serialUnit(units).status).toBe("CONFIRMED");
    expect(serialUnit(units).assetId).toBe("a1");
  });

  test("bulk member seeds one unit carrying its quantity", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true });
    const units = await memberUnits(t);
    expect(units).toHaveLength(2);
    expect(bulkUnit(units).quantity).toBe(3);
    expect(bulkUnit(units).status).toBe("CONFIRMED");
  });
});

describe("kit per-unit — checkout / checkin", () => {
  test("checkout flips member unit → CHECKED_OUT and the belt still flips the asset", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    expect(serialUnit(await memberUnits(t)).status).toBe("CHECKED_OUT");
    expect(serialUnit(await memberUnits(t)).checkedOutById).toBe(USER);
    expect(await assetStatus(t)).toBe("CHECKED_OUT"); // legacy belt unchanged
  });

  test("checkin flips CHECKED_OUT member unit → RETURNED with return stamps", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await ci(t, "GOOD");
    const u = serialUnit(await memberUnits(t));
    expect(u.status).toBe("RETURNED");
    expect(u.returnedQuantity).toBe(1);
    expect(u.returnCondition).toBe("GOOD");
    expect(await assetStatus(t)).toBe("AVAILABLE");
  });

  test("bulk member returns its full quantity", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true });
    await co(t);
    expect(bulkUnit(await memberUnits(t)).status).toBe("CHECKED_OUT");
    await ci(t, "GOOD");
    const u = bulkUnit(await memberUnits(t));
    expect(u.status).toBe("RETURNED");
    expect(u.returnedQuantity).toBe(3);
  });

  test("a MISSING return writes the stored INCOMPLETE marker, so even a bulk-only kit (no LOST member) stays unbookable", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true, bulkOnly: true });
    await co(t);
    await ci(t, "MISSING");
    const kit = await t.run(async (ctx) => (await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "k1")).first())!.status);
    expect(kit).toBe("INCOMPLETE");
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mm", organizationId: ORG, userId: USER, role: "member" });
    });
    const gate = await t.withIdentity({ subject: USER, orgId: ORG }).query(api.kitsList.bookingGate, { orgId: ORG, id: "k1" });
    expect(gate).toMatchObject({ key: "INCOMPLETE", blocksBooking: true });
  });

  test("DAMAGED checkin records the condition on the unit", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await ci(t, "DAMAGED");
    expect(serialUnit(await memberUnits(t)).returnCondition).toBe("DAMAGED");
  });
});

describe("kit per-unit — reverse + force", () => {
  test("undeployKit: CHECKED_OUT unit → CONFIRMED (re-packed)", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.undeployKit, { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", now: NOW });
    const u = serialUnit(await memberUnits(t));
    expect(u.status).toBe("CONFIRMED");
    expect(u.prepStatus).toBe("PACKED");
  });

  test("unreturnKit: RETURNED unit → CHECKED_OUT and clears return stamps", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await ci(t, "GOOD");
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.unreturnKit, { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", now: NOW });
    const u = serialUnit(await memberUnits(t));
    expect(u.status).toBe("CHECKED_OUT");
    expect(u.returnedAt).toBeUndefined();
    expect(u.returnCondition).toBeUndefined();
    expect(u.returnedQuantity).toBe(0);
  });

  // Bulk single-call (Phase 3): the batch variants do the same per-kit work + report
  // partial-success. Core behavior is covered above; here we assert the dispatch.
  test("undeployKitsBatch: undeploys the kit + reports a not-on-project kit as an error", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    const res = await t.withIdentity(SERVICE).mutation(api.warehouseOps.undeployKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1", "ghost"], now: NOW });
    expect(res.succeeded).toEqual(["k1"]);
    expect(res.errors).toEqual([{ kitId: "ghost", message: "Kit not found on this project" }]);
    expect(serialUnit(await memberUnits(t)).status).toBe("CONFIRMED");
  });

  test("unreturnKitsBatch: un-returns the kit in one call", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await ci(t, "GOOD");
    const res = await t.withIdentity(SERVICE).mutation(api.warehouseOps.unreturnKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1"], now: NOW });
    expect(res.succeeded).toEqual(["k1"]);
    expect(res.errors).toEqual([]);
    expect(serialUnit(await memberUnits(t)).status).toBe("CHECKED_OUT");
  });

  test("checkoutKitsBatch: checks out the kit + reports a not-on-project kit as an error", async () => {
    const t = makeT();
    await seedKit(t);
    const res = await t.withIdentity(SERVICE).mutation(api.warehouseOps.checkoutKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1", "ghost"], now: NOW });
    expect(res.succeeded).toEqual(["k1"]);
    expect(res.errors).toEqual([{ kitId: "ghost", message: "Kit not found on this project" }]);
    expect(serialUnit(await memberUnits(t)).status).toBe("CHECKED_OUT");
  });

  const bulkAvail = (t: T) => t.run(async (ctx) => (await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).unique())?.availableQuantity);

  test("checkoutKitsBatch: a kit's bulk member is already out of the pool, so deploy works at 0 available and leaves it untouched", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true });
    await t.run(async (ctx) => {
      const b = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "b1")).unique();
      await ctx.db.patch(b!._id, { availableQuantity: 0 });
    });
    const res = await t.withIdentity(SERVICE).mutation(api.warehouseOps.checkoutKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1"], now: NOW });
    expect(res.succeeded).toEqual(["k1"]);
    expect(res.errors).toEqual([]);
    expect(await bulkAvail(t)).toBe(0);
  });

  test("kit deploy then return does not move bulk availability", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true });
    await co(t);
    expect(await bulkAvail(t)).toBe(10);
    await ci(t);
    expect(await bulkAvail(t)).toBe(10);
  });

  test("checkoutKitsBatch: re-deploying an already-deployed kit is rejected per kit", async () => {
    const t = makeT();
    await seedKit(t, { bulk: true });
    const run = () => t.withIdentity(SERVICE).mutation(api.warehouseOps.checkoutKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1"], now: NOW });
    expect((await run()).succeeded).toEqual(["k1"]);
    const second = await run();
    expect(second.succeeded).toEqual([]);
    expect(second.errors[0].message).toBe("Kit is already deployed");
  });

  test("checkinKitsBatch: checks in the kit in one call", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    const res = await t.withIdentity(SERVICE).mutation(api.warehouseOps.checkinKitsBatch, { organizationId: ORG, projectId: "p1", userId: USER, items: [{ kitId: "k1", returnCondition: "GOOD" }], now: NOW });
    expect(res.succeeded).toEqual(["k1"]);
    expect(res.errors).toEqual([]);
    expect(serialUnit(await memberUnits(t)).status).toBe("RETURNED");
  });

  test("forceReturnKit flips member unit → RETURNED", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.forceReturnKit, { organizationId: ORG, kitId: "k1", userId: USER, now: NOW });
    expect(serialUnit(await memberUnits(t)).status).toBe("RETURNED");
  });

  test("forceReturnAsset flips the kit member's unit → RETURNED (no split-brain)", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.forceReturnAsset, { organizationId: ORG, assetId: "a1", userId: USER, now: NOW });
    expect(serialUnit(await memberUnits(t)).status).toBe("RETURNED");
  });
});

describe("kit per-unit — prep tree", () => {
  test("prepKitChildren packs member units; deprepKit resets them to PENDING", async () => {
    const t = makeT();
    await seedKit(t);
    await t.withIdentity(SERVICE).mutation(api.checkRecordOps.prepKitChildren, { organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", now: NOW });
    expect(serialUnit(await memberUnits(t)).prepStatus).toBe("PACKED");
    await t.withIdentity(SERVICE).mutation(api.checkRecordOps.deprepKit, { organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", now: NOW });
    expect(serialUnit(await memberUnits(t)).prepStatus).toBe("PENDING");
  });

  test("deprep does not delete a RETURNED member unit (history survives)", async () => {
    const t = makeT();
    await seedKit(t);
    await co(t);
    await ci(t, "GOOD");
    await t.withIdentity(SERVICE).mutation(api.checkRecordOps.deprepKit, { organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", now: NOW });
    const u = serialUnit(await memberUnits(t));
    expect(u.status).toBe("RETURNED"); // untouched by deprep
  });
});

describe("kit per-unit — accessories on a member", () => {
  // acc1 is a permanent accessory of member asset a1 (a child asset).
  async function seedKitWithAccessory(t: T) {
    await seedKit(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "acc1", organizationId: ORG, modelId: "m1", assetTag: "ACC-1", parentAssetId: "a1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
  }
  function accessoryUnits(t: T) {
    return t.run(async (ctx) => {
      const kids = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect();
      const member = kids.find((k) => k.assetId === "a1")!;
      const accLines = (await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", member.id)).collect()).filter((c) => c.childKind === "ACCESSORY");
      const out = [] as Array<Record<string, unknown>>;
      for (const c of accLines) {
        for (const u of await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", c.id)).collect()) out.push(u);
      }
      return out;
    });
  }
  const accAssetStatus = (t: T) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "acc1")).unique())?.status);

  test("prepping the kit then deploying creates ONE accessory unit (no parent-less duplicate)", async () => {
    const t = makeT();
    await seedKitWithAccessory(t);
    await t.run(async (ctx) => {
      const kids = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect();
      const member = kids.find((k) => k.assetId === "a1")!;
      await ctx.db.insert("projectLineItems", {
        id: "accL", organizationId: ORG, projectId: "p1", type: "EQUIPMENT", isKitChild: true, childKind: "ACCESSORY",
        parentLineItemId: member.id, assetId: "acc1", quantity: 1, status: "CONFIRMED", accessoryInclusion: "DEFAULT", createdAt: NOW, updatedAt: NOW,
      });
    });
    await t.withIdentity(SERVICE).mutation(api.checkRecordOps.prepKitChildren, { organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", now: NOW });
    await co(t);
    const us = await accessoryUnits(t);
    expect(us.length).toBe(1);
    expect(us[0].parentUnitAssetId).toBe("a1");
    expect(us[0].status).toBe("CHECKED_OUT");
  });

  test("checkout deploys the member's accessory unit + asset", async () => {
    const t = makeT();
    await seedKitWithAccessory(t);
    await co(t);
    const us = await accessoryUnits(t);
    expect(us.length).toBeGreaterThan(0);
    expect(us[0].status).toBe("CHECKED_OUT");
    expect(us[0].parentUnitAssetId).toBe("a1");
    expect(await accAssetStatus(t)).toBe("CHECKED_OUT");
  });

  test("checkin returns the member's accessory unit + asset", async () => {
    const t = makeT();
    await seedKitWithAccessory(t);
    await co(t);
    await ci(t, "GOOD");
    const us = await accessoryUnits(t);
    expect(us[0].status).toBe("RETURNED");
    expect(await accAssetStatus(t)).toBe("AVAILABLE");
  });

  test("undeployKit reverses the accessory back to prepped (not stranded deployed)", async () => {
    const t = makeT();
    await seedKitWithAccessory(t);
    await co(t);
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.undeployKit, { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", now: NOW });
    expect((await accessoryUnits(t))[0].status).toBe("CONFIRMED");
    expect(await accAssetStatus(t)).toBe("AVAILABLE");
  });

  test("forceReturnKit returns the member's accessory (no stuck asset)", async () => {
    const t = makeT();
    await seedKitWithAccessory(t);
    await co(t);
    await t.withIdentity(SERVICE).mutation(api.warehouseOps.forceReturnKit, { organizationId: ORG, kitId: "k1", userId: USER, now: NOW });
    expect((await accessoryUnits(t))[0].status).toBe("RETURNED");
    expect(await accAssetStatus(t)).toBe("AVAILABLE");
  });
});

describe("kit per-unit — composition parity guard (Phase 3)", () => {
  test("checkout throws KIT_COMPOSITION_DRIFT when the kit definition diverges from the project snapshot", async () => {
    const t = makeT();
    await seedKit(t); // snapshot child line a1 == definition ks1(a1)
    // Drift the live definition: add a serialised item not on the project's snapshot.
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: USER });
    });
    const err = await co(t).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<{ kind: string }>).data.kind).toBe("KIT_COMPOSITION_DRIFT");
    // Nothing deployed — the guard runs before any write.
    expect(await assetStatus(t)).toBe("AVAILABLE");
  });

  test("checkout succeeds when snapshot and definition match (no false positive)", async () => {
    const t = makeT();
    await seedKit(t);
    await expect(co(t)).resolves.toBeTruthy();
  });
});

describe("kit per-unit — member serial reassign (Phase 4)", () => {
  async function seedKitWithSpare(t: T) {
    await seedKit(t); // member a1 (model m1) on kit k1 / project p1
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
  }
  const memberUnit = async (t: T) => (await memberUnits(t))[0];
  const reassign = (t: T, unitId: string, newAssetId: string) =>
    t.withIdentity(SERVICE).mutation(api.warehouseOps.reassignKitMemberSerial, { organizationId: ORG, unitId, newAssetId });
  const childAssetId = (t: T, lineItemId: string) =>
    t.run(async (ctx) => (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineItemId)).unique())?.assetId);

  test("swaps the member's serial on the unit AND its child line (pre-deployment)", async () => {
    const t = makeT();
    await seedKitWithSpare(t);
    const u0 = await memberUnit(t);
    const res = await reassign(t, u0.id as string, "a2");
    expect(res.moved).toBe(true);
    const u = await memberUnit(t);
    expect(u.assetId).toBe("a2");
    expect(await childAssetId(t, u.lineItemId as string)).toBe("a2");
  });

  test("after a same-model swap, checkout passes the (model-based) parity guard and deploys the new serial", async () => {
    const t = makeT();
    await seedKitWithSpare(t);
    await reassign(t, (await memberUnit(t)).id as string, "a2");
    await expect(co(t)).resolves.toBeTruthy();
    const a2 = await t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).unique())?.status);
    expect(a2).toBe("CHECKED_OUT");
  });

  test("rejects reassign once the member is deployed", async () => {
    const t = makeT();
    await seedKitWithSpare(t);
    await co(t);
    await expect(reassign(t, (await memberUnit(t)).id as string, "a2")).rejects.toThrow(/deployed/i);
  });

  test("rejects a different-model replacement", async () => {
    const t = makeT();
    await seedKit(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "m2", organizationId: ORG, name: "Other", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("assets", { id: "aX", organizationId: ORG, modelId: "m2", assetTag: "X-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    await expect(reassign(t, (await memberUnit(t)).id as string, "aX")).rejects.toThrow(/same model/i);
  });

  test("rejects an unavailable replacement", async () => {
    const t = makeT();
    await seedKit(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "CHECKED_OUT", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    });
    await expect(reassign(t, (await memberUnit(t)).id as string, "a2")).rejects.toThrow(/not available/i);
  });

  test("refuses a replacement that is a member of ANOTHER kit (an unguarded borrow)", async () => {
    const t = makeT();
    await seedKitWithSpare(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k2", organizationId: ORG, assetTag: "KIT-2", name: "Other", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      const a2 = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).unique();
      await ctx.db.patch(a2!._id, { kitId: "k2" });
    });
    const err = await reassign(t, (await memberUnit(t)).id as string, "a2").then(() => null, (e: unknown) => e);
    expect((err as ConvexError<{ code: string }>).data.code).toBe("ASSET_IN_KIT");
    expect((await memberUnit(t)).assetId).toBe("a1");
  });

  test("still allows a replacement that is a member of the SAME kit", async () => {
    const t = makeT();
    await seedKitWithSpare(t);
    await t.run(async (ctx) => {
      const a2 = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a2")).unique();
      await ctx.db.patch(a2!._id, { kitId: "k1" });
    });
    const res = await reassign(t, (await memberUnit(t)).id as string, "a2");
    expect(res.moved).toBe(true);
  });
});

describe("kit per-unit — pre-change kit (no units)", () => {
  test("checkinKit does not throw and creates no units for a unit-less kit", async () => {
    const t = makeT();
    // A kit deployed before the migration: parent + child line, CHECKED_OUT, NO units.
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "L", status: "CHECKED_OUT", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "CHECKED_OUT", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", type: "EQUIPMENT", status: "CHECKED_OUT", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", { id: "kc1", organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", assetId: "a1", type: "EQUIPMENT", status: "CHECKED_OUT", isKitChild: true, createdAt: NOW, updatedAt: NOW });
    });
    await expect(ci(t, "GOOD")).resolves.toBeTruthy();
    expect(await memberUnits(t)).toHaveLength(0); // no unit invented on the legacy path
    expect(await assetStatus(t)).toBe("AVAILABLE"); // belt still restored the asset
  });
});
