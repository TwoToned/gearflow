// @vitest-environment node
//
// The owner-run ITEMIZED kit backfill: dry run by default and then changes nothing; applying fixes ONLY unquoted jobs
// (no SENT / ACCEPTED / EXPIRED quote, no ISSUED invoice, not a template, not pricing-locked) through the one helper;
// quoted, invoiced, template and locked jobs are returned for review, untouched; internal-only; idempotent.
import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "./schema";
import { readFileSync } from "node:fs";
import { internal } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");
const ORG = "org_1";
const OTHER_ORG = "org_2";
const NOW = Date.now();

type T = TestConvex<typeof schema>;

/** One job with one pre-fix ITEMIZED kit: parent has NO lineTotal, members priced 40 + 15 (a 3rd, unpriced). */
async function addJob(t: T, id: string, over: Record<string, unknown> = {}, org = ORG) {
  await t.run(async (ctx) => {
    await ctx.db.insert("projects", {
      id, organizationId: org, projectNumber: `N-${id}`, name: `Job ${id}`, status: "QUOTING", isTemplate: false, liveVersionId: `v-${id}`,
      createdAt: NOW, updatedAt: NOW, ...over,
    } as never);
    await ctx.db.insert("projectVersions", { id: `v-${id}`, organizationId: org, projectId: id, number: 1, contentState: "ready", createdAt: NOW, createdById: "u1" });
    const base = { organizationId: org, projectId: id, versionId: `v-${id}`, type: "EQUIPMENT" as const, status: "CONFIRMED" as const, pricingType: "PER_DAY" as const, duration: 1, createdAt: NOW, updatedAt: NOW };
    await ctx.db.insert("projectLineItems", { ...base, id: `kl-${id}`, lineageId: `kl-${id}`, kitId: "k1", description: "KIT", quantity: 1, sortOrder: 0, pricingMode: "ITEMIZED" });
    const member = (n: number, lineTotal: number | undefined) => ({ ...base, id: `m${n}-${id}`, lineageId: `m${n}-${id}`, isKitChild: true, parentLineItemId: `kl-${id}`, description: `M${n}`, quantity: 1, unitPrice: lineTotal, lineTotal, sortOrder: n });
    await ctx.db.insert("projectLineItems", member(1, 40));
    await ctx.db.insert("projectLineItems", member(2, 15));
    await ctx.db.insert("projectLineItems", member(3, undefined));
  });
}
const addQuote = (t: T, projectId: string, status: string, over: Record<string, unknown> = {}) =>
  t.run(async (ctx) => {
    await ctx.db.insert("quotes", { id: `q-${projectId}-${status}`, organizationId: ORG, projectId, status, snapshot: {}, version: 1, createdAt: NOW, updatedAt: NOW, ...over } as never);
  });
const addInvoice = (t: T, projectId: string, status: string) =>
  t.run(async (ctx) => {
    await ctx.db.insert("invoices", { id: `i-${projectId}-${status}`, organizationId: ORG, projectId, status, clientId: "c1", kind: "FULL", subtotal: 0, taxAmount: 0, total: 0, invoiceNumber: `INV-${projectId}`, createdAt: NOW, updatedAt: NOW } as never);
  });
const kit = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", `kl-${id}`)).first());
const proj = (t: T, id: string) => t.run(async (ctx) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first());
const run = (t: T, over: Record<string, unknown> = {}) =>
  t.mutation(internal.backfillItemizedKitTotals.backfillItemizedKitTotalsPage, { orgId: ORG, cursor: null, ...over });

async function seedAll(t: T) {
  await addJob(t, "open"); // UNQUOTED
  await addJob(t, "draftq"); // a DRAFT quote has not been shown to the client: still UNQUOTED
  await addQuote(t, "draftq", "DRAFT");
  await addJob(t, "sent");
  await addQuote(t, "sent", "SENT", { validUntil: NOW + 86_400_000 });
  await addJob(t, "expired");
  await addQuote(t, "expired", "SENT", { validUntil: NOW - 86_400_000 }); // derived EXPIRED
  await addJob(t, "accepted");
  await addQuote(t, "accepted", "ACCEPTED");
  await addJob(t, "invoiced");
  await addInvoice(t, "invoiced", "ISSUED");
  await addJob(t, "voidinv"); // a VOID invoice is not a document the client holds
  await addInvoice(t, "voidinv", "VOID");
  await addJob(t, "template", { isTemplate: true });
  await addJob(t, "locked", { pricingLocked: true });
  await addJob(t, "foreign", {}, OTHER_ORG);
}

