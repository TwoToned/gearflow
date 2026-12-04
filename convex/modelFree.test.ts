// @vitest-environment node
//
// BK-A: `scheduleBoard.modelFree` (the Model page's 14-day free-units strip + `held for #job`) is the
// Gear grid's OWN row, asked for one model: same read, same claim math, never a second formula. Plus the
// model page read keeps retired units apart (`models.detail.retiredAssets`).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const DAY = 86_400_000;
const BASE = Math.floor(1_700_000_000_000 / DAY) * DAY;
const asUser = { subject: USER, orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("models", { id: "mdl", organizationId: ORG, name: "MAC Aura", assetType: "SERIALIZED" });
    await ctx.db.insert("models", { id: "idle", organizationId: ORG, name: "Truss", assetType: "SERIALIZED" });
    await ctx.db.insert("models", { id: "foreign", organizationId: OTHER, name: "Theirs", assetType: "SERIALIZED" });
    for (let i = 0; i < 4; i++) await ctx.db.insert("assets", { id: `A${i}`, organizationId: ORG, modelId: "mdl", assetTag: `A-${i}`, status: i === 3 ? "IN_MAINTENANCE" : "AVAILABLE", isActive: true });
    for (let i = 0; i < 2; i++) await ctx.db.insert("assets", { id: `T${i}`, organizationId: ORG, modelId: "idle", assetTag: `T-${i}`, status: "AVAILABLE", isActive: true });
    await ctx.db.insert("assets", { id: "R1", organizationId: ORG, modelId: "mdl", assetTag: "A-RET", status: "RETIRED", isActive: false });
    await ctx.db.insert("assets", { id: "F1", organizationId: OTHER, modelId: "mdl", assetTag: "FOREIGN", status: "AVAILABLE", isActive: true });
  });
}

async function seedJob(t: T, id: string, status: string, from: number, to: number, qty: number, org = ORG) {
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      id, organizationId: org, projectNumber: `#${id}`, name: `Job ${id}`, status: status as "CONFIRMED", isTemplate: false,
      rentalStartDate: from, rentalEndDate: to, createdAt: BASE, updatedAt: BASE, liveVersionId: `v-${id}`,
    });
    await ctx.db.insert("projectVersions", { id: `v-${id}`, organizationId: org, projectId: id, number: 1, contentState: "ready", createdAt: BASE, createdById: "u1" });
    await ctx.db.insert("projectLineItems", {
      id: `L-${id}`, organizationId: org, projectId: id, modelId: "mdl", status: "CONFIRMED", quantity: qty, type: "EQUIPMENT", versionId: `v-${id}`, lineageId: `L-${id}`,
    });
  });
}

const strip = (t: T, modelId = "mdl", days = 14) => t.withIdentity(asUser).query(api.scheduleBoard.modelFree, { orgId: ORG, modelId, startMs: BASE, days });

describe("scheduleBoard.modelFree", () => {
  test("a model nobody claims is free = effective stock every day (in service units excluded)", async () => {
    const t = makeT();
    await seed(t);
    const r = await strip(t);
    expect(r.cells).toHaveLength(14);
    expect(r.cells.every((c) => !c.unknown && c.free === 3)).toBe(true);
    expect(r).toMatchObject({ owned: 4, inService: 1, heldFor: [] });
  });

  test("a model no job references is still answered (its units are read here)", async () => {
    const t = makeT();
    await seed(t);
    const r = await strip(t, "idle");
    expect(r.cells.every((c) => !c.unknown && c.free === 2)).toBe(true);
  });

  test("it is the Gear grid's own row: the free counts equal scheduleBoard.grid for the same days", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, "j1", "CONFIRMED", BASE + 2 * DAY, BASE + 4 * DAY, 2);
    const r = await strip(t, "mdl", 7);
    const grid = await t.withIdentity(asUser).query(api.scheduleBoard.grid, { orgId: ORG, startMs: BASE, endMs: BASE + 7 * DAY - 1 });
    const row = grid.rows.find((x) => x.modelId === "mdl")!;
    expect(r.cells.map((c) => (c.unknown ? null : c.free))).toEqual(row.cells.map((c) => (c.unknown ? null : c.free)));
    expect(r.cells.map((c) => (c.unknown ? null : c.free))).toEqual([3, 3, 1, 1, 1, 3, 3]);
  });

  test("held for: a held job's units show against it until the job goes out", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, "held", "CONFIRMED", BASE, BASE + 2 * DAY, 2);
    await seedJob(t, "gone", "CHECKED_OUT", BASE, BASE + 2 * DAY, 1);
    await seedJob(t, "later", "CONFIRMED", BASE + 5 * DAY, BASE + 6 * DAY, 1);
    const r = await strip(t);
    expect(r.heldFor).toEqual([{ projectId: "held", projectNumber: "#held", name: "Job held", qty: 2 }]);
  });

  test("another org's job and units never count", async () => {
    const t = makeT();
    await seed(t);
    await seedJob(t, "theirs", "CONFIRMED", BASE, BASE + 2 * DAY, 3, OTHER);
    const r = await strip(t);
    expect(r.cells.every((c) => !c.unknown && c.free === 3)).toBe(true);
    expect(r.heldFor).toEqual([]);
  });

  test("a model of another org is refused; so is a caller outside the org; a silly range is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(strip(t, "foreign")).rejects.toThrow(/not found/i);
    await expect(t.withIdentity({ subject: "user_9", orgId: ORG }).query(api.scheduleBoard.modelFree, { orgId: ORG, modelId: "mdl", startMs: BASE, days: 14 })).rejects.toThrow();
    await expect(strip(t, "mdl", 0)).rejects.toThrow(/days/);
    await expect(strip(t, "mdl", 90)).rejects.toThrow(/days/);
  });
});

describe("models.detail retiredAssets", () => {
  test("retired units are listed apart; owned units exclude them; another org's never appear", async () => {
    const t = makeT();
    await seed(t);
    const d = await t.withIdentity(asUser).query(api.models.detail, { id: "mdl" });
    expect(d!.assets.map((a) => a.assetTag)).toEqual(["A-0", "A-1", "A-2", "A-3"]);
    expect(d!.retiredAssets.map((a) => a.assetTag)).toEqual(["A-RET"]);
    expect(d!.retiredAssets[0].status).toBe("RETIRED");
  });
});
