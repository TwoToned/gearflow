// @vitest-environment node
//
// BK-A: `locations.detail` Contents include the bins' gear with bin / in-case / job columns, and Jobs carry
// `n assets from here` (this place's units out on the job now). Org-checked end to end; the job column and the
// from-here jobs need project read.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { rolePermissions } from "./lib/permissionsCore";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_2";
const asUser = { subject: "user_1", orgId: ORG };
const NO_JOBS = "test-no-jobs-loc";
beforeAll(() => { rolePermissions[NO_JOBS] = { ...rolePermissions.member, project: [] }; });
afterAll(() => { delete rolePermissions[NO_JOBS]; });

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "user_2", role: NO_JOBS });
    await ctx.db.insert("locations", { id: "wh", organizationId: ORG, name: "Warehouse A", type: "WAREHOUSE", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("locations", { id: "b2", organizationId: ORG, name: "B2", type: "WAREHOUSE", parentId: "wh", createdAt: 1, updatedAt: 1 });
    await ctx.db.insert("kits", { id: "k1", organizationId: ORG, assetTag: "K-1", name: "Case", status: "AVAILABLE", isActive: true, locationId: "b2" });
    await ctx.db.insert("assets", { id: "a-here", organizationId: ORG, modelId: "m", assetTag: "A-1", status: "AVAILABLE", isActive: true, locationId: "wh" });
    await ctx.db.insert("assets", { id: "a-bin", organizationId: ORG, modelId: "m", assetTag: "A-2", status: "AVAILABLE", isActive: true, locationId: "b2", kitId: "k1" });
    await ctx.db.insert("assets", { id: "a-out", organizationId: ORG, modelId: "m", assetTag: "A-3", status: "CHECKED_OUT", isActive: true, locationId: "b2" });
    // another org's unit that claims this place must never appear
    await ctx.db.insert("assets", { id: "a-x", organizationId: OTHER, modelId: "m", assetTag: "X-1", status: "AVAILABLE", isActive: true, locationId: "wh" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "#2341", name: "Hilton gala", status: "CHECKED_OUT", isTemplate: false, createdAt: 5, updatedAt: 5 } as never);
    await ctx.db.insert("projectLineItems", { id: "l1", organizationId: ORG, projectId: "p1", modelId: "m", status: "CHECKED_OUT", quantity: 1, type: "EQUIPMENT", versionId: "v", lineageId: "l1" } as never);
    await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "l1", ordinal: 1, assetId: "a-out", status: "CHECKED_OUT" });
  });
}
const detail = (t: T, who = asUser) => t.withIdentity(who).query(api.locations.detail, { id: "wh", orgId: ORG });

describe("locations.detail Contents", () => {
  test("lists the place's gear AND its bins' gear, saying which bin, which case and which job", async () => {
    const t = makeT();
    await seed(t);
    const d = (await detail(t))!;
    const by = Object.fromEntries(d.assets.map((a) => [a.assetTag, a]));
    expect(Object.keys(by).sort()).toEqual(["A-1", "A-2", "A-3"]); // never X-1
    expect(by["A-1"]).toMatchObject({ binId: null, binName: null, inCase: null, job: null });
    expect(by["A-2"]).toMatchObject({ binId: "b2", binName: "B2", inCase: { id: "k1", assetTag: "K-1" } });
    expect(by["A-3"].job).toEqual({ id: "p1", name: "Hilton gala", number: "#2341" });
    expect(d.kits).toMatchObject([{ assetTag: "K-1", binId: "b2", binName: "B2" }]);
    expect(d._count.assets).toBe(1); // "directly here" stays the direct count
  });

  test("stock is exact from the full rows: out counts the rows directly here, contents every listed row past the cap", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      // 60 more units directly here, the last one out on a job: beyond the list's 50-a-kind cap.
      for (let i = 0; i < 60; i++) {
        const tag = `Z-${String(i).padStart(2, "0")}`;
        await ctx.db.insert("assets", { id: `z${i}`, organizationId: ORG, modelId: "m", assetTag: tag, status: i === 59 ? "CHECKED_OUT" : "AVAILABLE", isActive: true, locationId: "wh" });
      }
      await ctx.db.insert("assets", { id: "a-retired", organizationId: ORG, modelId: "m", assetTag: "R-1", status: "RETIRED", isActive: false, locationId: "wh" });
    });
    const d = (await detail(t))!;
    expect(d.assets).toHaveLength(50); // the list is capped...
    expect(d.stock.out).toBe(1); // ...but Z-59, the only unit out directly here, is past the cap and still counted
    expect(d.stock.contents).toBe(1 + 2 + 60 + 1); // A-1, the bin's A-2 + A-3, Z-00..Z-59, the kit K-1 (never the retired R-1)
  });

  test("Jobs carry n assets from here, including a job that is not located here", async () => {
    const t = makeT();
    await seed(t);
    const d = (await detail(t))!;
    expect(d.projects).toMatchObject([{ id: "p1", assetsFromHere: 1, here: false }]);
  });

  test("without project read the job column and the from-here jobs are absent, the gear still shows", async () => {
    const t = makeT();
    await seed(t);
    const d = (await detail(t, { subject: "user_2", orgId: ORG }))!;
    expect(d.assets.find((a) => a.assetTag === "A-3")!.job).toBeNull();
    expect(d.projects).toEqual([]);
    expect(d.assets).toHaveLength(3);
  });

  test("a caller outside the org is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(detail(t, { subject: "user_9", orgId: OTHER })).rejects.toThrow();
  });
});
