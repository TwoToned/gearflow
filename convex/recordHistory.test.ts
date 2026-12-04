// @vitest-environment node
//
// BK-P: activityLog.recordHistory: a People record's own rows plus the rows of what hangs off it, each with a DERIVED
// type word; bounded, newest first, org-checked, money gated.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { historyType } from "./lib/historyType";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1", OTHER = "org_2";
const asUser = { subject: "u1", orgId: ORG };
const asAgent = { subject: "u1", orgId: ORG, akid: "key_1" };
const asOther = { subject: "uo", orgId: OTHER };

async function seed(): Promise<T> {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: "u1", role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: OTHER, userId: "uo", role: "owner" });
    await ctx.db.insert("apiKeys", { id: "key_1", organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "h", scopes: JSON.stringify(["*"]), isActive: true, actingUserId: "u1", createdById: "u1", noFinancials: true });
    await ctx.db.insert("clients", { id: "c1", organizationId: ORG, name: "Acme", isActive: true } as never);
    await ctx.db.insert("projects", { id: "p1", organizationId: ORG, clientId: "c1", name: "Gig", projectNumber: "P1", status: "QUOTED", isTemplate: false } as never);
    await ctx.db.insert("projects", { id: "pf", organizationId: OTHER, clientId: "c1", name: "Foreign", projectNumber: "PF", status: "QUOTED", isTemplate: false } as never);
    await ctx.db.insert("invoices", { id: "i1", organizationId: ORG, clientId: "c1", projectId: "p1", kind: "FULL", status: "ISSUED", subtotal: 90, taxAmount: 10, total: 100 } as never);
    await ctx.db.insert("crewMembers", { id: "cm1", organizationId: ORG, firstName: "Bo", lastName: "Crew", isActive: true });
    await ctx.db.insert("crewAssignments", { id: "a1", organizationId: ORG, projectId: "p1", crewMemberId: "cm1", status: "CONFIRMED" });
    await ctx.db.insert("crewTimeEntries", { id: "te1", organizationId: ORG, crewMemberId: "cm1", date: 1, startTime: "09:00", endTime: "17:00", status: "DRAFT" } as never);
    const log = (id: string, org: string, entityType: string, entityId: string, createdAt: number, extra: Record<string, unknown> = {}) =>
      ctx.db.insert("activityLogs", { id, organizationId: org, action: "UPDATE", entityType, entityId, entityName: "x", userName: "U", summary: id, createdAt, ...extra } as never);
    await log("l-client", ORG, "client", "c1", 10);
    await log("l-job", ORG, "project", "p1", 20);
    await log("l-inv", ORG, "invoice", "i1", 30);
    await log("l-foreign", OTHER, "project", "pf", 40);
    await log("l-call", ORG, "crew_assignment", "a1", 50);
    await log("l-time", ORG, "crew_time_entry", "te1", 60);
    await log("l-member", ORG, "crew_member", "cm1", 5);
  });
  return t;
}
const hist = (t: T, who: { subject: string; orgId: string; akid?: string }, kind: "client" | "crew" | "supplier" | "order", id: string, orgId = ORG) =>
  t.withIdentity(who).query(api.activityLog.recordHistory, { orgId, kind, id });

describe("historyType", () => {
  test("derives each word from the row's own entity / details", () => {
    expect(historyType("client", { entityType: "project" })).toBe("job");
    expect(historyType("client", { entityType: "invoice" })).toBe("money");
    expect(historyType("client", { entityType: "client" })).toBe("change");
    expect(historyType("crew", { entityType: "crew_assignment" })).toBe("call");
    expect(historyType("crew", { entityType: "crew_time_entry" })).toBe("time");
    expect(historyType("supplier", { entityType: "supplierOrder" })).toBe("order");
    expect(historyType("order", { entityType: "supplierOrder", details: { fieldEdit: { after: { status: "RECEIVED" } } } })).toBe("status");
    expect(historyType("order", { entityType: "supplierOrder", details: { rowOp: { table: "supplierOrderFiles" } } })).toBe("file");
    expect(historyType("order", { entityType: "supplierOrder", details: { fieldEdit: { after: { notes: "n" } } } })).toBe("change");
  });
});

describe("activityLog.recordHistory", () => {
  test("a client: its own rows plus its jobs and invoices, newest first, each typed; never another org's", async () => {
    const t = await seed();
    const res = await hist(t, asUser, "client", "c1");
    expect(res?.items.map((i) => [i.id, i.type])).toEqual([["l-inv", "money"], ["l-job", "job"], ["l-client", "change"]]);
  });

  test("a client's invoice rows are absent for a noFinancials key (money behind the job-cost line)", async () => {
    const t = await seed();
    const res = await hist(t, asAgent, "client", "c1");
    expect(res?.items.map((i) => i.id)).toEqual(["l-job", "l-client"]);
  });

  test("a crew member: calls and time entries typed", async () => {
    const t = await seed();
    const res = await hist(t, asUser, "crew", "cm1");
    expect(res?.items.map((i) => [i.id, i.type])).toEqual([["l-time", "time"], ["l-call", "call"], ["l-member", "change"]]);
  });

  test("another org's caller is refused for this org, and gets null for a record that is not theirs", async () => {
    const t = await seed();
    await expect(hist(t, asOther, "client", "c1")).rejects.toThrow();
    expect(await hist(t, asOther, "client", "c1", OTHER)).toBeNull();
  });
});
