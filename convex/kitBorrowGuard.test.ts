// @vitest-environment node
//
// One server guard on every path that puts a serialised asset on a line (Task 5): a kit member joins a loose line only
// through the pick-time borrow (`prepItems` with `borrowFromKit`), guarded by model / kit state / bookings; every other path
// refuses ASSET_IN_KIT unless the borrow is already on the line. The kit's catalogue contents never change.
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const SERVICE = { subject: "gearflow-service", svc: true };
const ACTOR = { userId: USER, userName: "U" };

const makeT = () => {
  const tc = convexTest(schema, modules);
  registerShardedCounter(tc, "shardedCounter");
  registerRateLimiter(tc, "rateLimiter");
  return tc;
};
type T = ReturnType<typeof makeT>;

type Seed = { kitStatus?: string; kitActive?: boolean; p1Dates?: boolean; p2Dates?: [number, number]; kitBooked?: boolean };

/** Kit k1 (member a1, model m1) booked on job p2 (days 0-2 by default). Job p1 has a LOOSE line `loose` of model m1 (days 1-3). */
async function seed(t: T, o: Seed = {}) {
  const { kitStatus = "AVAILABLE", kitActive = true, p1Dates = true, kitBooked = true } = o;
  const [s2, e2] = o.p2Dates ?? [NOW, NOW + 2 * DAY];
  await t.run(async (ctx) => {
    for (const p of ["p1", "p2"]) {
      const dates = p === "p1" ? (p1Dates ? { rentalStartDate: NOW + DAY, rentalEndDate: NOW + 3 * DAY } : {}) : { rentalStartDate: s2, rentalEndDate: e2 };
      await ctx.db.insert("projects", { id: p, organizationId: ORG, projectNumber: p === "p1" ? "1001" : "1002", name: `Job ${p}`, status: "CONFIRMED", isTemplate: false, liveVersionId: `v-${p}`, ...dates, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: `v-${p}`, organizationId: ORG, projectId: p, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    }
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: kitStatus, condition: "GOOD", isActive: kitActive, createdAt: NOW, updatedAt: NOW } as never);
    for (const m of ["m1", "m2"]) await ctx.db.insert("models", { id: m, organizationId: ORG, name: m, createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    await ctx.db.insert("projectLineItems", { id: "loose", organizationId: ORG, projectId: "p1", versionId: "v-p1", type: "EQUIPMENT", modelId: "m1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItems", { id: "wrong", organizationId: ORG, projectId: "p1", versionId: "v-p1", type: "EQUIPMENT", modelId: "m2", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
    await ctx.db.insert("projectLineItems", { id: "loose2", organizationId: ORG, projectId: "p1", versionId: "v-p1", type: "EQUIPMENT", modelId: "m1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
  });
  if (kitBooked) await svc(t).mutation(api.projectLineItems.createKitLineItem, { id: "kl2", organizationId: ORG, projectId: "p2", kitId: "k1", pricingMode: "KIT_PRICE", now: NOW });
}

const svc = (t: T) => t.withIdentity(SERVICE);
const prep = (t: T, lineItemId: string, borrowFromKit?: boolean) =>
  svc(t).mutation(api.checkRecordOps.prepItems, { organizationId: ORG, projectId: "p1", items: [{ lineItemId, assetId: "a1", ...(borrowFromKit === undefined ? {} : { borrowFromKit }) }], now: NOW, actor: ACTOR });
const deploy = (t: T, lineItemId: string) => svc(t).mutation(api.warehouseOps.checkoutItems, { organizationId: ORG, projectId: "p1", userId: USER, items: [{ lineItemId, assetId: "a1" }], includeAccessories: false, now: NOW });
const code = (c: string) => ({ data: { code: c } });
const unitsOf = (t: T, lineItemId: string) => t.run((ctx) => ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineItemId)).collect());

describe("pick-time borrow", () => {
  test("prep with borrowFromKit borrows (kit booked on a NON-overlapping job)", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await prep(t, "loose", true);
    const units = await unitsOf(t, "loose");
    expect(units.map((u) => [u.assetId, u.prepStatus])).toEqual([["a1", "PACKED"]]);
  });

  test("prep without borrowFromKit refuses ASSET_IN_KIT", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await expect(prep(t, "loose")).rejects.toMatchObject(code("ASSET_IN_KIT"));
    expect(await unitsOf(t, "loose")).toEqual([]);
  });

  test("kit booked on an overlapping job: KIT_BOOKED_ELSEWHERE", async () => {
    const t = makeT();
    await seed(t);
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("KIT_BOOKED_ELSEWHERE"));
    expect(await unitsOf(t, "loose")).toEqual([]);
  });

  test("kit booked on THIS job: refused ASSET_IN_KIT (one unit may not fill the kit slot and a loose line)", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await svc(t).mutation(api.projectLineItems.createKitLineItem, { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE", now: NOW });
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("ASSET_IN_KIT"));
    expect(await unitsOf(t, "loose")).toEqual([]);
  });

  test("prepping the KIT while a member is borrowed on another job: KIT_MEMBER_BORROWED, nothing packed", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await prep(t, "loose", true);
    const prepKit = svc(t).mutation(api.checkRecordOps.prepKitChildren, { organizationId: ORG, projectId: "p2", parentLineItemId: "kl2", now: NOW, actor: ACTOR });
    await expect(prepKit).rejects.toMatchObject(code("KIT_MEMBER_BORROWED"));
    const kitUnits = await t.run(async (ctx) => (await ctx.db.query("projectLineItemUnits").collect()).filter((u) => u.lineItemId !== "loose"));
    expect(kitUnits.filter((u) => u.prepStatus === "PACKED")).toEqual([]);
    // Batch: the kit is skipped with a per-item error, nothing packed.
    const res = await svc(t).mutation(api.checkRecordOps.prepKitsBatch, { organizationId: ORG, projectId: "p2", parentLineItemIds: ["kl2"], now: NOW, actor: ACTOR });
    expect(res.succeeded).toEqual([]);
    expect(res.errors).toHaveLength(1);
  });

  test("prepping a kit whose member is NOT borrowed still works", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await svc(t).mutation(api.checkRecordOps.prepKitChildren, { organizationId: ORG, projectId: "p2", parentLineItemId: "kl2", now: NOW, actor: ACTOR });
    const kitUnits = await t.run(async (ctx) => (await ctx.db.query("projectLineItemUnits").collect()).filter((u) => u.assetId === "a1"));
    expect(kitUnits.map((u) => u.prepStatus)).toEqual(["PACKED"]);
  });

  test("kit out: KIT_UNAVAILABLE", async () => {
    const t = makeT();
    await seed(t, { kitStatus: "CHECKED_OUT", kitBooked: false });
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("KIT_UNAVAILABLE"));
  });

  test("retired kit (inactive): KIT_UNAVAILABLE", async () => {
    const t = makeT();
    await seed(t, { kitActive: false, kitBooked: false });
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("KIT_UNAVAILABLE"));
  });

  test("different model: KIT_BORROW_MODEL_MISMATCH", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await expect(prep(t, "wrong", true)).rejects.toMatchObject(code("KIT_BORROW_MODEL_MISMATCH"));
  });

  test("dateless job + kit booked anywhere: refused", async () => {
    const t = makeT();
    await seed(t, { p1Dates: false, p2Dates: [NOW + 100 * DAY, NOW + 101 * DAY] });
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("KIT_BOOKED_ELSEWHERE"));
  });

  test("dateless job + kit not booked: allowed", async () => {
    const t = makeT();
    await seed(t, { p1Dates: false, kitBooked: false });
    await prep(t, "loose", true);
    expect((await unitsOf(t, "loose")).length).toBe(1);
  });

  test("a second member already borrowed elsewhere does not block borrowing this one", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY], kitBooked: false });
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: USER });
      await ctx.db.insert("projectLineItems", { id: "other", organizationId: ORG, projectId: "p2", versionId: "v-p2", assetId: "a2", modelId: "m1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: "u-other", organizationId: ORG, lineItemId: "other", ordinal: 1, assetId: "a2", status: "PREPPED", prepStatus: "PACKED" } as never);
    });
    await prep(t, "loose", true);
    expect((await unitsOf(t, "loose")).length).toBe(1);
  });

  test("catalogue untouched: asset.kitId and kitSerializedItems unchanged after borrow", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await prep(t, "loose", true);
    const { asset, members } = await t.run(async (ctx) => ({
      asset: await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).unique(),
      members: await ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", "k1")).collect(),
    }));
    expect(asset?.kitId).toBe("k1");
    expect(members.map((m) => m.assetId)).toEqual(["a1"]);
  });
});

