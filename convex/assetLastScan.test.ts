// @vitest-environment node
// A9: the asset bundle's `facts.lastScan` (when, who, where, what) is the newest scan or check, org-checked.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { pickLastScan } from "./lib/lastScan";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";

async function seed(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "viewer" });
    await ctx.db.insert("users", { id: "sam", name: "Sam Okafor", email: "sam@x.test" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mdl", assetTag: "A1", status: "AVAILABLE" });
    await ctx.db.insert("assetScanLogs", { id: "s1", organizationId: ORG, assetId: "a1", action: "CHECK_IN", scannedById: "sam", scannedAt: 2000, location: "Dock 2" });
    await ctx.db.insert("assetScanLogs", { id: "s0", organizationId: ORG, assetId: "a1", action: "CHECK_OUT", scannedById: "sam", scannedAt: 1000 });
    // another org's scan carrying the same asset id must never be the answer
    await ctx.db.insert("assetScanLogs", { id: "sx", organizationId: OTHER, assetId: "a1", action: "TRANSFER", scannedById: "sam", scannedAt: 9000, location: "Theirs" });
  });
}
const bundle = (t: ReturnType<typeof convexTest>) => t.withIdentity({ subject: USER, orgId: ORG }).query(api.assetDetail.bundle, { assetId: "a1", orgId: ORG });

describe("assetDetail.bundle facts.lastScan", () => {
  test("the newest in-org scan, with who and where", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const r = await bundle(t);
    expect(r!.facts.lastScan).toEqual({ at: 2000, by: "Sam Okafor", where: "Dock 2", what: "Checked in" });
    expect(r!.facts.lastScanAt).toBe(2000);
  });

  test("a newer check wins; no records is null", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run((ctx) => ctx.db.insert("checkRecords", {
      id: "c1", organizationId: ORG, context: "PREP", assetId: "a1", checkItemId: "ci", checkItemLabelSnapshot: "Lamp", checkItemTypeSnapshot: "PASS_FAIL",
      result: "PASS", performedById: "sam", performedAt: 3000,
    } as never));
    expect((await bundle(t))!.facts.lastScan).toMatchObject({ at: 3000, what: "Prep check", where: null });

    const empty = convexTest(schema, modules);
    await empty.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "viewer" });
      await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mdl", assetTag: "A1", status: "AVAILABLE" });
    });
    expect((await bundle(empty))!.facts.lastScan).toBeNull();
  });
});

describe("pickLastScan", () => {
  test("ignores rows with no time", () => {
    expect(pickLastScan([{ scannedById: "u", action: "CHECK_OUT" }], [])).toBeNull();
  });
});
