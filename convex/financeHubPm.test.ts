// @vitest-environment node
//
// The Finance hub's PM column: Convex holds only the manager's user id, so the read resolves the NAME, and only for
// a user who is a member of the caller's org (never another tenant's user).
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_A";
const asUser = { subject: "user_1", orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: T, role = "manager") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role });
    await ctx.db.insert("members", { id: "m2", organizationId: ORG, userId: "pm_in", role: "manager" });
    await ctx.db.insert("users", { id: "pm_in", name: "Pat Manager", email: "pat@x.com" });
    await ctx.db.insert("users", { id: "pm_out", name: "Other Tenant", email: "o@y.com" });
    await ctx.db.insert("clients", { id: "c1", organizationId: ORG, name: "Hilton", isActive: true });
    const project = (id: string, num: string, pm?: string) =>
      ctx.db.insert("projects", { id, organizationId: ORG, projectNumber: num, name: `Job ${num}`, clientId: "c1", status: "QUOTED", isTemplate: false, total: 1, revision: 1, ...(pm ? { projectManagerId: pm } : {}) });
    await project("p1", "#1", "pm_in");
    await project("p2", "#2", "pm_out");
    await project("p3", "#3");
    for (const [id, projectId] of [["q1", "p1"], ["q2", "p2"], ["q3", "p3"]]) {
      await ctx.db.insert("quotes", { id, organizationId: ORG, projectId, version: 1, status: "DRAFT", snapshot: { total: 1 } });
    }
  });
}

describe("financeHub.quotesPage project manager name", () => {
  test("names an org member, and leaves a non-member's id or no manager as null", async () => {
    const t = makeT();
    await seed(t);
    const page = await t.withIdentity(asUser).query(api.financeHub.quotesPage, { orgId: ORG, segment: "draft" });
    const pm = Object.fromEntries((page.items as unknown as { id: string; project: { projectManager: string | null } }[]).map((r) => [r.id, r.project.projectManager]));
    expect(pm).toEqual({ q1: "Pat Manager", q2: null, q3: null });
  });

  test("another org's caller is refused and learns no name", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity({ subject: "user_1", orgId: "org_B" }).query(api.financeHub.quotesPage, { orgId: ORG, segment: "draft" })).rejects.toThrow();
  });
});