describe("every other path", () => {
  const borrowed = async (t: T) => {
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await prep(t, "loose", true);
  };

  test("deploy of an already-borrowed unit via checkOutItems is allowed", async () => {
    const t = makeT();
    await borrowed(t);
    await deploy(t, "loose");
    expect((await unitsOf(t, "loose"))[0]?.status).toBe("CHECKED_OUT");
  });

  test("checkOutItems of a not-borrowed kit member: ASSET_IN_KIT", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await expect(deploy(t, "loose")).rejects.toMatchObject(code("ASSET_IN_KIT"));
  });

  test("re-prepping the borrowed unit without the flag is allowed (already on the line)", async () => {
    const t = makeT();
    await borrowed(t);
    await prep(t, "loose");
    expect((await unitsOf(t, "loose")).length).toBe(1);
  });

  test("reassign a kit line's member unit onto a loose line: ASSET_IN_KIT", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    // The unit sits on the kit's own member line (p1), then a reassign tries to move it onto a loose line.
    await t.run(async (ctx) => {
      await ctx.db.insert("projectLineItems", { id: "klp1", organizationId: ORG, projectId: "p1", versionId: "v-p1", type: "EQUIPMENT", kitId: "k1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "kc1", organizationId: ORG, projectId: "p1", versionId: "v-p1", type: "EQUIPMENT", modelId: "m1", assetId: "a1", parentLineItemId: "klp1", kitId: "k1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: "u-kc1", organizationId: ORG, lineItemId: "kc1", ordinal: 1, assetId: "a1", status: "CONFIRMED" } as never);
    });
    await expect(svc(t).mutation(api.warehouseOps.reassignSerialisedUnit, { organizationId: ORG, unitId: "u-kc1", targetLineItemId: "loose" })).rejects.toMatchObject(code("ASSET_IN_KIT"));
  });

  test("quickAdd of a kit member: ASSET_IN_KIT and no line is left behind", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await expect(
      svc(t).mutation(api.warehouseOps.quickAdd, { organizationId: ORG, projectId: "p1", modelId: "m1", assetId: "a1", userId: USER, now: NOW }),
    ).rejects.toMatchObject(code("ASSET_IN_KIT"));
    const lines = await t.run((ctx) => ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", "a1")).collect());
    expect(lines).toEqual([]);
  });
});

