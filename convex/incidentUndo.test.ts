// @vitest-environment node
// The exact Undo of `reportIssueNative` (a stocktake's `Report missing`), and a lost unit needing no photo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const actor = { userId: USER, userName: "Alice" };
const asUser = { subject: USER, orgId: ORG, role: "admin" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T, role = "admin") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("assets", { id: "as1", organizationId: ORG, assetTag: "AS1", modelId: "m1", status: "AVAILABLE", isActive: true, createdAt: NOW, updatedAt: NOW - 5 });
    await ctx.db.insert("assets", { id: "as2", organizationId: "org_2", assetTag: "AS2", modelId: "m1", status: "AVAILABLE", isActive: true, createdAt: NOW, updatedAt: NOW });
  });
}
const asset = (t: T, id = "as1") => t.run((ctx) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const records = (t: T) => t.run((ctx) => ctx.db.query("maintenanceRecords").collect());
const links = (t: T) => t.run((ctx) => ctx.db.query("maintenanceRecordAssets").collect());

const report = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(api.incidentWrites.reportIssueNative, {
    orgId: ORG, recordId: "rec1", linkId: "lnk1", assetId: "as1", incidentType: "LOST_MISSING", incidentSeverity: "MINOR",
    description: "Not found in the count", photos: [], now: NOW, actor, auditId: "a1", ...over,
  } as never);
const undo = (t: T, over: Record<string, unknown> = {}) =>
  t.withIdentity(asUser).mutation(api.incidentWrites.undoReportNative, { orgId: ORG, assetId: "as1", forwardAuditId: "a1", now: NOW + 1, actor, ...over });

describe("a lost unit needs no photo", () => {
  test("LOST_MISSING reports without photos; damage still needs one", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    expect((await asset(t))?.status).toBe("LOST");
    await expect(report(t, { recordId: "rec2", linkId: "lnk2", auditId: "a2", incidentType: "BROKEN_DAMAGED" })).rejects.toThrow(/photo/i);
  });
});

describe("incidentWrites.undoReportNative", () => {
  test("puts the status and updatedAt back exactly and removes the record and its link, once", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await undo(t);
    expect(await asset(t)).toMatchObject({ status: "AVAILABLE", updatedAt: NOW - 5 });
    expect(await records(t)).toHaveLength(0);
    expect(await links(t)).toHaveLength(0);
    await expect(undo(t)).rejects.toThrow(/already undone/i);
  });

  test("refuses, changing nothing, when the asset moved on since", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await t.run(async (ctx) => { const a = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", "as1")).first(); await ctx.db.patch(a!._id, { status: "AVAILABLE", updatedAt: NOW + 50 }); });
    await expect(undo(t)).rejects.toThrow(/changed since/i);
    expect(await records(t)).toHaveLength(1);
  });

  test("refuses when the record was edited since", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await t.run(async (ctx) => { const r = await ctx.db.query("maintenanceRecords").first(); await ctx.db.patch(r!._id, { updatedAt: NOW + 9 }); });
    await expect(undo(t)).rejects.toThrow(/changed since/i);
    expect((await asset(t))?.status).toBe("LOST");
  });

  test("only the author, only for this org's asset, and not for another caller's audit id", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await t.run((ctx) => ctx.db.insert("members", { id: "m9", organizationId: ORG, userId: "u9", role: "admin" }));
    await expect(
      t.withIdentity({ subject: "u9", orgId: ORG, role: "admin" }).mutation(api.incidentWrites.undoReportNative, { orgId: ORG, assetId: "as1", forwardAuditId: "a1", now: NOW + 1, actor: { userId: "u9", userName: "Eve" } }),
    ).rejects.toThrow(/only the person/i);
    await expect(undo(t, { assetId: "as2" })).rejects.toThrow(/not found/i);
    expect((await asset(t))?.status).toBe("LOST");
  });

  test("a role without maintenance:create is refused", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await t.run(async (ctx) => { const m = await ctx.db.query("members").first(); await ctx.db.patch(m!._id, { role: "viewer" }); });
    await expect(undo(t)).rejects.toThrow(/insufficient permissions/i);
  });

  test("a reused audit id is refused on the forward write", async () => {
    const t = makeT(); await seed(t);
    await report(t);
    await expect(report(t, { recordId: "rec2", linkId: "lnk2" })).rejects.toThrow(/audit id/i);
  });
});
