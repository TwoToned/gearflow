// @vitest-environment node
//
// Assets list run 2: the Service half of `Next due` (derived from the model's serviceSchedules and the
// unit's check-off, never stored), the shelf line derived from locationId, and the category sort key.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { nextServiceFor, pickEarliest } from "./lib/assetNextService";
import { placeParentName } from "./lib/placeShelf";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1";
const asUser = { subject: USER, orgId: ORG };
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 20);

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("categories", { id: "cat-b", organizationId: ORG, name: "Zebra" } as never);
    await ctx.db.insert("categories", { id: "cat-a", organizationId: ORG, name: "Audio" } as never);
    await ctx.db.insert("models", { id: "mz", organizationId: ORG, name: "Par", categoryId: "cat-b" });
    await ctx.db.insert("models", { id: "ma", organizationId: ORG, name: "Mic", categoryId: "cat-a" });
    await ctx.db.insert("locations", { id: "wh", organizationId: ORG, name: "Warehouse A" });
    await ctx.db.insert("locations", { id: "shelf", organizationId: ORG, name: "Shelf B3", parentId: "wh" });
    const base = { organizationId: ORG, isActive: true, status: "AVAILABLE" as const, condition: "GOOD" as const };
    await ctx.db.insert("assets", { ...base, id: "u1", assetTag: "A-1", modelId: "mz", locationId: "shelf" });
    await ctx.db.insert("assets", { ...base, id: "u2", assetTag: "A-2", modelId: "ma", locationId: "wh" });
    // Annual service anchored 5 days ago on the Par model: cycle 0 is current and overdue.
    await ctx.db.insert("serviceSchedules", { id: "s1", organizationId: ORG, modelId: "mz", name: "Annual service", intervalMonths: 12, anchorDate: NOW - 5 * DAY, isActive: true });
    // Another org's schedule on the same model id must never apply.
    await ctx.db.insert("serviceSchedules", { id: "sx", organizationId: OTHER, modelId: "mz", name: "Foreign", intervalMonths: 1, anchorDate: NOW - 40 * DAY, isActive: true });
  });
}

describe("nextServiceFor", () => {
  test("the current cycle reads overdue until the unit is checked off, then the next cycle", async () => {
    const t = makeT();
    await seed(t);
    const first = await t.run((ctx) => nextServiceFor(ctx, ORG, "mz", "u1", NOW));
    expect(first).toEqual({ date: NOW - 5 * DAY, name: "Annual service" });
    await t.run(async (ctx) => {
      await ctx.db.insert("maintenanceRecords", { id: "r1", organizationId: ORG, type: "INSPECTION" as never, title: "Annual", serviceScheduleId: "s1", scheduledDate: NOW - 5 * DAY });
      await ctx.db.insert("maintenanceRecordAssets", { id: "c1", maintenanceRecordId: "r1", assetId: "u1", kind: "CHECKOFF", completedAt: NOW });
    });
    const after = await t.run((ctx) => nextServiceFor(ctx, ORG, "mz", "u1", NOW));
    expect(after!.date).toBeGreaterThan(NOW + 300 * DAY);
    const other = await t.run((ctx) => nextServiceFor(ctx, ORG, "mz", "u2", NOW));
    expect(other!.date).toBe(NOW - 5 * DAY); // a different unit is not checked off
  });

  test("a model with no schedule has none; the earliest schedule wins", () => {
    expect(pickEarliest(null, { date: 5, name: "a" }).name).toBe("a");
    expect(pickEarliest({ date: 1, name: "x" }, { date: 5, name: "a" }).name).toBe("x");
  });
});

describe("assets.rowExtras nextService", () => {
  test("is returned for a caller who can read maintenance, and omitted for a key without that scope", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser).query(api.assets.rowExtras, { orgId: ORG, ids: ["u1"], now: NOW });
    expect(r.u1.nextService?.name).toBe("Annual service");
    await t.run(async (ctx) => {
      await ctx.db.insert("apiKeys", { id: "k", organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "k", scopes: JSON.stringify(["asset:read"]), isActive: true, actingUserId: USER, createdById: USER });
    });
    const narrow = await t.withIdentity({ ...asUser, akid: "k" }).query(api.assets.rowExtras, { orgId: ORG, ids: ["u1"], now: NOW });
    expect(narrow.u1.nextService).toBeUndefined();
  });
});

describe("shelf and category sort", () => {
  test("placeParentName is the enclosing place only when there is one", () => {
    const map = new Map([["wh", { name: "Warehouse A" }], ["shelf", { name: "Shelf B3", parentId: "wh" }]]);
    expect(placeParentName("shelf", map)).toBe("Warehouse A");
    expect(placeParentName("wh", map)).toBeNull();
    expect(placeParentName(null, map)).toBeNull();
  });

  test("listPage carries the shelf's parent and sorts by category name, asc and desc", async () => {
    const t = makeT();
    await seed(t);
    const asc = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, sortBy: "category", sortOrder: "asc" });
    expect(asc.assets.map((a) => a.assetTag)).toEqual(["A-2", "A-1"]);
    const desc = await t.withIdentity(asUser).query(api.assets.listPage, { orgId: ORG, sortBy: "category", sortOrder: "desc" });
    expect(desc.assets.map((a) => a.assetTag)).toEqual(["A-1", "A-2"]);
    expect(asc.assets.find((a) => a.assetTag === "A-1")?.locationParentName).toBe("Warehouse A");
    expect(asc.assets.find((a) => a.assetTag === "A-2")?.locationParentName).toBeNull();
  });
});