describe("one unit, one job", () => {
  /** a1 already packed on job p3's loose line (a borrow); p3 spans `dates` (or none). */
  const heldByP3 = async (t: T, dates?: [number, number]) => {
    await seed(t, { p2Dates: [NOW + 50 * DAY, NOW + 51 * DAY] });
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p3", organizationId: ORG, projectNumber: "1003", name: "Job p3", status: "CONFIRMED", isTemplate: false, liveVersionId: "v-p3", ...(dates ? { rentalStartDate: dates[0], rentalEndDate: dates[1] } : {}), createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectVersions", { id: "v-p3", organizationId: ORG, projectId: "p3", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
      await ctx.db.insert("projectLineItems", { id: "loose3", organizationId: ORG, projectId: "p3", versionId: "v-p3", type: "EQUIPMENT", assetId: "a1", modelId: "m1", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItemUnits", { id: "u-loose3", organizationId: ORG, lineItemId: "loose3", ordinal: 1, assetId: "a1", status: "PREPPED", prepStatus: "PACKED" } as never);
    });
  };

  test("a unit borrowed by an overlapping job cannot be borrowed again: KIT_MEMBER_BORROWED naming the job", async () => {
    const t = makeT();
    await heldByP3(t, [NOW, NOW + 2 * DAY]);
    await expect(prep(t, "loose", true)).rejects.toMatchObject({ data: { code: "KIT_MEMBER_BORROWED", message: "Kit KIT-1: A-1 is on job #1003" } });
    expect(await unitsOf(t, "loose")).toEqual([]);
  });

  test("a dateless holder refuses too", async () => {
    const t = makeT();
    await heldByP3(t);
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("KIT_MEMBER_BORROWED"));
  });

  test("a non-overlapping holder does not block", async () => {
    const t = makeT();
    await heldByP3(t, [NOW + 20 * DAY, NOW + 22 * DAY]);
    await prep(t, "loose", true);
    expect((await unitsOf(t, "loose")).length).toBe(1);
  });
});

