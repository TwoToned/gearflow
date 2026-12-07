// @vitest-environment node
//
// Kit accessories (Part 2, Task 12): the warehouse moves a kit's extras (ACCESSORY children of the KIT PARENT line)
// exactly once — through the accessory cascade, never also through the member cascade.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { kitCustomAccessoryKey } from "./lib/fulfillment";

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
const SERVICE = { subject: "gearflow-service", svc: true };
const asUser = { subject: USER, orgId: ORG };
const ACTOR = { userId: USER, userName: "Al" };

async function seed(t: T, opts: { extras?: boolean } = { extras: true }) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "manager" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", isTemplate: false, liveVersionId: "v-p1", createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    await ctx.db.insert("models", { id: "par", organizationId: ORG, name: "PAR", dailyRate: 40, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "cable", organizationId: ORG, name: "Cable", dailyRate: 5, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Rack", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "par", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: USER });
    // A bulk MEMBER (leaves the pool when added to a kit: availableQuantity already reduced) ...
    await ctx.db.insert("bulkAssets", { id: "bMem", organizationId: ORG, modelId: "cable", assetTag: "B-M", totalQuantity: 20, availableQuantity: 17, isActive: true });
    await ctx.db.insert("kitBulkItems", { id: "kb1", organizationId: ORG, kitId: "k1", bulkAssetId: "bMem", quantity: 3, addedById: USER });
    // ... and stock extras on the shelf.
    await ctx.db.insert("bulkAssets", { id: "bDef", organizationId: ORG, modelId: "cable", assetTag: "B-D", totalQuantity: 20, availableQuantity: 20, isActive: true });
    await ctx.db.insert("bulkAssets", { id: "bOpt", organizationId: ORG, modelId: "cable", assetTag: "B-O", totalQuantity: 20, availableQuantity: 20, isActive: true });
    if (opts.extras) {
      const row = { organizationId: ORG, kitId: "k1", addedById: USER } as const;
      await ctx.db.insert("kitAccessories", { ...row, id: "ka-def", bulkAssetId: "bDef", quantity: 2 });
      await ctx.db.insert("kitAccessories", { ...row, id: "ka-opt", bulkAssetId: "bOpt", quantity: 1, inclusion: "OPTIONAL" });
      await ctx.db.insert("kitAccessories", { ...row, id: "ka-txt", name: "Cloth", quantity: 1 });
    }
  });
  await t.withIdentity(SERVICE).mutation(api.projectLineItems.createKitLineItem, { id: "kl1", organizationId: ORG, projectId: "p1", kitId: "k1", pricingMode: "KIT_PRICE", now: NOW });
}

const base = { organizationId: ORG, projectId: "p1", userId: USER, kitId: "k1", now: NOW };
const svc = (t: T) => t.withIdentity(SERVICE);
const prep = (t: T) => svc(t).mutation(api.checkRecordOps.prepKitChildren, { organizationId: ORG, projectId: "p1", parentLineItemId: "kl1", now: NOW, actor: { userId: USER, userName: "Al" } as never });
const out = (t: T) => svc(t).mutation(api.warehouseOps.checkoutKit, base);
const back = (t: T) => svc(t).mutation(api.warehouseOps.checkinKit, { ...base, returnCondition: "GOOD" });
const undeploy = (t: T) => svc(t).mutation(api.warehouseOps.undeployKit, base);
const unreturn = (t: T) => svc(t).mutation(api.warehouseOps.unreturnKit, base);

const extraLines = (t: T) =>
  t.run(async (ctx) => (await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect()).filter((c) => c.childKind === "ACCESSORY"));
const unitsOf = (t: T, lineId: string) =>
  t.run(async (ctx) => ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineId)).collect());
const extra = async (t: T, key: string) => {
  const line = (await extraLines(t)).find((c) => (c.bulkAssetId ?? c.customAccessoryKey) === key)!;
  return { line, units: await unitsOf(t, line.id) };
};
const bulkAvail = (t: T, id: string) => t.run(async (ctx) => (await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).unique())?.availableQuantity);
const assetStatus = (t: T) => t.run(async (ctx) => (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "a1")).unique())?.status);
const CLOTH = kitCustomAccessoryKey("ka-txt");

