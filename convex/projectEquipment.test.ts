// @vitest-environment node
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

// import.meta.glob typed via convex/import-meta-glob.d.ts (see convex/rbac.test.ts).
const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const USER = "user_1";
const asUser = (orgId: string) => ({ subject: USER, orgId });

/** Recursively assert no forbidden key appears anywhere in the returned bundle. */
function assertNoKeyDeep(value: unknown, forbidden: string[], path = "$") {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoKeyDeep(v, forbidden, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      expect(forbidden, `${path}.${k}`).not.toContain(k);
      assertNoKeyDeep(v, forbidden, `${path}.${k}`);
    }
  }
}

async function seed(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "viewer" });
    await ctx.db.insert("projectLineItems", { id: "li1", organizationId: ORG, projectId: "p1", status: "CONFIRMED", quantity: 1 });
  });
}

describe("projectEquipment.browserBundle — no sensitive leak (§3.5)", () => {
  test("equipment bundle never carries user PII / file storageKey", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const res = await t.withIdentity(asUser(ORG)).query(api.projectEquipment.browserBundle, { projectId: "p1", orgId: ORG });
    // The bundle joins no `users`/`fileUploads`; guard the boundary against a future
    // join accidentally re-exposing an S3 storage key or Better-Auth PII.
    expect(res).not.toHaveProperty("users");
    expect(res).not.toHaveProperty("files");
    assertNoKeyDeep(res, ["storageKey", "email", "emailVerified", "banReason", "twoFactorEnabled"]);
  });
});

describe("projectEquipment.browserBundle — Internal verdicts", () => {
  test("reports category-, group- and own-flag-inherited internal; raw docs stay raw", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const now = 1_700_000_000_000;
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "viewer" });
      await ctx.db.insert("projects", { id: "p1", organizationId: ORG, projectNumber: "P1", name: "Gig", status: "QUOTED", isTemplate: false, liveVersionId: "v1", createdAt: now, updatedAt: now } as never);
      await ctx.db.insert("projectVersions", { id: "v1", organizationId: ORG, projectId: "p1", number: 1, contentState: "ready", createdAt: now, createdById: "u" } as never);
      const base = { organizationId: ORG, projectId: "p1", versionId: "v1" };
      await ctx.db.insert("projectCategories", { ...base, id: "catInt", lineageId: "catInt", name: "Rig", sortOrder: 0, internal: true } as never);
      await ctx.db.insert("projectCategories", { ...base, id: "catBill", lineageId: "catBill", name: "Bill", sortOrder: 0 } as never);
      await ctx.db.insert("projectGroups", { ...base, id: "g1", lineageId: "g1", categoryId: "catBill", title: "G", quantity: 1, sortOrder: 0, internal: true } as never);
      const line = (id: string, extra: Record<string, unknown>) =>
        ctx.db.insert("projectLineItems", { ...base, id, lineageId: id, description: id, status: "CONFIRMED", type: "EQUIPMENT", isKitChild: false, isOptional: false, quantity: 1, sortOrder: 0, ...extra } as never);
      await line("viaCat", { categoryId: "catInt" });
      await line("viaGroup", { categoryId: "catBill", groupId: "g1" });
      await line("plain", { categoryId: "catBill" });
    });
    const res = await t.withIdentity(asUser(ORG)).query(api.projectEquipment.browserBundle, { projectId: "p1", orgId: ORG });
    expect([...res.internalLineIds].sort()).toEqual(["viaCat", "viaGroup"]);
    expect(res.internalGroupIds).toEqual(["g1"]);
    expect(res.internalCategoryIds).toEqual(["catInt"]);
    expect(res.lineItems.find((l) => l.id === "viaCat")?.internal).toBeUndefined();
  });
});
