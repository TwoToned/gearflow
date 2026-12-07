// @vitest-environment node
//
// A kit with a member borrowed onto another job cannot be deployed (KIT_MEMBER_BORROWED), on the kit check-out, the batch
// and the per-line deploy, for a nested kit too. The borrow is derived, so returning the unit lets the kit go out.
import { convexTest } from "convex-test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const SERVICE = { subject: "gearflow-service", svc: true };

const makeT = () => {
  const tc = convexTest(schema, modules);
  registerShardedCounter(tc, "shardedCounter");
  return tc;
};
type T = ReturnType<typeof makeT>;

/** Kit k1 (member a1) booked on job B (p2). Job A (p1) borrows a1 on a loose line (packed), so k1 is Incomplete only by a borrow. */
async function seed(t: T) {
  await t.run(async (ctx) => {
    for (const p of ["p1", "p2"]) {
      await ctx.db.insert("projects", { id: p, organizationId: ORG, projectNumber: p === "p1" ? "1001" : "1002", name: `Job ${p}`, status: "CONFIRMED", isTemplate: false, liveVersionId: `v-${p}`, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectVersions", { id: `v-${p}`, organizationId: ORG, projectId: p, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    }
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
  });
  await t.withIdentity(SERVICE).mutation(api.projectLineItems.createKitLineItem, { id: "kl2", organizationId: ORG, projectId: "p2", kitId: "k1", pricingMode: "KIT_PRICE", now: NOW });
}

/** a1 packed on a LOOSE line of `projectId`: the unit is borrowed there. */
const borrowOn = (t: T, projectId: string) =>
  t.run(async (ctx) => {
    await ctx.db.insert("projectLineItems", { id: "loose", organizationId: ORG, projectId, versionId: `v-${projectId}`, assetId: "a1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "u-loose", organizationId: ORG, lineItemId: "loose", ordinal: 1, assetId: "a1", status: "PREPPED", prepStatus: "PACKED" } as never);
  });

const svc = (t: T) => t.withIdentity(SERVICE);
const checkoutKit = (t: T, kitId = "k1", projectId = "p2") => svc(t).mutation(api.warehouseOps.checkoutKit, { organizationId: ORG, projectId, userId: USER, kitId, now: NOW });
const checkoutItems = (t: T, lineItemId: string) => svc(t).mutation(api.warehouseOps.checkoutItems, { organizationId: ORG, projectId: "p2", userId: USER, items: [{ lineItemId }], includeAccessories: true, now: NOW });
const lineStatus = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique())?.status);
const BORROWED = { data: { code: "KIT_MEMBER_BORROWED", message: "Kit KIT-1: A-1 is on job #1001" } };

describe("deploying a kit with a borrowed member", () => {
  test("checkoutKit refuses KIT_MEMBER_BORROWED, naming the unit and the job, and stages nothing", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    await expect(checkoutKit(t)).rejects.toMatchObject(BORROWED);
    expect(await lineStatus(t, "kl2")).not.toBe("CHECKED_OUT");
  });

  test("checkoutKitsBatch reports the code per kit", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    const res = await svc(t).mutation(api.warehouseOps.checkoutKitsBatch, { organizationId: ORG, projectId: "p2", userId: USER, kitIds: ["k1"], now: NOW });
    expect(res.succeeded).toEqual([]);
    expect(res.errors).toEqual([expect.objectContaining({ kitId: "k1", code: "KIT_MEMBER_BORROWED", message: "Kit KIT-1: A-1 is on job #1001" })]);
  });

  test("checkoutItems on a kit parent line refuses", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    await expect(checkoutItems(t, "kl2")).rejects.toMatchObject(BORROWED);
    expect(await lineStatus(t, "kl2")).not.toBe("CHECKED_OUT");
  });

  test("nested kit member borrowed blocks the outer kit", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "kOut", organizationId: ORG, assetTag: "KIT-OUT", name: "Outer case", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", { id: "lOut", organizationId: ORG, projectId: "p2", versionId: "v-p2", kitId: "kOut", type: "EQUIPMENT", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("projectLineItems", { id: "lIn", organizationId: ORG, projectId: "p2", versionId: "v-p2", parentLineItemId: "lOut", kitId: "k1", isKitChild: true, type: "EQUIPMENT", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW });
    });
    await expect(checkoutKit(t, "kOut")).rejects.toMatchObject({ data: { code: "KIT_MEMBER_BORROWED" } });
    await expect(checkoutItems(t, "lOut")).rejects.toMatchObject({ data: { code: "KIT_MEMBER_BORROWED" } });
  });

  test("after the unit is returned the kit deploys", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    await expect(checkoutKit(t)).rejects.toMatchObject(BORROWED);
    await t.run(async (ctx) => {
      const u = await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "u-loose")).unique();
      await ctx.db.patch(u!._id, { status: "RETURNED" });
    });
    await expect(checkoutKit(t)).resolves.toBeTruthy();
  });

  test("a borrow on the SAME job that deploys the kit is not a block", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p2");
    await expect(checkoutKit(t)).resolves.toBeTruthy();
  });

  test("a cut borrow read fails CLOSED with KIT_MEMBER_BORROWED", async () => {
    const t = makeT();
    await seed(t);
    // More live unit rows for the member than one asset's read may take (UNIT_ROWS_CAP) makes the read unknown.
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert("projectLineItemUnits", { id: `u-cut-${i}`, organizationId: ORG, lineItemId: `nope-${i}`, ordinal: 1, assetId: "a1", status: "CONFIRMED" } as never);
      }
    });
    await expect(checkoutKit(t)).rejects.toMatchObject({ data: { code: "KIT_MEMBER_BORROWED", message: "Kit KIT-1: could not check borrowed members, try again" } });
  });

  test("a kit that is both missing and borrowed reports KIT_REPORTED_MISSING first", async () => {
    const t = makeT();
    await seed(t);
    await borrowOn(t, "p1");
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "LOST", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: USER });
    });
    await expect(checkoutKit(t)).rejects.toMatchObject({ data: { code: "KIT_REPORTED_MISSING" } });
  });
});