describe("kit extras in the warehouse", () => {
  test("deploy + return moves a stock extra's bulk count exactly once", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    // Prep packs the extras with verify circles: one PACKED unit each, carrying the line quantity.
    let cable = await extra(t, "bDef");
    expect(cable.units).toHaveLength(1);
    expect(cable.units[0]).toMatchObject({ quantity: 2, prepStatus: "PACKED" });
    expect(cable.units[0].parentUnitAssetId).toBeUndefined();

    await out(t);
    cable = await extra(t, "bDef");
    expect(cable.units).toHaveLength(1);
    expect(cable.units[0]).toMatchObject({ status: "CHECKED_OUT", quantity: 2 });
    expect(cable.line).toMatchObject({ status: "CHECKED_OUT", checkedOutQuantity: 2 });
    // The kit's own accessory cascade never touches the shelf count (a stock extra is a booking, not a pool draw),
    // and the member cascade must not add a second move either.
    expect(await bulkAvail(t, "bDef")).toBe(20);
    expect(await bulkAvail(t, "bMem")).toBe(17);

    await back(t);
    cable = await extra(t, "bDef");
    expect(cable.units).toHaveLength(1);
    expect(cable.units[0]).toMatchObject({ status: "RETURNED", returnedQuantity: 2 });
    expect(cable.line).toMatchObject({ status: "RETURNED", returnedQuantity: 2 });
    expect(await bulkAvail(t, "bDef")).toBe(20);
    expect(await bulkAvail(t, "bMem")).toBe(17);
  });

  test("a text extra has units but no stock: it deploys and returns with the kit and touches no asset", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    let cloth = await extra(t, CLOTH);
    expect(cloth.units).toHaveLength(1);
    expect(cloth.units[0]).toMatchObject({ prepStatus: "PACKED" });
    expect(cloth.units[0].assetId).toBeUndefined();
    expect(cloth.units[0].bulkAssetId).toBeUndefined();
    await out(t);
    cloth = await extra(t, CLOTH);
    expect(cloth.units.map((u) => u.status)).toEqual(["CHECKED_OUT"]);
    expect(cloth.line.status).toBe("CHECKED_OUT");
    await back(t);
    cloth = await extra(t, CLOTH);
    expect(cloth.units.map((u) => u.status)).toEqual(["RETURNED"]);
    expect(cloth.line.status).toBe("RETURNED");
  });

  test("undeploy and unreturn reverse the extras", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    await out(t);
    await undeploy(t);
    for (const key of ["bDef", CLOTH]) {
      const e = await extra(t, key);
      expect(e.units).toHaveLength(1);
      expect(e.units[0]).toMatchObject({ status: "CONFIRMED", prepStatus: "PACKED" });
      expect(e.line).toMatchObject({ status: "PREPPED", checkedOutQuantity: 0 });
    }
    await out(t);
    await back(t);
    await unreturn(t);
    for (const key of ["bDef", CLOTH]) {
      const e = await extra(t, key);
      expect(e.units).toHaveLength(1);
      expect(e.units[0]).toMatchObject({ status: "CHECKED_OUT" });
      expect(e.line).toMatchObject({ status: "CHECKED_OUT" });
    }
    expect(await bulkAvail(t, "bDef")).toBe(20);
  });

  test("an unprepped Default extra has no packed unit (the state the client deploy gate reads); skipping asks a reason and Undo restores it", async () => {
    const t = makeT();
    await seed(t);
    const cable = await extra(t, "bDef");
    expect(cable.line.prepStatus).not.toBe("PACKED");
    expect(cable.units.filter((u) => u.prepStatus === "PACKED")).toHaveLength(0);

    const skip = (over: Record<string, unknown> = {}, auditId = "s1") =>
      t.withIdentity(asUser).mutation(api.lineItemWrites.setAccessoryExcludedNative, {
        id: "kl1", organizationId: ORG, accessoryId: "bDef", exclude: true, reason: "Client brings their own", actor: ACTOR, auditId, now: NOW, ...over,
      });
    await expect(skip({ reason: undefined })).rejects.toThrow();
    expect(await skip()).toEqual({ ok: true, changed: true });
    expect((await extraLines(t)).map((c) => c.bulkAssetId ?? c.customAccessoryKey)).not.toContain("bDef");
    // Undo restores it through the same audit row.
    await t.withIdentity(asUser).mutation(api.lineItemWrites.undoSetAccessoryExcludedNative, { id: "kl1", organizationId: ORG, auditId: "s1", actor: ACTOR, now: NOW });
    expect((await extraLines(t)).map((c) => c.bulkAssetId ?? c.customAccessoryKey)).toContain("bDef");
    // A text extra and an OPTIONAL one are skippable / packable by key too; a foreign key is not.
    expect(await skip({ accessoryId: CLOTH, auditId: "s2" })).toEqual({ ok: true, changed: true });
    expect(await skip({ accessoryId: "bOpt", exclude: false, reason: undefined, auditId: "s3" })).toEqual({ ok: true, changed: true });
    await expect(skip({ accessoryId: "bMem", auditId: "s4" })).rejects.toThrow();
  });

  test("a packed kit extra cannot be skipped", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    await expect(
      t.withIdentity(asUser).mutation(api.lineItemWrites.setAccessoryExcludedNative, {
        id: "kl1", organizationId: ORG, accessoryId: "bDef", exclude: true, reason: "x", actor: ACTOR, auditId: "s9", now: NOW,
      }),
    ).rejects.toThrow(/packed/i);
  });

  test("force-returning a deployed kit returns its extras' units and keeps the extra lines RETURNED", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    await out(t);
    await svc(t).mutation(api.warehouseOps.forceReturnKit, { organizationId: ORG, kitId: "k1", userId: USER, now: NOW });
    const cable = await extra(t, "bDef");
    expect(cable.units).toHaveLength(1);
    expect(cable.units[0]).toMatchObject({ status: "RETURNED", returnedQuantity: 2 });
    expect(cable.line).toMatchObject({ status: "RETURNED", returnedQuantity: 2 });
    const cloth = await extra(t, CLOTH);
    expect(cloth.units.map((u) => u.status)).toEqual(["RETURNED"]);
    expect(cloth.line.status).toBe("RETURNED");
  });

  test("deploy gate mixed Pack / Leave: only the marked extra packs, and the Leave extra stays behind on deploy", async () => {
    const t = makeT();
    await seed(t);
    await prep(t);
    // Both extras read unpacked again (as for an extra added after the kit was prepped).
    const cableLine = (await extra(t, "bDef")).line;
    const clothLine = (await extra(t, CLOTH)).line;
    await t.run(async (ctx) => {
      for (const id of [cableLine.id, clothLine.id]) {
        for (const u of await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", id)).collect()) {
          await ctx.db.patch(u._id, { prepStatus: "PENDING" });
        }
        const l = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
        await ctx.db.patch(l!._id, { prepStatus: "PENDING" });
      }
    });

    // "Pack now" on the cable only: the narrowed kit-extras pack.
    const res = await svc(t).mutation(api.checkRecordOps.prepItems, {
      organizationId: ORG, projectId: "p1", now: NOW, actor: ACTOR as never,
      items: [{ lineItemId: "kl1", accessoriesOnly: true, includeAccessoryIds: [cableLine.id] }],
    });
    expect(res.packedAccessoryLineIds).toEqual([cableLine.id]);
    expect((await extra(t, "bDef")).units[0].prepStatus).toBe("PACKED");
    expect((await extra(t, CLOTH)).units.every((u) => u.prepStatus !== "PACKED")).toBe(true);
    // The kit line keeps its own prep state (no rollup over a unit-less kit line).
    const kit = await t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "kl1")).unique());
    expect(kit?.prepStatus).toBe("PACKED");

    // "Leave" on the cloth: the kit deploys without it.
    const out2 = await svc(t).mutation(api.warehouseOps.checkoutKitsBatch, {
      organizationId: ORG, projectId: "p1", userId: USER, kitIds: ["k1"], leaveAccessoryLineIds: [clothLine.id], now: NOW,
    });
    expect(out2.succeeded).toEqual(["k1"]);
    const cable = await extra(t, "bDef");
    expect(cable.units.map((u) => u.status)).toEqual(["CHECKED_OUT"]);
    expect(cable.line.status).toBe("CHECKED_OUT");
    const cloth = await extra(t, CLOTH);
    expect(cloth.units.every((u) => u.status !== "CHECKED_OUT")).toBe(true);
    expect(cloth.line.status).not.toBe("CHECKED_OUT");
  });

  test("a narrowed kit-extras pack refuses a kit that is not prepped yet", async () => {
    const t = makeT();
    await seed(t);
    const cableLine = (await extra(t, "bDef")).line;
    await expect(
      svc(t).mutation(api.checkRecordOps.prepItems, {
        organizationId: ORG, projectId: "p1", now: NOW, actor: ACTOR as never,
        items: [{ lineItemId: "kl1", accessoriesOnly: true, includeAccessoryIds: [cableLine.id] }],
      }),
    ).rejects.toThrow(/Prep the kit/);
  });

  test("kit without extras behaves as before", async () => {
    const t = makeT();
    await seed(t, { extras: false });
    expect(await extraLines(t)).toHaveLength(0);
    await prep(t);
    await out(t);
    const snap = async () => ({
      asset: await assetStatus(t),
      units: await t.run(async (ctx) => {
        const kids = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", "kl1")).collect();
        const rows: Array<{ s?: string; q?: number; r?: number }> = [];
        for (const c of kids) for (const u of await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", c.id)).collect()) rows.push({ s: u.status, q: u.quantity, r: u.returnedQuantity });
        return rows.sort((x, y) => (x.q ?? 0) - (y.q ?? 0));
      }),
      mem: await bulkAvail(t, "bMem"),
    });
    expect(await snap()).toEqual({ asset: "CHECKED_OUT", units: [{ s: "CHECKED_OUT", q: 1, r: 0 }, { s: "CHECKED_OUT", q: 3, r: 0 }], mem: 17 });
    await back(t);
    expect(await snap()).toEqual({ asset: "AVAILABLE", units: [{ s: "RETURNED", q: 1, r: 1 }, { s: "RETURNED", q: 3, r: 3 }], mem: 17 });
  });
});