describe("backfillItemizedKitTotalsPage", () => {
  test("a dry run (the default) changes nothing and returns both lists", async () => {
    const t = convexTest(schema, modules);
    await seedAll(t);
    const before = await t.run(async (ctx) => ({ lines: await ctx.db.query("projectLineItems").collect(), projects: await ctx.db.query("projects").collect() }));
    const r = await run(t);
    expect(r.dryRun).toBe(true);
    expect(r.fixedKitLines).toBe(0);
    expect(r.unquoted.map((e) => e.projectId).sort()).toEqual(["draftq", "open", "voidinv"]);
    expect(r.review.map((e) => [e.projectId, e.reasons]).sort()).toEqual([
      ["accepted", ["QUOTE_SENT"]], ["expired", ["QUOTE_SENT"]], ["invoiced", ["INVOICE_ISSUED"]],
      ["locked", ["PRICING_LOCKED"]], ["sent", ["QUOTE_SENT"]], ["template", ["TEMPLATE"]],
    ]);
    const open = r.unquoted.find((e) => e.projectId === "open")!;
    expect(open).toMatchObject({ projectNumber: "N-open", name: "Job open", status: "QUOTING", kitLineIds: ["kl-open"], delta: 55, reasons: [] });
    const after = await t.run(async (ctx) => ({ lines: await ctx.db.query("projectLineItems").collect(), projects: await ctx.db.query("projects").collect() }));
    expect(after).toEqual(before);
  });

  test("apply fixes ONLY the unquoted jobs; quoted, invoiced, template and locked jobs are untouched; the review list still comes back", async () => {
    const t = convexTest(schema, modules);
    await seedAll(t);
    const untouched = ["sent", "expired", "accepted", "invoiced", "template", "locked", "foreign"];
    const before = await Promise.all(untouched.map(async (id) => [await kit(t, id), await proj(t, id)]));
    const r = await run(t, { dryRun: false });
    expect(r.dryRun).toBe(false);
    expect(r.fixedKitLines).toBe(3);
    for (const id of ["open", "draftq", "voidinv"]) {
      expect((await kit(t, id))?.lineTotal).toBe(55);
      expect((await proj(t, id))?.equipmentRevenue).toBe(55);
      expect((await proj(t, id))?.subtotal).toBe(55);
    }
    expect(await Promise.all(untouched.map(async (id) => [await kit(t, id), await proj(t, id)]))).toEqual(before);
    expect(r.review.map((e) => e.projectId).sort()).toEqual(["accepted", "expired", "invoiced", "locked", "sent", "template"]);
    // one audit row per fixed job
    expect(await t.run(async (ctx) => ctx.db.query("activityLogs").collect())).toHaveLength(3);
  });

  test("an issued invoice buried under hundreds of other invoices still sends the job to REVIEW, never to a fix", async () => {
    const t = convexTest(schema, modules);
    await addJob(t, "busy");
    await t.run(async (ctx) => {
      for (let n = 0; n < 230; n++) {
        await ctx.db.insert("invoices", { id: `iv-${n}`, organizationId: ORG, projectId: "busy", status: "VOID", clientId: "c1", kind: "FULL", subtotal: 0, taxAmount: 0, total: 0, createdAt: NOW, updatedAt: NOW } as never);
      }
      await ctx.db.insert("invoices", { id: "iv-issued", organizationId: ORG, projectId: "busy", status: "ISSUED", clientId: "c1", kind: "FULL", subtotal: 0, taxAmount: 0, total: 0, createdAt: NOW, updatedAt: NOW } as never);
    });
    const r = await run(t, { dryRun: false });
    expect(r.unquoted).toEqual([]);
    expect(r.review.map((e) => [e.projectId, e.reasons])).toEqual([["busy", ["INVOICE_ISSUED"]]]);
    expect(r.fixedKitLines).toBe(0);
    expect((await kit(t, "busy"))?.lineTotal).toBeUndefined();
  });

  test("it is idempotent: a second apply finds nothing left to fix", async () => {
    const t = convexTest(schema, modules);
    await seedAll(t);
    await run(t, { dryRun: false });
    const again = await run(t, { dryRun: false });
    expect(again.fixedKitLines).toBe(0);
    expect(again.unquoted).toEqual([]);
    expect((await kit(t, "open"))?.lineTotal).toBe(55);
  });

  test("a kit that already carries a total, a KIT_PRICE kit and a kit with no priced member are not candidates", async () => {
    const t = convexTest(schema, modules);
    await addJob(t, "carries");
    await addJob(t, "bundle");
    await addJob(t, "blank");
    await t.run(async (ctx) => {
      const patch = async (id: string, set: Record<string, unknown>) => {
        const r = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
        await ctx.db.patch(r!._id, set as never);
      };
      await patch("kl-carries", { lineTotal: 55 });
      await patch("kl-bundle", { pricingMode: "KIT_PRICE" });
      await patch("m1-blank", { unitPrice: undefined, lineTotal: undefined });
      await patch("m2-blank", { unitPrice: undefined, lineTotal: undefined });
    });
    const r = await run(t, { dryRun: false });
    expect(r.unquoted).toEqual([]);
    expect(r.review).toEqual([]);
    expect((await kit(t, "blank"))?.lineTotal).toBeUndefined();
  });

  test("it never reads another org's jobs", async () => {
    const t = convexTest(schema, modules);
    await addJob(t, "foreign", {}, OTHER_ORG);
    const r = await run(t, { dryRun: false });
    expect(r.unquoted).toEqual([]);
    expect((await kit(t, "foreign"))?.lineTotal).toBeUndefined();
  });

  test("a project whose kit lines sit on a non-live version is not held back by the lock", async () => {
    const t = convexTest(schema, modules);
    await addJob(t, "lockedv2", { pricingLocked: true });
    await t.run(async (ctx) => {
      await ctx.db.insert("projectVersions", { id: "v2", organizationId: ORG, projectId: "lockedv2", number: 2, contentState: "ready", createdAt: NOW, createdById: "u1" });
      const lines = await ctx.db.query("projectLineItems").withIndex("by_organizationId", (q) => q.eq("organizationId", ORG)).collect();
      for (const l of lines) await ctx.db.patch(l._id, { versionId: "v2" });
    });
    const r = await run(t, { dryRun: false });
    expect(r.fixedKitLines).toBe(1);
    expect((await kit(t, "lockedv2"))?.lineTotal).toBe(55);
  });

  test("it is internal only: absent from the API registry and the agent surface", () => {
    const registry = readFileSync(new URL("../src/lib/api/registry.generated.ts", import.meta.url), "utf8");
    expect(registry).not.toContain("backfillItemizedKitTotals");
    const source = readFileSync(new URL("./backfillItemizedKitTotals.ts", import.meta.url), "utf8");
    expect(source).toContain("internalMutation(");
    expect(source).not.toMatch(/export const agentOps|requireService\(|[^l]Mutation\(\{/);
  });
});
