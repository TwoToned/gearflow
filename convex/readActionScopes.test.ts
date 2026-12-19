// @vitest-environment node
//
// A read asks for the resource's OWN read action (`readActionFor`): `reports:view` for the ROI reads,
// `document:read` for the org file list. Before, both asked for a `reports:read` / `document:read` that
// no role or preset held, so a preset API key (and Mira) got MISSING_SCOPE, and the Models list's ROI
// column was hidden from every role but the owner. The other tests ran as the owner with a `*` key,
// which is exactly what hid it: these run as an admin with the real presets.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { API_KEY_PRESETS } from "../src/lib/api-key-presets";
import { RESOURCES, hasPermission, readActionFor, rolePermissions } from "./lib/permissionsCore";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", USER = "user_1", KEY = "key_1";
const asUser = { subject: USER, orgId: ORG };
const asAgent = { subject: USER, orgId: ORG, akid: KEY };
const preset = (id: string) => API_KEY_PRESETS.find((p) => p.id === id)!.scopes;

async function seed(role: string, scopes: readonly string[]): Promise<T> {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "mem", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("models", { id: "aura", organizationId: ORG, name: "Aura", isActive: true, replacementCost: 1000 } as never);
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "aura", assetTag: "A-1", status: "AVAILABLE", isActive: true, purchasePrice: 1000 } as never);
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Gig", status: "COMPLETED" } as never);
    await ctx.db.insert("projectModelRevenues", { id: "r1", organizationId: ORG, projectId: "p1", modelId: "aura", allocatedRevenue: 500 } as never);
    await ctx.db.insert("apiKeys", {
      id: KEY, organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "h",
      scopes: JSON.stringify(scopes), isActive: true, actingUserId: USER, createdById: USER, noFinancials: false,
    });
  });
  return t;
}

describe("the read action of a resource", () => {
  test("is `view` for reports and `read` for everything else, and every non-owner role holds it", () => {
    for (const r of RESOURCES) expect(readActionFor(r)).toBe(r === "reports" ? "view" : "read");
    for (const r of RESOURCES) {
      const holders = Object.keys(rolePermissions).filter((role) => role !== "owner" && hasPermission(role, r, readActionFor(r)));
      expect(holders, `${r}:${readActionFor(r)}`).toContain("admin");
    }
  });

  test("every preset grants the read action of every resource it reads", () => {
    for (const p of API_KEY_PRESETS) {
      expect(p.scopes, p.id).toContain("reports:view");
      expect(p.scopes, p.id).toContain("document:read");
    }
  });
});

describe("ROI reads", () => {
  test("an admin sees the Models list's ROI column", async () => {
    const t = await seed("admin", ["*"]);
    const r = await t.withIdentity(asUser).query(api.roi.modelRoiPercents, { orgId: ORG, modelIds: ["aura"] });
    expect(r.rows.aura).toEqual({ roiPct: 50, truncated: false });
  });

  test("a read-only preset key reaches them, and a key without reports:view is told which scope it lacks", async () => {
    const ok = await seed("admin", preset("read_only_agent"));
    await expect(ok.withIdentity(asAgent).query(api.roi.fleetInventory, { orgId: ORG })).resolves.toBeDefined();

    const narrow = await seed("admin", ["asset:read"]);
    await expect(narrow.withIdentity(asAgent).query(api.roi.fleetInventory, { orgId: ORG })).rejects.toThrow(/reports:view/);
  });
});

describe("the org file list", () => {
  test("a read-only preset key reaches it; a key without document:read does not", async () => {
    const ok = await seed("admin", preset("read_only_agent"));
    await expect(ok.withIdentity(asAgent).query(api.fileUploads.list, { orgId: ORG })).resolves.toEqual([]);

    const narrow = await seed("admin", ["asset:read"]);
    await expect(narrow.withIdentity(asAgent).query(api.fileUploads.list, { orgId: ORG })).rejects.toThrow(/document:read/);
  });
});
