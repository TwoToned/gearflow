// @vitest-environment node
//
// A borrowed kit unit (a serialised member of a kit, on a line that is NOT under that kit) goes back to its kit's shelf
// when it is returned, through the one return point (`setAssetStatus`). A unit returned under its own kit keeps the
// existing default-location behaviour. The borrow is derived, so the kit stops being Incomplete without any write.
import { convexTest } from "convex-test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { loadOneKitState } from "./lib/kitState";
import { unlimitedBudget } from "./lib/readBudget";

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

/** Kit k1 (shelf locK) holds a1, which is OUT on job p1's loose line. The org default location is locD. */
async function seed(t: T, opts: { kitLocation?: string } = {}) {
  const kitLocation = "kitLocation" in opts ? opts.kitLocation : "locK";
  await t.run(async (ctx) => {
    for (const l of ["locK", "locD", "locJob"]) {
      await ctx.db.insert("locations", { id: l, organizationId: ORG, name: l, isDefault: l === "locD", createdAt: NOW, updatedAt: NOW } as never);
    }
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "1001", name: "Job 1", status: "CHECKED_OUT", isTemplate: false, liveVersionId: "v-p1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, ...(kitLocation ? { locationId: kitLocation } : {}), createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "CHECKED_OUT", condition: "GOOD", isActive: true, kitId: "k1", locationId: "locJob", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    await ctx.db.insert("projectLineItems", { id: "loose", organizationId: ORG, projectId: "p1", versionId: "v-p1", assetId: "a1", modelId: "m1", quantity: 1, status: "CHECKED_OUT", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "u-loose", organizationId: ORG, lineItemId: "loose", ordinal: 1, assetId: "a1", status: "CHECKED_OUT", prepStatus: "PACKED" } as never);
  });
}

const svc = (t: T) => t.withIdentity(SERVICE);
const checkin = (t: T, cond: "GOOD" | "DAMAGED" = "GOOD", assetId?: string) =>
  svc(t).mutation(api.warehouseOps.checkinItems, { organizationId: ORG, projectId: "p1", userId: USER, items: [{ lineItemId: "loose", ...(assetId ? { assetId } : {}), returnCondition: cond }], now: NOW });
const asset = (t: T) => t.run(async (ctx) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).unique());
const location = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).unique());
const kitState = (t: T) =>
  t.run(async (ctx) => {
    const kit = (await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", "k1")).unique())!;
    return loadOneKitState(ctx, ORG, kit, NOW, unlimitedBudget(), new Map());
  });

describe("returning a borrowed kit unit", () => {
  test("borrowed unit returns to the kit's location", async () => {
    const t = makeT();
    await seed(t);
    await checkin(t);
    const a = await asset(t);
    expect(a?.status).toBe("AVAILABLE");
    expect(a?.locationId).toBe("locK");
  });

  test("every return path that reaches setAssetStatus gets it (scan return, whole-line return)", async () => {
    for (const assetId of ["a1", undefined]) {
      const t = makeT();
      await seed(t);
      await checkin(t, "GOOD", assetId);
      expect((await asset(t))?.locationId).toBe("locK");
    }
  });

  test("the move is stamped on the kit's shelf (the one writer)", async () => {
    const t = makeT();
    await seed(t);
    await checkin(t);
    expect((await location(t, "locK"))?.lastMovementAt).toBeTruthy();
  });

  test("a kit with no location falls back to the default location", async () => {
    const t = makeT();
    await seed(t, { kitLocation: undefined });
    await checkin(t);
    expect((await asset(t))?.locationId).toBe("locD");
  });

  test("a unit returned under its OWN kit's line keeps the default location", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      const line = (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "loose")).unique())!;
      await ctx.db.patch(line._id, { kitId: "k1" });
    });
    await checkin(t);
    expect((await asset(t))?.locationId).toBe("locD");
  });

  test("a FORCE return of a borrowed unit goes back to the kit's location too", async () => {
    const t = makeT();
    await seed(t);
    await svc(t).mutation(api.warehouseOps.forceReturnAsset, { organizationId: ORG, assetId: "a1", userId: USER, now: NOW });
    const a = await asset(t);
    expect(a?.status).toBe("AVAILABLE");
    expect(a?.locationId).toBe("locK");
  });

  test("kit is no longer Incomplete after return", async () => {
    const t = makeT();
    await seed(t);
    const before = await kitState(t);
    expect(before?.key).toBe("INCOMPLETE");
    expect(before?.borrowed).toHaveLength(1);
    expect(before?.missing.some((m) => m.why === "borrowed")).toBe(true);
    await checkin(t);
    const after = await kitState(t);
    expect(after?.borrowed).toEqual([]);
    expect(after?.key).not.toBe("INCOMPLETE");
  });

  test("un-return restores the borrow", async () => {
    const t = makeT();
    await seed(t);
    await checkin(t);
    await svc(t).mutation(api.warehouseOps.unreturnItems, { organizationId: ORG, projectId: "p1", userId: USER, items: [{ lineItemId: "loose" }], now: NOW });
    const unit = await t.run(async (ctx) => ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", "loose")).first());
    expect(unit?.status).toBe("CHECKED_OUT");
    const state = await kitState(t);
    expect(state?.key).toBe("INCOMPLETE");
    expect(state?.borrowed).toHaveLength(1);
  });
  test("a borrowed kit member returned as an ACCESSORY (parent cascade) goes to the kit's location", async () => {
    const t = makeT();
    await seed(t);
    // a1 is now an accessory of a loose parent line (a0 on "par"), not the line it was on.
    await t.run(async (ctx) => {
      const old = (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "loose")).unique())!;
      await ctx.db.delete(old._id);
      const oldU = (await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "u-loose")).unique())!;
      await ctx.db.delete(oldU._id);
      await ctx.db.insert("assets", { id: "a0", organizationId: ORG, modelId: "m1", assetTag: "A-0", status: "CHECKED_OUT", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "loose", organizationId: ORG, projectId: "p1", versionId: "v-p1", assetId: "a0", modelId: "m1", quantity: 1, status: "CHECKED_OUT", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: "u-par", organizationId: ORG, lineItemId: "loose", ordinal: 1, assetId: "a0", status: "CHECKED_OUT", prepStatus: "PACKED" } as never);
      await ctx.db.insert("projectLineItems", { id: "acc", organizationId: ORG, projectId: "p1", versionId: "v-p1", assetId: "a1", modelId: "m1", quantity: 1, status: "CHECKED_OUT", isKitChild: true, childKind: "ACCESSORY", parentLineItemId: "loose", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: "u-acc", organizationId: ORG, lineItemId: "acc", ordinal: 1, assetId: "a1", parentUnitAssetId: "a0", status: "CHECKED_OUT", prepStatus: "PACKED" } as never);
    });
    await checkin(t, "GOOD", "a0");
    const a = await asset(t);
    expect(a?.status).toBe("AVAILABLE");
    expect(a?.locationId).toBe("locK");
  });
});
