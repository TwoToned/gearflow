// @vitest-environment node
//
// Lists run 3: the Models list's Manufacturer filter (and its option list) and the opt-in ROI column
// (`roi.modelRoiPercents`): a derived percentage, cost-gated (ABSENT for a noFinancials key, never zeroed),
// never another org's model.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2", USER = "user_1", KEY = "key_1";
const asUser = { subject: USER, orgId: ORG };
const asAgent = { subject: USER, orgId: ORG, akid: KEY };

async function seed(noFinancials = false): Promise<T> {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "mem", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("models", { id: "aura", organizationId: ORG, name: "Aura", manufacturer: "Martin", isActive: true, replacementCost: 1000 } as never);
    await ctx.db.insert("models", { id: "y8", organizationId: ORG, name: "Y8", manufacturer: "d&b", isActive: true } as never);
    await ctx.db.insert("models", { id: "foreign", organizationId: OTHER, name: "Foreign", manufacturer: "Elsewhere", isActive: true, replacementCost: 50 } as never);
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "aura", assetTag: "A-1", status: "AVAILABLE", isActive: true, purchasePrice: 1000 } as never);
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "COMPLETED" } as never);
    await ctx.db.insert("projects", { id: "p2", organizationId: ORG, projectNumber: "P-2", name: "Quote", status: "QUOTED" } as never);
    await ctx.db.insert("projectModelRevenues", { id: "r1", organizationId: ORG, projectId: "p1", modelId: "aura", allocatedRevenue: 500 } as never);
    await ctx.db.insert("projectModelRevenues", { id: "r2", organizationId: ORG, projectId: "p2", modelId: "aura", allocatedRevenue: 9000 } as never);
    await ctx.db.insert("apiKeys", {
      id: KEY, organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "h",
      scopes: JSON.stringify(["*"]), isActive: true, actingUserId: USER, createdById: USER, noFinancials,
    });
  });
  return t;
}

describe("Models list: Manufacturer filter", () => {
  test("filters by exact manufacturer and lists the distinct options (this org only)", async () => {
    const t = await seed();
    const q = t.withIdentity(asUser);
    const r = await q.query(api.modelsList.listPage, { orgId: ORG, manufacturerIn: ["Martin"] });
    expect(r.items.map((m) => m.name)).toEqual(["Aura"]);
    const counts = await q.query(api.modelsList.segmentCounts, { orgId: ORG });
    expect(counts.manufacturers).toEqual(["d&b", "Martin"]);
  });
});

describe("roi.modelRoiPercents", () => {
  test("counts only attributable statuses over fleet capital, and never another org's model", async () => {
    const t = await seed();
    const r = await t.withIdentity(asUser).query(api.roi.modelRoiPercents, { orgId: ORG, modelIds: ["aura", "foreign", "y8"] });
    expect(r.rows.aura).toEqual({ roiPct: 50, truncated: false }); // $500 completed over $1,000 of capital; the quote is not revenue
    expect(r.rows.foreign).toBeUndefined();
    expect(r.rows.y8).toEqual({ roiPct: null, truncated: false }); // no capital signal: no percentage, never 0%
  });

  test("a noFinancials key gets no rows at all (absent, not zero), and a caller of another org is refused", async () => {
    const t = await seed(true);
    const hidden = await t.withIdentity(asAgent).query(api.roi.modelRoiPercents, { orgId: ORG, modelIds: ["aura"] });
    expect(hidden.rows).toEqual({});
    await expect(t.withIdentity({ subject: "z", orgId: OTHER }).query(api.roi.modelRoiPercents, { orgId: ORG, modelIds: ["aura"] })).rejects.toThrow();
  });
});
