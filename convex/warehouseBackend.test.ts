// @vitest-environment node
// BK-W: the warehouse job page's derived row facts, `Where it has been`, the case kind word and the move Undo.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { register as registerShardedCounter } from "@convex-dev/sharded-counter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { poFactsFor, summariseUnitChecks } from "./lib/warehouseRowFacts";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const asUser = (orgId: string, subject = USER) => ({ subject, orgId });
const ACTOR = { userId: USER, userName: "Alice" };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  registerShardedCounter(t, "shardedCounter");
  return t;
}

async function seed(t: T, role = "member") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role });
    await ctx.db.insert("members", { id: "m2", organizationId: OTHER, userId: "u2", role: "owner" });
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P-1", name: "Hilton", status: "CONFIRMED", isTemplate: false, liveVersionId: "v1", packerUserId: "pk1" });
    await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: NOW, createdById: USER });
    await ctx.db.insert("users", { id: "pk1", name: "Sam Packer", email: "s@x.test" } as never);
    await ctx.db.insert("locations", { id: "loc1", organizationId: ORG, name: "A3-14" });
    await ctx.db.insert("locations", { id: "loc-x", organizationId: OTHER, name: "Foreign shelf" });
    await ctx.db.insert("models", { id: "m-par", organizationId: ORG, name: "PAR 64", assetType: "SERIALIZED" });
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "m-par", assetTag: "SK-0001", locationId: "loc1" } as never);
    await ctx.db.insert("assets", { id: "a2", organizationId: ORG, modelId: "m-par", assetTag: "SK-0002", locationId: "loc-x" } as never);
    await ctx.db.insert("projectLineItems", { id: "li1", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "li1", type: "EQUIPMENT", modelId: "m-par", quantity: 2, status: "CONFIRMED", isKitChild: false });
    await ctx.db.insert("projectLineItemUnits", { id: "u1", organizationId: ORG, lineItemId: "li1", ordinal: 0, assetId: "a1" });
    await ctx.db.insert("projectLineItemUnits", { id: "u2", organizationId: ORG, lineItemId: "li1", ordinal: 1, assetId: "a2" });
    await ctx.db.insert("checkItems", { id: "ci1", organizationId: ORG, label: "Lens clean" });
    await ctx.db.insert("checkRecords", { id: "r1", organizationId: ORG, context: "PREP", lineItemId: "li1", assetId: "a1", checkItemId: "ci1", checkItemLabelSnapshot: "Lens clean", checkItemTypeSnapshot: "PASS_FAIL", result: "FAIL", performedById: USER, performedAt: NOW });
    await ctx.db.insert("checkRecords", { id: "r0", organizationId: ORG, context: "PREP", lineItemId: "li1", assetId: "a1", checkItemId: "ci1", checkItemLabelSnapshot: "Lens clean", checkItemTypeSnapshot: "PASS_FAIL", result: "PASS", performedById: USER, performedAt: NOW - 1000 });
    await ctx.db.insert("checkRecords", { id: "r-foreign", organizationId: OTHER, context: "PREP", lineItemId: "li1", assetId: "a2", checkItemId: "ci1", checkItemLabelSnapshot: "Foreign", checkItemTypeSnapshot: "PASS_FAIL", result: "FAIL", performedById: "u2", performedAt: NOW });
  });
}

describe("pure derivations", () => {
  test("the latest run per unit wins; a unit with no run has no summary", () => {
    const s = summariseUnitChecks([
      { lineItemId: "l", assetId: "a", context: "PREP", result: "PASS", checkItemLabelSnapshot: "x", performedAt: 1 },
      { lineItemId: "l", assetId: "a", context: "PREP", result: "FAIL", checkItemLabelSnapshot: "y", performedAt: 2 },
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ failed: 1, passed: 0, failedLabels: ["y"] });
  });
  test("the soonest open order per model; a cancelled one is ignored", () => {
    const po = poFactsFor([
      { number: "PO-2", dueAt: 20, modelIds: ["m"] },
      { number: "PO-1", dueAt: 10, modelIds: ["m"] },
      { number: "PO-0", dueAt: 1, status: "CANCELLED", modelIds: ["m"] },
    ]);
    expect(po).toEqual([{ modelId: "m", number: "PO-1", dueAt: 10 }]);
  });
});

describe("warehouseDetail.rowFacts", () => {
  test("shelves, failed checks, header packer; foreign shelf and foreign checks never appear", async () => {
    const t = makeT();
    await seed(t);
    const res = await t.withIdentity(asUser(ORG)).query(api.warehouseDetail.rowFacts, { projectId: "p1", orgId: ORG });
    expect(res?.shelves).toEqual({ a1: "A3-14" });
    expect(res?.checks).toHaveLength(1);
    expect(res?.checks[0]).toMatchObject({ unitKey: "a1", failed: 1, failedLabels: ["Lens clean"] });
    expect(res?.header.packerName).toBe("Sam Packer");
    expect(res?.truncated).toBe(false);
  });

  test("a skipped accessory comes from the plan with its reason", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("bulkAssets", { id: "ba1", organizationId: ORG, modelId: "m-par", assetTag: "BA-1", isActive: true });
      const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", "li1")).unique();
      await ctx.db.patch(line!._id, { accessoryPlan: { excluded: ["ba1"], added: [], excludedReasons: [{ bulkAssetId: "ba1", reason: "Client has their own" }] } });
    });
    const res = await t.withIdentity(asUser(ORG)).query(api.warehouseDetail.rowFacts, { projectId: "p1", orgId: ORG });
    expect(res?.skipped).toEqual([{ lineItemId: "li1", accessoryId: "ba1", name: "PAR 64", tag: "BA-1", reason: "Client has their own" }]);
  });

  test("a caller from another org is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity(asUser(OTHER, "u2")).query(api.warehouseDetail.rowFacts, { projectId: "p1", orgId: ORG })).rejects.toThrow();
  });

  test("another org's project reads as null", async () => {
    const t = makeT();
    await seed(t);
    expect(await t.withIdentity(asUser(OTHER, "u2")).query(api.warehouseDetail.rowFacts, { projectId: "p1", orgId: OTHER })).toBeNull();
  });
});

