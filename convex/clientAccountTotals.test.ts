// @vitest-environment node
//
// BK-P: clientRecord.clientAccount carries a per-job total (`jobTotals`) and each quote's frozen total, both behind the
// job-cost line: absent for a noFinancials key (the whole read is null), never zero, and org-scoped.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;
const ORG = "org_1";
const OTHER = "org_2";
const USER = "user_1";
const asUser = { subject: USER, orgId: ORG };
const asAgent = { subject: USER, orgId: ORG, akid: "key_1" };
const asOther = { subject: "user_o", orgId: OTHER };

async function seed(): Promise<T> {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
    await ctx.db.insert("members", { id: "m2", organizationId: OTHER, userId: "user_o", role: "owner" });
    await ctx.db.insert("apiKeys", { id: "key_1", organizationId: ORG, name: "k", prefix: "gf_live_aaaaaa", tokenHash: "h", scopes: JSON.stringify(["*"]), isActive: true, actingUserId: USER, createdById: USER, noFinancials: true });
    await ctx.db.insert("clients", { id: "c1", organizationId: ORG, name: "Acme", isActive: true } as never);
    const job = (id: string, total: number | undefined, extra: Record<string, unknown> = {}) =>
      ctx.db.insert("projects", { id, organizationId: ORG, clientId: "c1", name: id, projectNumber: id, status: "QUOTED", isTemplate: false, total, updatedAt: 1, ...extra } as never);
    await job("p1", 4321.5);
    await job("p2", undefined);
    await job("pt", 99, { isTemplate: true });
    await ctx.db.insert("quotes", { id: "q1", organizationId: ORG, projectId: "p1", version: 1, status: "SENT", snapshot: { total: 4000.25 }, validUntil: 9e12, sentAt: 5 } as never);
    await ctx.db.insert("quotes", { id: "q2", organizationId: ORG, projectId: "p1", version: 2, status: "DRAFT", snapshot: {}, sentAt: 4 } as never);
  });
  return t;
}
const account = (t: T, who: { subject: string; orgId: string; akid?: string }, orgId = ORG) =>
  t.withIdentity(who).query(api.clientRecord.clientAccount, { orgId, clientId: "c1", now: 1 });

describe("clientAccount totals", () => {
  test("per-job totals come from the jobs' stored total; a job with none has no entry; templates are out", async () => {
    const t = await seed();
    const res = await account(t, asUser);
    expect(res?.jobTotals).toEqual([{ projectId: "p1", total: 4321.5 }]);
  });

  test("facts: quoted = jobs still quoting, lifetime = every job but cancelled (the list's own derivation)", async () => {
    const t = await seed();
    await t.run(async (ctx) => {
      await ctx.db.insert("projects", { id: "p3", organizationId: ORG, clientId: "c1", name: "p3", projectNumber: "p3", status: "CANCELLED", isTemplate: false, total: 1000, updatedAt: 1 } as never);
    });
    const res = await account(t, asUser);
    expect(res?.facts).toEqual({ quoted: 4321.5, lifetime: 4321.5 });
  });

  test("each quote carries its frozen snapshot total, null when it has none", async () => {
    const t = await seed();
    const res = await account(t, asUser);
    expect(res?.quotes.find((q) => q.id === "q1")?.total).toBe(4000.25);
    expect(res?.quotes.find((q) => q.id === "q2")?.total).toBeNull();
  });

  test("a noFinancials key gets no read at all: no total anywhere", async () => {
    const t = await seed();
    expect(await account(t, asAgent)).toBeNull();
  });

  test("another org's caller is refused for this org, and sees nothing of it from their own", async () => {
    const t = await seed();
    await expect(account(t, asOther)).rejects.toThrow();
    expect(await account(t, asOther, OTHER)).toBeNull();
  });
});
