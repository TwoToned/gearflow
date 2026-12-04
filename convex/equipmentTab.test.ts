// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

// import.meta.glob typed via convex/import-meta-glob.d.ts (see convex/rbac.test.ts).
const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const SERVICE = { subject: "gearflow-service", svc: true };
const asUser = (orgId: string | null) => ({ subject: USER, ...(orgId ? { orgId } : {}) });

async function seedViewer(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "viewer" });
  });
}

describe("equipmentTab.bundle — auth gating + shape", () => {
  test("denies anonymous", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG }),
    ).rejects.toThrow(/authentication required/i);
  });

  test("denies a non-member", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.withIdentity(asUser(ORG)).query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG }),
    ).rejects.toThrow(/not a member/i);
  });

  test("allows a viewer (project:read) and returns all view-data keys", async () => {
    const t = convexTest(schema, modules);
    await seedViewer(t);
    const res = await t
      .withIdentity(asUser(ORG))
      .query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG });
    for (const k of [
      "lineItems", "categories", "groups", "categorySlots", "subHires",
      "subHireGroups", "subHireItems", "assets", "bulkAssets", "kits",
      "models", "suppliers", "orgCategories",
    ]) {
      expect(res).toHaveProperty(k);
      expect(Array.isArray((res as Record<string, unknown>)[k])).toBe(true);
    }
  });

  test("carries each order's PO number + file count and each model's optional accessories (derived, org-checked)", async () => {
    const t = convexTest(schema, modules);
    await seedViewer(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", liveVersionId: "v-p1" });
      await ctx.db.insert("projectVersions", { id: "v-p1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: 1, createdById: "u" });
      await ctx.db.insert("subHires", { id: "sh1", organizationId: ORG, supplierId: "s1", createdById: USER, orderNumber: "SH-1", status: "DRAFT", projectId: "p1", supplierOrderId: "po1" });
      await ctx.db.insert("subHires", { id: "sh2", organizationId: ORG, supplierId: "s1", createdById: USER, orderNumber: "SH-2", status: "DRAFT", projectId: "p1", supplierOrderId: "foreign" });
      await ctx.db.insert("supplierOrders", { id: "po1", organizationId: ORG, supplierId: "s1", orderNumber: "PO-1", type: "PURCHASE" });
      await ctx.db.insert("supplierOrders", { id: "foreign", organizationId: "org_2", supplierId: "s1", orderNumber: "PO-X", type: "PURCHASE" });
      await ctx.db.insert("supplierOrderFiles", { id: "f1", organizationId: ORG, orderId: "po1", fileId: "x", kind: "PO" });
      await ctx.db.insert("subHireMedia", { id: "mm", organizationId: ORG, subHireId: "sh1", fileId: "y" });
      await ctx.db.insert("models", { id: "mod1", organizationId: ORG, name: "Y8" });
      await ctx.db.insert("projectLineItems", { id: "l1", organizationId: ORG, projectId: "p1", versionId: "v-p1", lineageId: "l1", modelId: "mod1", type: "EQUIPMENT", description: "Y8", quantity: 1, status: "CONFIRMED", isKitChild: false } as never);
      await ctx.db.insert("modelBulkAccessories", { id: "a1", organizationId: ORG, modelId: "mod1", bulkAssetId: "bulk1", quantity: 1, inclusion: "OPTIONAL", addedById: "u" });
      await ctx.db.insert("modelBulkAccessories", { id: "a2", organizationId: ORG, modelId: "mod1", bulkAssetId: "bulk2", quantity: 1, addedById: "u" });
      await ctx.db.insert("modelCustomAccessories", { id: "c1", organizationId: ORG, modelId: "mod1", name: "Rain cover", quantity: 1, inclusion: "OPTIONAL", addedById: "u" });
    });
    const res = await t.withIdentity(asUser(ORG)).query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG });
    const byOrder = Object.fromEntries(res.orderPaperwork.map((p) => [p.subHireId, p]));
    expect(byOrder.sh1).toMatchObject({ poNumber: "PO-1", poOrderId: "po1", fileCount: 2 });
    // A PO in another org is never read through: no number, no files.
    expect(byOrder.sh2).toMatchObject({ poNumber: null, poOrderId: null, fileCount: 0 });
    expect(res.optionalAccessories).toEqual([{ modelId: "mod1", keys: ["bulk1", "m:c1"] }]);
  });

  test("service identity is allowed", async () => {
    const t = convexTest(schema, modules);
    const res = await t
      .withIdentity(SERVICE)
      .query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG });
    expect(res.lineItems).toEqual([]);
  });

  test("never carries user PII / file storageKey (§3.5 no-leak guard)", async () => {
    const t = convexTest(schema, modules);
    await seedViewer(t);
    const res = await t.withIdentity(asUser(ORG)).query(api.equipmentTab.bundle, { projectId: "p1", orgId: ORG });
    // No `users`/`fileUploads` are joined here; guard against a future one leaking
    // an S3 storage key or Better-Auth PII.
    expect(res).not.toHaveProperty("users");
    expect(res).not.toHaveProperty("files");
    const forbidden = ["storageKey", "email", "emailVerified", "banReason", "twoFactorEnabled"];
    const scan = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) {
          expect(forbidden).not.toContain(k);
          scan(v);
        }
      }
    };
    scan(res);
  });
});
