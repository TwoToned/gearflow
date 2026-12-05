// @vitest-environment node
//
// "Borrowed" is DERIVED from unit rows: a serialised kit member packed (or out) on a line that is NOT under its own kit.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "../schema";
import { isBorrowUnit, loadBorrowedMembers, loadBorrowsForAsset } from "./kitBorrow";
import { ReadBudget, unlimitedBudget } from "./readBudget";

const modules = import.meta.glob("../**/*.ts");
const ORG = "org_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;

const makeT = () => convexTest(schema, modules);
type T = ReturnType<typeof makeT>;

type UnitOpts = { status?: "CONFIRMED" | "PREPPED" | "CHECKED_OUT" | "RETURNED" | "CANCELLED"; prepStatus?: "PACKED"; under?: "own" | "loose"; end?: number };

/** Kit k1 holds asset a1. Job p2 holds a unit of a1 on either its own kit line (kl-own, kitId k1) or a loose line. */
async function seed(t: T, o: UnitOpts = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "2042", name: "Gala", status: "CONFIRMED", isTemplate: false, liveVersionId: "v-p2", rentalStartDate: NOW - 3 * DAY, rentalEndDate: o.end ?? NOW + 3 * DAY, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "KIT-1", name: "Lighting", status: "AVAILABLE", condition: "GOOD", isActive: true, createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("models", { id: "m1", organizationId: ORG, name: "PAR", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m1", assetTag: "A-1", status: "AVAILABLE", condition: "GOOD", isActive: true, kitId: "k1", createdAt: NOW, updatedAt: NOW });
    await ctx.db.insert("kitSerializedItems", { id: "ks1", organizationId: ORG, kitId: "k1", assetId: "a1", addedById: "u1" });
    const base = { organizationId: ORG, projectId: "p2", versionId: "v-p2", quantity: 1, createdAt: NOW, updatedAt: NOW } as const;
    const loose = o.under !== "own";
    if (!loose) {
      await ctx.db.insert("projectLineItems", { ...base, id: "kl-own", kitId: "k1" } as never);
      await ctx.db.insert("projectLineItems", { ...base, id: "l1", assetId: "a1", isKitChild: true, parentLineItemId: "kl-own" } as never);
    } else {
      await ctx.db.insert("projectLineItems", { ...base, id: "l1", assetId: "a1" } as never);
    }
    await ctx.db.insert("projectLineItemUnits", { id: "u-1", organizationId: ORG, lineItemId: "l1", ordinal: 1, assetId: "a1", status: o.status ?? "PREPPED", ...(o.prepStatus === undefined ? { prepStatus: "PACKED" as const } : { prepStatus: o.prepStatus }) } as never);
  });
}
const load = (t: T, budget = unlimitedBudget()) => t.run((ctx) => loadBorrowedMembers(ctx, ORG, "k1", budget, NOW));

describe("isBorrowUnit", () => {
  test("pure rule", () => {
    expect(isBorrowUnit({ status: "PREPPED", prepStatus: "PACKED" }, false)).toBe(true);
    expect(isBorrowUnit({ status: "CHECKED_OUT" }, false)).toBe(true);
    expect(isBorrowUnit({ status: "PREPPED", prepStatus: "PACKED" }, true)).toBe(false);
    expect(isBorrowUnit({ status: "RETURNED", prepStatus: "PACKED" }, false)).toBe(false);
    expect(isBorrowUnit({ status: "CONFIRMED" }, false)).toBe(false);
  });
});

describe("loadBorrowedMembers", () => {
  test("packed unit on a loose line of another job is a borrow", async () => {
    const t = makeT();
    await seed(t);
    const r = await load(t);
    expect(r).toEqual([{ assetId: "a1", assetTag: "A-1", unitId: "u-1", lineItemId: "l1", projectId: "p2", projectNumber: "2042", projectName: "Gala", holdStart: NOW - 3 * DAY, holdEnd: NOW + 3 * DAY }]);
  });

  test("unit under the kit's own parent line is not a borrow", async () => {
    const t = makeT();
    await seed(t, { under: "own" });
    expect(await load(t)).toEqual([]);
  });

  test("cancelled or unpacked unit is not a borrow", async () => {
    for (const o of [{ status: "CANCELLED" as const }, { status: "RETURNED" as const }, { status: "CONFIRMED" as const, prepStatus: undefined }]) {
      const t = makeT();
      await seed(t, o);
      if (o.status === "CONFIRMED") await t.run(async (ctx) => { const u = await ctx.db.query("projectLineItemUnits").first(); await ctx.db.patch(u!._id, { prepStatus: undefined }); });
      expect(await load(t)).toEqual([]);
    }
  });

  test("overdue: holdEnd is now when the job ended but the unit is out", async () => {
    const t = makeT();
    await seed(t, { status: "CHECKED_OUT", end: NOW - 2 * DAY });
    const r = await load(t);
    expect(r?.[0].holdEnd).toBe(NOW);
  });

  test("budget cut returns null", async () => {
    const t = makeT();
    await seed(t);
    expect(await load(t, new ReadBudget(1))).toBeNull();
  });
});

describe("truncation is unknown, never none", () => {
  test("a live borrow is found past more than 200 historical units of the asset", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 210; i++) await ctx.db.insert("projectLineItemUnits", { id: `h-${i}`, organizationId: ORG, lineItemId: "l1", ordinal: i + 2, assetId: "a1", status: "CANCELLED", prepStatus: "PACKED" } as never);
    });
    expect((await load(t))?.map((b) => b.unitId)).toEqual(["u-1"]);
  });

  test("more live units than the cap returns null", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) await ctx.db.insert("projectLineItemUnits", { id: `c-${i}`, organizationId: ORG, lineItemId: "l1", ordinal: i + 2, assetId: "a1", status: "CONFIRMED" } as never);
    });
    const b = new ReadBudget(100_000);
    expect(await load(t, b)).toBeNull();
    expect(b.truncated).toBe(true);
  });

  test("a kit with more members than the budget room returns null and marks the budget", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) await ctx.db.insert("kitSerializedItems", { id: `ks-x${i}`, organizationId: ORG, kitId: "k1", assetId: `ax${i}`, addedById: "u1" });
    });
    const b = new ReadBudget(3);
    expect(await load(t, b)).toBeNull();
    expect(b.truncated).toBe(true);
  });
});

describe("loadBorrowsForAsset", () => {
  test("over-cap live units for one asset is unknown (null), not none", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) await ctx.db.insert("projectLineItemUnits", { id: `c-${i}`, organizationId: ORG, lineItemId: "l1", ordinal: i + 2, assetId: "a1", status: "CONFIRMED" } as never);
    });
    expect(await t.run((ctx) => loadBorrowsForAsset(ctx, ORG, "a1", NOW))).toBeNull();
  });

  test("same rule for one asset", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.run((ctx) => loadBorrowsForAsset(ctx, ORG, "a1", NOW));
    expect(r!.map((b) => b.unitId)).toEqual(["u-1"]);
  });
});
