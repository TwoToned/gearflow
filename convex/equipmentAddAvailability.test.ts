// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const DAY = 86_400_000;
const START = 1_700_000_000_000;
const asUser = (orgId: string) => ({ subject: USER, orgId });

async function seed(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: USER, role: "viewer" });
    await ctx.db.insert("projects", {
      id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "CONFIRMED", liveVersionId: "v-p1",
      rentalStartDate: START, rentalEndDate: START + 2 * DAY,
    });
    await ctx.db.insert("projects", {
      id: "p2", organizationId: ORG, projectNumber: "P2", name: "Other gig", status: "CONFIRMED", liveVersionId: "v-p2",
      rentalStartDate: START, rentalEndDate: START + 2 * DAY,
    });
    await ctx.db.insert("models", { id: "mod1", organizationId: ORG, name: "Y8", assetType: "BULK" });
    await ctx.db.insert("bulkAssets", { id: "b1", organizationId: ORG, modelId: "mod1", assetTag: "BX-1", totalQuantity: 10, isActive: true } as never);
    await ctx.db.insert("projectLineItems", {
      id: "l1", organizationId: ORG, projectId: "p2", versionId: "v-p2", lineageId: "l1", modelId: "mod1", type: "EQUIPMENT",
      description: "Y8", quantity: 4, status: "CONFIRMED", isKitChild: false,
    } as never);
    await ctx.db.insert("assets", { id: "a1", organizationId: ORG, modelId: "mod1", assetTag: "LX-0412", serialNumber: "SN9", isActive: true });
    await ctx.db.insert("assets", { id: "a2", organizationId: OTHER, modelId: "mod1", assetTag: "LX-0999", isActive: true });
  });
}

describe("equipmentAddAvailability.forModels", () => {
  test("says how many are free for the job's dates, from the one availability core", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const rows = await t.withIdentity(asUser(ORG)).query(api.equipmentAddAvailability.forModels, { orgId: ORG, projectId: "p1", modelIds: ["mod1"] });
    expect(rows).toEqual([{ modelId: "mod1", free: 6, total: 10, dated: true }]);
  });

  test("refuses another org's project and a caller from another org", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "mo", organizationId: OTHER, userId: USER, role: "viewer" });
    });
    await expect(t.withIdentity(asUser(OTHER)).query(api.equipmentAddAvailability.forModels, { orgId: OTHER, projectId: "p1", modelIds: ["mod1"] })).rejects.toThrow(/Project not found/);
    await expect(t.withIdentity(asUser(OTHER)).query(api.equipmentAddAvailability.forModels, { orgId: ORG, projectId: "p1", modelIds: ["mod1"] })).rejects.toThrow();
  });

  test("a model from another org is simply absent", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("models", { id: "foreign", organizationId: OTHER, name: "Z" });
    });
    const rows = await t.withIdentity(asUser(ORG)).query(api.equipmentAddAvailability.forModels, { orgId: ORG, projectId: "p1", modelIds: ["foreign"] });
    expect(rows).toEqual([]);
  });

  test("caps the batch", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const ids = Array.from({ length: 9 }, (_, i) => `m${i}`);
    await expect(t.withIdentity(asUser(ORG)).query(api.equipmentAddAvailability.forModels, { orgId: ORG, projectId: "p1", modelIds: ids })).rejects.toThrow(/at most 8/);
  });
});

describe("equipmentAddAvailability.resolveAssetTag", () => {
  test("resolves a tag to its model and serial, in the caller's org only", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const me = t.withIdentity(asUser(ORG));
    expect(await me.query(api.equipmentAddAvailability.resolveAssetTag, { orgId: ORG, tag: " LX-0412 " })).toEqual({
      modelId: "mod1", modelName: "Y8", assetTag: "LX-0412", serialNumber: "SN9",
    });
    expect(await me.query(api.equipmentAddAvailability.resolveAssetTag, { orgId: ORG, tag: "LX-0999" })).toBeNull();
    expect(await me.query(api.equipmentAddAvailability.resolveAssetTag, { orgId: ORG, tag: "x" })).toBeNull();
  });
});
