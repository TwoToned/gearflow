// @vitest-environment node
//
// `crewAssignments.listByCrewMember` — the crew iCal feed's read: ONE member's
// assignments through the global `by_crewMemberId` index, never another org's.
import { convexTest } from "convex-test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const SERVICE = { subject: "gearflow-service", svc: true };

describe("crewAssignments.listByCrewMember", () => {
  test("returns only that member's rows in the given org", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("crewAssignments", { id: "a1", organizationId: "org_A", projectId: "p1", crewMemberId: "cm1", status: "CONFIRMED" });
      await ctx.db.insert("crewAssignments", { id: "a2", organizationId: "org_A", projectId: "p2", crewMemberId: "cm1", status: "PENDING" });
      await ctx.db.insert("crewAssignments", { id: "a3", organizationId: "org_A", projectId: "p1", crewMemberId: "cm2", status: "CONFIRMED" });
      // Same member id in another org (global index): must never leak.
      await ctx.db.insert("crewAssignments", { id: "a4", organizationId: "org_B", projectId: "p9", crewMemberId: "cm1", status: "CONFIRMED" });
    });
    const rows = await t.withIdentity(SERVICE).query(api.crewAssignments.listByCrewMember, { crewMemberId: "cm1", orgId: "org_A" });
    expect(rows.map((r) => r.id).sort()).toEqual(["a1", "a2"]);
  });

  test("rejects an unauthenticated caller", async () => {
    const t = convexTest(schema, modules);
    await expect(t.query(api.crewAssignments.listByCrewMember, { crewMemberId: "cm1", orgId: "org_A" })).rejects.toThrow();
  });
});