describe("activityLog.assetHistory", () => {
  test("lists the asset's audit rows and jobs; refuses a cross-org asset", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("activityLogs", { id: "h1", organizationId: ORG, action: "UPDATE", entityType: "asset", entityId: "a1", entityName: "SK-0001", userName: "Alice", summary: "Moved to A3-14", assetId: "a1", createdAt: NOW });
    });
    const res = await t.withIdentity(asUser(ORG)).query(api.activityLog.assetHistory, { orgId: ORG, assetId: "a1" });
    expect(res?.items.map((i) => i.summary)).toEqual(["Moved to A3-14"]);
    expect(res?.jobs.map((j) => j.name)).toEqual(["Hilton"]);
    expect(await t.withIdentity(asUser(OTHER, "u2")).query(api.activityLog.assetHistory, { orgId: OTHER, assetId: "a1" })).toBeNull();
  });
});

describe("projectContainers.listForProject typeLabel", () => {
  test("an asset case names its model; a custom case says Custom case", async () => {
    const t = makeT();
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "m-rc", organizationId: ORG, name: "Road case", assetType: "SERIALIZED" });
      await ctx.db.insert("assets", { id: "a-case", organizationId: ORG, modelId: "m-rc", assetTag: "LX-04" } as never);
      await ctx.db.insert("projectContainers", { id: "c-asset", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "c-asset", kind: "ASSET", assetId: "a-case", label: "LX-04", lineItemId: "x", sortOrder: 0 });
      await ctx.db.insert("projectContainers", { id: "c-custom", organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: "c-custom", kind: "CUSTOM", label: "Cables", lineItemId: "y", sortOrder: 1 });
    });
    const rows = await t.withIdentity(asUser(ORG)).query(api.projectContainers.listForProject, { orgId: ORG, projectId: "p1" });
    expect(rows.map((r) => r.typeLabel)).toEqual(["Road case", "Custom case"]);
  });
});

describe("projectContainerPlanWrites.undoMoveUnitsNative", () => {
  async function seedCases(t: T) {
    await seed(t);
    await t.run(async (ctx) => {
      for (const [i, id] of ["c1", "c2"].entries()) {
        await ctx.db.insert("projectContainers", { id, organizationId: ORG, projectId: "p1", versionId: "v1", lineageId: id, kind: "CUSTOM", label: `Case ${i + 1}`, lineItemId: `cl-${id}`, sortOrder: i });
      }
      const u1 = await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "u1")).unique();
      await ctx.db.patch(u1!._id, { containerId: "c1", prepStatus: "PACKED" });
    });
  }
  const move = (t: T, to: string | null, auditId: string) =>
    t.withIdentity(asUser(ORG)).mutation(api.projectContainersWrites.moveUnitsNative, { orgId: ORG, unitIds: ["u1"], toContainerId: to, now: NOW, actor: ACTOR, auditId });
  const undo = (t: T, moveAuditId: string, orgId = ORG, subject = USER) =>
    t.withIdentity(asUser(orgId, subject)).mutation(api.projectContainerPlanWrites.undoMoveUnitsNative, { orgId, moveAuditId, now: NOW, actor: { userId: subject, userName: "x" } });
  const unitCase = (t: T) => t.run(async (ctx) => (await ctx.db.query("projectLineItemUnits").withIndex("by_cuid", (q) => q.eq("id", "u1")).unique())?.containerId ?? null);

  test("puts the unit back where the audit row says, once", async () => {
    const t = makeCases();
    await seedCases(t);
    await move(t, "c2", "mv1");
    expect(await unitCase(t)).toBe("c2");
    expect(await undo(t, "mv1")).toEqual({ restored: 1, skipped: 0 });
    expect(await unitCase(t)).toBe("c1");
    await expect(undo(t, "mv1")).rejects.toThrow(/already undone/);
  });

  test("refuses after the unit was moved again", async () => {
    const t = makeCases();
    await seedCases(t);
    await move(t, "c2", "mv1");
    await move(t, null, "mv2");
    await expect(undo(t, "mv1")).rejects.toThrow(/moved again/);
    expect(await unitCase(t)).toBeNull();
  });

  test("only the author may undo; a foreign org cannot reach the row", async () => {
    const t = makeCases();
    await seedCases(t);
    await move(t, "c2", "mv1");
    await t.run(async (ctx) => { await ctx.db.insert("members", { id: "m3", organizationId: ORG, userId: "u3", role: "member" }); });
    await expect(undo(t, "mv1", ORG, "u3")).rejects.toThrow(/Only the person/);
    await expect(undo(t, "mv1", OTHER, "u2")).rejects.toThrow();
    expect(await unitCase(t)).toBe("c2");
  });

  test("an audit row that is not a unit move is refused", async () => {
    const t = makeCases();
    await seedCases(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("activityLogs", { id: "other", organizationId: ORG, action: "UPDATE", entityType: "projectContainer", entityId: "c1", entityName: "c1", userName: "x", summary: "Sealed", projectId: "p1", createdAt: NOW });
    });
    await expect(undo(t, "other")).rejects.toThrow(/not found/);
  });
});

function makeCases(): T {
  return makeT();
}