describe("fail closed when a read is cut", () => {
  const manyUnits = (t: T, assetId: string) =>
    t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) await ctx.db.insert("projectLineItemUnits", { id: `bulk-${assetId}-${i}`, organizationId: ORG, lineItemId: `nowhere-${i}`, ordinal: 1, assetId, status: "CONFIRMED" } as never);
    });

  test("the asset's own borrow read cut: ASSET_IN_KIT (never a silent borrow)", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await manyUnits(t, "a1");
    await expect(prep(t, "loose", true)).rejects.toMatchObject(code("ASSET_IN_KIT"));
    expect(await unitsOf(t, "loose")).toEqual([]);
  });

  test("another member's borrow read cut: KIT_BOOKED_ELSEWHERE 'could not check its bookings'", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await t.run(async (ctx) => {
      await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m1", assetTag: "A-2", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("kitSerializedItems", { id: "ks2", organizationId: ORG, kitId: "k1", assetId: "a2", addedById: USER });
    });
    await manyUnits(t, "a2");
    await expect(prep(t, "loose", true)).rejects.toMatchObject({ data: { code: "KIT_BOOKED_ELSEWHERE", message: "Kit KIT-1: could not check its bookings, try again" } });
  });
});

describe("nested kits", () => {
  test("an outer kit's line tree deploys a member of an inner kit nested in it (not ASSET_IN_KIT)", async () => {
    const t = makeT();
    await seed(t, { kitBooked: false });
    await t.run(async (ctx) => {
      await ctx.db.insert("kits", { id: "kOut", organizationId: ORG, assetTag: "KIT-OUT", name: "Outer", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "lOut", organizationId: ORG, projectId: "p1", versionId: "v-p1", kitId: "kOut", type: "EQUIPMENT", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "lIn", organizationId: ORG, projectId: "p1", versionId: "v-p1", parentLineItemId: "lOut", kitId: "k1", isKitChild: true, type: "EQUIPMENT", status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
      await ctx.db.insert("projectLineItems", { id: "mem", organizationId: ORG, projectId: "p1", versionId: "v-p1", parentLineItemId: "lIn", assetId: "a1", modelId: "m1", isKitChild: true, type: "EQUIPMENT", quantity: 1, status: "CONFIRMED", createdAt: NOW, updatedAt: NOW } as never);
    });
    await deploy(t, "mem");
    expect((await unitsOf(t, "mem"))[0]?.status).toBe("CHECKED_OUT");
  });
});

describe("the check-form pack carries the confirmed borrow", () => {
  const pack = (t: T, borrowFromKit?: boolean) =>
    t.withIdentity({ subject: USER, orgId: ORG, role: "admin" }).mutation(api.checkRecordWrites.completeCheckAndPack, {
      orgId: ORG, projectId: "p1", lineItemId: "loose", assetId: "a1", ...(borrowFromKit ? { borrowFromKit } : {}),
      checks: [{ recordId: "r1", checkItemId: "ci1", result: "PASS" as const }], maintenancePlan: [], incidentPlan: [], auditId: "au1", now: NOW, actor: ACTOR,
    });
  const seedChecks = (t: T) => t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "mem1", organizationId: ORG, userId: USER, role: "admin" });
    await ctx.db.insert("users", { id: USER, name: "U", email: "u@x.com" });
    await ctx.db.insert("checkItems", { id: "ci1", organizationId: ORG, label: "Visual", type: "PASS_FAIL", createdAt: NOW, updatedAt: NOW });
  });

  test("with borrowFromKit the unit is packed; without it ASSET_IN_KIT", async () => {
    const t = makeT();
    await seed(t, { p2Dates: [NOW + 10 * DAY, NOW + 12 * DAY] });
    await seedChecks(t);
    await expect(pack(t)).rejects.toMatchObject(code("ASSET_IN_KIT"));
    await pack(t, true);
    expect((await unitsOf(t, "loose")).map((u) => [u.assetId, u.prepStatus])).toEqual([["a1", "PACKED"]]);
  });
});
