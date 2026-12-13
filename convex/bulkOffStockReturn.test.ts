// @vitest-environment node
import { convexTest, type TestConvex } from "convex-test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { returnLineUnits } from "./lib/fulfillment";

type T = TestConvex<typeof schema>;

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const NOW = 1_700_000_000_000;

/**
 * A bulk unit returned MISSING or DAMAGED comes OFF stock (`totalQuantity`) until it is marked
 * found / repaired, and every reverse that wipes the return record puts exactly that count back
 * (`convex/lib/bulkOffStock.ts`). Before this, both were released to the shelf like a good one,
 * so "1 mic belt missing" left the stock count unchanged and a broken one could be booked.
 */
async function seed(t: T, opts: { out: number; total?: number; available?: number; isKitChild?: boolean }) {
  const total = opts.total ?? 20;
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig",
      status: "CHECKED_OUT", isTemplate: false, createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "Mic belt", assetType: "BULK", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("bulkAssets", {
      id: "ba1", organizationId: ORG, assetTag: "BELT", modelId: "m1", isActive: true, status: "ACTIVE",
      totalQuantity: total, availableQuantity: opts.available ?? total - opts.out,
    });
    await ctx.db.insert("projectLineItems", {
      id: "bl", organizationId: ORG, projectId: "p1", type: "EQUIPMENT",
      status: "CHECKED_OUT", isKitChild: opts.isKitChild ?? false, isOptional: false,
      bulkAssetId: "ba1", quantity: opts.out, checkedOutQuantity: opts.out, returnedQuantity: 0, sortOrder: 0,
      createdAt: NOW, updatedAt: NOW,
    });
    await ctx.db.insert("projectLineItemUnits", {
      id: "u1", organizationId: ORG, lineItemId: "bl", ordinal: 1, bulkAssetId: "ba1",
      quantity: opts.out, returnedQuantity: 0, status: "CHECKED_OUT", prepStatus: "PACKED", createdAt: NOW, updatedAt: NOW,
    });
  });
}

const bulk = (t: T) => t.run(async (ctx) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", "ba1")).unique());
const unit = (t: T) => t.run(async (ctx) => ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "u1")).unique());

function makeT(): T {
  const t = convexTest(schema, modules);
  registerShardedCounter(t, "shardedCounter");
  return t;
}

const ret = (t: T, returnCondition: "GOOD" | "DAMAGED" | "MISSING", quantity: number) =>
  t.run((ctx) => returnLineUnits(ctx, {
    organizationId: ORG, projectId: "p1", lineItemId: "bl", bulkAssetId: "ba1",
    returnCondition, quantity, userId: "user_1", defaultLocationId: null,
  }));

describe("missing bulk returns come off stock", () => {
  test("9 good + 1 missing: total drops by 1, only 9 go back on the shelf", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "GOOD", 9);
    await ret(t, "MISSING", 1);
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(19);
    expect(b?.missingQuantity).toBe(1);
    expect(b?.availableQuantity).toBe(19); // 10 on the shelf + 9 back
    const u = await unit(t);
    expect(u?.returnedQuantity).toBe(10);
    expect(u?.missingQuantity).toBe(1);
    expect(u?.status).toBe("RETURNED");
  });

  test("a later missing return accumulates on the unit and the asset", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "MISSING", 1);
    await ret(t, "GOOD", 7);
    await ret(t, "MISSING", 2);
    expect((await unit(t))?.missingQuantity).toBe(3);
    const b = await bulk(t);
    expect(b?.missingQuantity).toBe(3);
    expect(b?.totalQuantity).toBe(17);
    expect(b?.availableQuantity).toBe(17);
  });

  test("Move to Out (unreturn) puts the missing back on total and re-consumes only what came back", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "GOOD", 9);
    await ret(t, "MISSING", 1);
    const { unreturnItemsCore } = await import("./warehouseOps");
    await t.run((ctx) => unreturnItemsCore(ctx, { organizationId: ORG, projectId: "p1", userId: "user_1", items: [{ lineItemId: "bl" }], now: NOW }));
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.missingQuantity ?? 0).toBe(0);
    expect(b?.availableQuantity).toBe(10); // back to the pre-return state
    const u = await unit(t);
    expect(u?.status).toBe("CHECKED_OUT");
    expect(u?.missingQuantity ?? 0).toBe(0);
  });

  test("Move to Prepped on a part-returned unit puts its missing back on total AND the shelf", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "MISSING", 4); // 6 still out
    const { undeployItemsCore } = await import("./warehouseOps");
    await t.run((ctx) => undeployItemsCore(ctx, { organizationId: ORG, projectId: "p1", userId: "user_1", items: [{ lineItemId: "bl" }], now: NOW }));
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.missingQuantity ?? 0).toBe(0);
    expect(b?.availableQuantity).toBe(20);
  });

  test("a kit-child line keeps the legacy behaviour (no missing bookkeeping)", async () => {
    const t = makeT();
    await seed(t, { out: 10, isKitChild: true });
    await ret(t, "MISSING", 1);
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.missingQuantity ?? 0).toBe(0);
    expect((await unit(t))?.missingQuantity ?? 0).toBe(0);
  });
});

describe("damaged bulk returns come off stock", () => {
  test("8 good + 2 damaged: total drops by 2, only 8 go back on the shelf", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "GOOD", 8);
    await ret(t, "DAMAGED", 2);
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(18);
    expect(b?.damagedQuantity).toBe(2);
    expect(b?.missingQuantity ?? 0).toBe(0);
    expect(b?.availableQuantity).toBe(18);
    const u = await unit(t);
    expect(u?.damagedQuantity).toBe(2);
    expect(u?.status).toBe("RETURNED");
  });

  test("damaged and missing on one unit both reverse exactly on Move to Out", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "DAMAGED", 2);
    await ret(t, "MISSING", 1);
    await ret(t, "GOOD", 7);
    let b = await bulk(t);
    expect(b?.totalQuantity).toBe(17);
    expect(b?.availableQuantity).toBe(17);
    const { unreturnItemsCore } = await import("./warehouseOps");
    await t.run((ctx) => unreturnItemsCore(ctx, { organizationId: ORG, projectId: "p1", userId: "user_1", items: [{ lineItemId: "bl" }], now: NOW }));
    b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.damagedQuantity ?? 0).toBe(0);
    expect(b?.missingQuantity ?? 0).toBe(0);
    expect(b?.availableQuantity).toBe(10);
    expect((await unit(t))?.damagedQuantity ?? 0).toBe(0);
  });

  test("Move to Prepped puts damaged back on total and the shelf", async () => {
    const t = makeT();
    await seed(t, { out: 10 });
    await ret(t, "DAMAGED", 3);
    const { undeployItemsCore } = await import("./warehouseOps");
    await t.run((ctx) => undeployItemsCore(ctx, { organizationId: ORG, projectId: "p1", userId: "user_1", items: [{ lineItemId: "bl" }], now: NOW }));
    const b = await bulk(t);
    expect(b?.totalQuantity).toBe(20);
    expect(b?.damagedQuantity ?? 0).toBe(0);
    expect(b?.availableQuantity).toBe(20);
  });

  test("a kit-child line keeps the legacy behaviour (no damaged bookkeeping)", async () => {
    const t = makeT();
    await seed(t, { out: 10, isKitChild: true });
    await ret(t, "DAMAGED", 1);
    expect((await bulk(t))?.totalQuantity).toBe(20);
    expect((await unit(t))?.damagedQuantity ?? 0).toBe(0);
  });
});
