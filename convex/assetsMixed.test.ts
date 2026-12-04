// @vitest-environment node
//
// The Assets registry's mixed table (assetsMixed.listPage): serial units and bulk lines in one
// filtered / sorted / paginated list; bulk lines only for a caller who may read them; never another org.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1";
const asUser = { subject: USER, orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("models", { id: "mpar", organizationId: ORG, name: "Par" });
    await ctx.db.insert("models", { id: "mgaff", organizationId: ORG, name: "Gaffer" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mpar", assetTag: "A-1", serialNumber: "SN1", status: "AVAILABLE", condition: "GOOD", isActive: true });
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "mpar", assetTag: "A-3", status: "AVAILABLE", condition: "POOR", isActive: true });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "mgaff", assetTag: "B-2", totalQuantity: 48, availableQuantity: 37, status: "ACTIVE", isActive: true });
    await ctx.db.insert("assets", { id: "x1", organizationId: OTHER, modelId: "mpar", assetTag: "X-1", status: "AVAILABLE", condition: "GOOD", isActive: true });
    await ctx.db.insert("bulkAssets", { id: "xb", organizationId: OTHER, modelId: "mgaff", assetTag: "XB-1", totalQuantity: 1, availableQuantity: 1, status: "ACTIVE", isActive: true });
  });
}

describe("assetsMixed.listPage", () => {
  test("lists serial units and bulk lines together, sorted by tag, never another org", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser).query(api.assetsMixed.listPage, { orgId: ORG });
    expect(r.rows.map((x) => `${x.kind}:${x.assetTag}`)).toEqual(["serialized:A-1", "serialized:A-3", "bulk:B-2"]);
    expect(r.total).toBe(3);
    const bulk = r.rows.find((x) => x.kind === "bulk");
    expect(bulk && "availableQuantity" in bulk && bulk.availableQuantity).toBe(37);
  });

  test("a condition filter and a serial-only segment list serial units only; sort by model works across kinds", async () => {
    const t = makeT();
    await seed(t);
    const q = t.withIdentity(asUser);
    expect((await q.query(api.assetsMixed.listPage, { orgId: ORG, conditionIn: ["POOR"] })).rows.map((x) => x.assetTag)).toEqual(["A-3"]);
    expect((await q.query(api.assetsMixed.listPage, { orgId: ORG, segment: "available" })).rows.every((x) => x.kind === "serialized")).toBe(true);
    const byModel = await q.query(api.assetsMixed.listPage, { orgId: ORG, sortBy: "model", sortOrder: "asc" });
    expect(byModel.rows[0].assetTag).toBe("B-2"); // Gaffer before Par
    const junk = await q.query(api.assetsMixed.listPage, { orgId: ORG, sortBy: "purchasePrice" });
    expect(junk.rows[0].assetTag).toBe("A-1"); // not on the allow-list: the default order
  });

  test("the Kind filter picks one kind, and the strip's All count includes bulk lines", async () => {
    const t = makeT();
    await seed(t);
    const q = t.withIdentity(asUser);
    expect((await q.query(api.assetsMixed.listPage, { orgId: ORG, kind: "bulk" })).rows.map((x) => x.assetTag)).toEqual(["B-2"]);
    expect((await q.query(api.assetsMixed.listPage, { orgId: ORG, kind: "serialized" })).rows.every((x) => x.kind === "serialized")).toBe(true);
    const all = await q.query(api.assetsMixed.listPage, { orgId: ORG });
    expect(all.segmentCounts.all).toBe(3);
  });

  test("a key without bulkAsset scope gets serial units only; another org's caller is refused", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("apiKeys", { id: "k", organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "k", scopes: JSON.stringify(["asset:read"]), isActive: true, actingUserId: USER, createdById: USER });
    });
    const narrow = await t.withIdentity({ ...asUser, akid: "k" }).query(api.assetsMixed.listPage, { orgId: ORG });
    expect(narrow.rows.map((x) => x.kind)).toEqual(["serialized", "serialized"]);
    await expect(t.withIdentity({ subject: "z", orgId: OTHER }).query(api.assetsMixed.listPage, { orgId: ORG })).rejects.toThrow();
  });
});
