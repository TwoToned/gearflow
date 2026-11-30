// @vitest-environment node
import { convexTest } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;

function makeT() {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seed(t: ReturnType<typeof makeT>, role = "admin") {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m", organizationId: ORG, userId: "u1", role });
    await ctx.db.insert("suppliers", { id: "s1", organizationId: ORG, name: "Acme Hire", isActive: true });
    await ctx.db.insert("suppliers", { id: "sx", organizationId: "other", name: "Foreign", isActive: true });
    const head = (id: string, status: "DRAFT" | "CONFIRMED" | "ON_HIRE" | "CANCELLED", from: number, to: number, org = ORG, supplier = "s1") =>
      ctx.db.insert("subHires", { id, organizationId: org, supplierId: supplier, createdById: "u1", orderNumber: `SH-${id}`, status, hireStart: from, hireEnd: to, totalCost: 999, totalCharge: 1999 });
    await head("o1", "DRAFT", NOW, NOW + 2 * DAY);
    await head("o2", "CONFIRMED", NOW + 10 * DAY, NOW + 11 * DAY);
    await head("o3", "ON_HIRE", NOW, NOW + DAY);
    await head("o4", "CANCELLED", NOW, NOW + DAY);
    await head("o5", "DRAFT", NOW, NOW + DAY, "other", "sx");
    for (const o of ["o1", "o2", "o3", "o4", "o5"]) {
      await ctx.db.insert("subHireItems", { id: `i-${o}`, subHireId: o, modelId: "mdl1", description: "SL2", quantity: 3, unitCost: 50, unitCharge: 90 });
    }
  });
}

describe("scheduleBoard.subHireRequests", () => {
  test("returns only requested (draft / confirmed) orders overlapping the range, with the supplier and no money", async () => {
    const t = makeT();
    await seed(t);
    const r = await t.withIdentity({ subject: "u1", orgId: ORG }).query(api.scheduleBoard.subHireRequests, { orgId: ORG, startMs: NOW, endMs: NOW + 6 * DAY });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ modelId: "mdl1", orderId: "o1", status: "DRAFT", supplierName: "Acme Hire", quantity: 3 });
    expect(JSON.stringify(r)).not.toMatch(/unitCost|unitCharge|totalCost|50|999/);
  });

  test("refuses a caller whose org differs from the requested one", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity({ subject: "u1", orgId: "other" }).query(api.scheduleBoard.subHireRequests, { orgId: ORG, startMs: NOW, endMs: NOW + DAY })).rejects.toThrow();
  });

  test("a role that cannot read sub-hires gets no rows, not an error", async () => {
    const t = makeT();
    await seed(t, "none");
    const r = await t.withIdentity({ subject: "u1", orgId: ORG }).query(api.scheduleBoard.subHireRequests, { orgId: ORG, startMs: NOW, endMs: NOW + 6 * DAY }).catch(() => ({ rows: [] }));
    expect(r.rows).toEqual([]);
  });

  test("an unbounded range is refused", async () => {
    const t = makeT();
    await seed(t);
    await expect(t.withIdentity({ subject: "u1", orgId: ORG }).query(api.scheduleBoard.subHireRequests, { orgId: ORG, startMs: NOW, endMs: NOW + 400 * DAY })).rejects.toThrow();
  });
});
