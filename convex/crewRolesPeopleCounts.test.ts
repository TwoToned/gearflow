// @vitest-environment node
//
// `crewRoles.peopleCounts`: crew per role for the roles sheet, this org's crew only, no pay in the payload.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const asUser = { subject: "user_1", orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}
async function seed(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "user_1", role: "viewer" });
    await ctx.db.insert("crewRoles", { id: "r1", organizationId: ORG, name: "FOH", isActive: true, defaultRate: 50 } as never);
    await ctx.db.insert("crewRoles", { id: "r2", organizationId: ORG, name: "Rigger", isActive: true } as never);
    const crew = (id: string, org: string, roleId: string) => ctx.db.insert("crewMembers", { id, organizationId: org, firstName: id, lastName: "X", crewRoleId: roleId } as never);
    await crew("c1", ORG, "r1");
    await crew("c2", ORG, "r1");
    await crew("c3", "org_2", "r1"); // another tenant's row on the same role id is never counted
  });
}

describe("crewRoles.peopleCounts", () => {
  test("counts this org's crew per role, zero for an unused role, and carries no pay", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity(asUser).query(api.crewRoles.peopleCounts, { orgId: ORG });
    expect(r).toEqual({ counts: { r1: 2, r2: 0 }, atLeast: [] });
  });

  test("another org's caller is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity({ subject: "user_1", orgId: "org_2" }).query(api.crewRoles.peopleCounts, { orgId: ORG })).rejects.toThrow();
  });
});
