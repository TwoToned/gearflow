// @vitest-environment node
//
// convex/financeOrg.ts `bundle`/`counts` — the org-level Finance section
// (#992, Phase F). End-to-end integration test through a real Convex-test DB
// (schema.ts, real indexes), verifying each of the six sections against a
// fixture that mixes true positives with deliberate "noise" (a different
// org's rows, an ACCEPTED quote, a CANCELLED project's draft, a PAID
// invoice) that must NOT surface — same convention as
// `overbookingBoard.test.ts`. A separate describe block proves the
// aggregation is bounded (SECTION_CAP), not a per-project loop, per the
// design doc's explicit test-plan requirement for this query.
import { convexTest, type TestConvex } from "convex-test";
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test";
import { describe, test, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { SECTION_CAP } from "./financeOrg";

const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const ORG = "org_1";
const OTHER_ORG = "org_2";
const USER = "user_1";
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const asUser = { subject: USER, orgId: ORG };

function makeT(): T {
  const t = convexTest(schema, modules);
  registerRateLimiter(t, "rateLimiter");
  return t;
}

async function seedCoreFixture(t: T) {
  await t.run(async (ctx) => {
    await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });

    await ctx.db.insert("clients", {
      id: "cli_deposit", organizationId: ORG, name: "Deposit Client", isActive: true,
      paymentProfile: "DEPOSIT_BALANCE", profileDepositPercent: 30,
    });
    await ctx.db.insert("clients", { id: "cli_full", organizationId: ORG, name: "Full Upfront Client", isActive: true });

    // P_sent: CONFIRMED, has a live SENT quote v1 — expiring soon (3 days out).
    await ctx.db.insert("projects", {
      id: "P_sent", organizationId: ORG, projectNumber: "P-SENT", name: "Sent job", status: "QUOTED",
      clientId: "cli_full", isTemplate: false, total: 5000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_sent", organizationId: ORG, projectId: "P_sent", version: 1, status: "SENT",
      sentAt: NOW - 10 * DAY, validUntil: NOW + 3 * DAY, snapshot: { total: 5000 }, createdAt: NOW - 10 * DAY,
    });

    // P_accepted: an ACCEPTED quote must NOT appear in quotesOut or expiring.
    await ctx.db.insert("projects", {
      id: "P_accepted", organizationId: ORG, projectNumber: "P-ACC", name: "Accepted job", status: "CONFIRMED",
      clientId: "cli_full", isTemplate: false, total: 7000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_accepted", organizationId: ORG, projectId: "P_accepted", version: 1, status: "ACCEPTED",
      sentAt: NOW - 20 * DAY, validUntil: NOW + 10 * DAY, acceptedAt: NOW - 15 * DAY,
      snapshot: { total: 7000 }, createdAt: NOW - 20 * DAY,
    });

    // P_draft: an active project with an unsent DRAFT — "Never sent".
    await ctx.db.insert("projects", {
      id: "P_draft", organizationId: ORG, projectNumber: "P-DRAFT", name: "Unsent job", status: "ENQUIRY",
      clientId: "cli_full", isTemplate: false, total: 1200, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_draft", organizationId: ORG, projectId: "P_draft", version: 1, status: "DRAFT", snapshot: null, createdAt: NOW - 2 * DAY,
    });

    // P_draft_cancelled: DRAFT on a CANCELLED project — noise, must NOT surface.
    await ctx.db.insert("projects", {
      id: "P_draft_cancelled", organizationId: ORG, projectNumber: "P-CANC", name: "Cancelled job", status: "CANCELLED",
      clientId: "cli_full", isTemplate: false, total: 900, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_draft_cancelled", organizationId: ORG, projectId: "P_draft_cancelled", version: 1, status: "DRAFT", snapshot: null, createdAt: NOW - 1 * DAY,
    });

    // P_uninvoiced: CONFIRMED, full-upfront client, no invoice at all — the
    // old "Confirmed but uninvoiced" section is gone; it must not surface
    // anywhere on the board.
    await ctx.db.insert("projects", {
      id: "P_uninvoiced", organizationId: ORG, projectNumber: "P-UNINV", name: "No invoice yet", status: "CONFIRMED",
      clientId: "cli_full", isTemplate: false, total: 3000, rentalEndDate: NOW + 5 * DAY, createdAt: NOW, updatedAt: NOW, revision: 1,
    });

    // P_deposit_due: CONFIRMED, DEPOSIT_BALANCE client, no DEPOSIT invoice —
    // "Deposit due".
    await ctx.db.insert("projects", {
      id: "P_deposit_due", organizationId: ORG, projectNumber: "P-DEP", name: "Deposit owing", status: "CONFIRMED",
      clientId: "cli_deposit", isTemplate: false, total: 4000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });

    // P_deposit_paid: DEPOSIT_BALANCE client, deposit already ISSUED — must NOT
    // surface in "Deposit due".
    await ctx.db.insert("projects", {
      id: "P_deposit_paid", organizationId: ORG, projectNumber: "P-DEPOK", name: "Deposit invoiced", status: "CONFIRMED",
      clientId: "cli_deposit", isTemplate: false, total: 6000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("invoices", {
      id: "INV_deposit_paid", organizationId: ORG, projectId: "P_deposit_paid", clientId: "cli_deposit",
      kind: "DEPOSIT", status: "ISSUED", paymentStatus: "PAID", invoiceNumber: "INV-1",
      issuedAt: NOW - 5 * DAY, subtotal: 1800, taxAmount: 0, total: 1800,
    });

    // P_outstanding: CONFIRMED, an ISSUED-but-unpaid FULL invoice — "Outstanding".
    await ctx.db.insert("projects", {
      id: "P_outstanding", organizationId: ORG, projectNumber: "P-OUT", name: "Owes money", status: "CONFIRMED",
      clientId: "cli_full", isTemplate: false, total: 9000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("invoices", {
      id: "INV_outstanding", organizationId: ORG, projectId: "P_outstanding", clientId: "cli_full",
      kind: "FULL", status: "ISSUED", paymentStatus: "UNPAID", invoiceNumber: "INV-2",
      issuedAt: NOW - 3 * DAY, dueDate: NOW + 11 * DAY, subtotal: 9000, taxAmount: 0, total: 9000,
    });

    // P_cancelled_quote: a still-SENT quote on a CANCELLED job — dead, must not
    // show as "out" or "expiring".
    await ctx.db.insert("projects", {
      id: "P_cancelled_quote", organizationId: ORG, projectNumber: "P-CQ", name: "Cancelled with quote", status: "CANCELLED",
      clientId: "cli_full", isTemplate: false, total: 800, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_cancelled", organizationId: ORG, projectId: "P_cancelled_quote", version: 1, status: "SENT",
      sentAt: NOW - 5 * DAY, validUntil: NOW + 2 * DAY, snapshot: { total: 800 }, createdAt: NOW - 5 * DAY,
    });

    // Expired quotes: fresh (shows), acknowledged (hidden), stale > 7 days (hidden).
    for (const [suffix, extra, expiredDaysAgo] of [
      ["fresh", {}, 2],
      ["acked", { expiredAcknowledgedAt: NOW - DAY }, 2],
      ["stale", {}, 9],
    ] as const) {
      await ctx.db.insert("projects", {
        id: `P_exp_${suffix}`, organizationId: ORG, projectNumber: `P-EXP-${suffix}`, name: `Expired ${suffix}`, status: "QUOTED",
        clientId: "cli_full", isTemplate: false, total: 100, createdAt: NOW, updatedAt: NOW, revision: 1,
      });
      await ctx.db.insert("quotes", {
        id: `Q_exp_${suffix}`, organizationId: ORG, projectId: `P_exp_${suffix}`, version: 1, status: "SENT",
        sentAt: NOW - 30 * DAY, validUntil: NOW - expiredDaysAgo * DAY, snapshot: { total: 100 }, createdAt: NOW - 30 * DAY, ...extra,
      });
    }

    // NOISE: a different org entirely — every one of its rows must never surface
    // under ORG's bundle (R-8.4.3 cross-org check).
    await ctx.db.insert("members", { id: "m2", organizationId: OTHER_ORG, userId: "user_2", role: "owner" });
    await ctx.db.insert("clients", { id: "cli_other", organizationId: OTHER_ORG, name: "Other Org Client", isActive: true });
    await ctx.db.insert("projects", {
      id: "P_other", organizationId: OTHER_ORG, projectNumber: "OTHER-1", name: "Other org job", status: "CONFIRMED",
      clientId: "cli_other", isTemplate: false, total: 2000, createdAt: NOW, updatedAt: NOW, revision: 1,
    });
    await ctx.db.insert("quotes", {
      id: "Q_other", organizationId: OTHER_ORG, projectId: "P_other", version: 1, status: "SENT",
      sentAt: NOW - 1 * DAY, validUntil: NOW + 30 * DAY, snapshot: { total: 2000 }, createdAt: NOW - 1 * DAY,
    });
    await ctx.db.insert("invoices", {
      id: "INV_other", organizationId: OTHER_ORG, projectId: "P_other", clientId: "cli_other",
      kind: "FULL", status: "ISSUED", paymentStatus: "UNPAID", invoiceNumber: "OTHER-INV-1",
      issuedAt: NOW - 1 * DAY, subtotal: 2000, taxAmount: 0, total: 2000,
    });
  });
}

describe("financeOrg.bundle", () => {
  test("requires org membership (rejects an unauthenticated call)", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await expect(t.query(api.financeOrg.bundle, { orgId: ORG, now: NOW })).rejects.toThrow();
  });

  test("cross-org: a caller authenticated for ORG never sees OTHER_ORG's rows", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });

    const allProjectIds = [
      ...result.quotesOut.map((r) => r.project.id),
      ...result.expiring.map((r) => r.project.id),
      ...result.neverSent.map((r) => r.project.id),
      ...result.outstanding.map((r) => r.project.id),
    ];
    expect(allProjectIds).not.toContain("P_other");
  });

  test("rejects a caller whose token org doesn't match the requested orgId (IDOR)", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await expect(
      t.withIdentity({ subject: "user_2", orgId: OTHER_ORG }).query(api.financeOrg.bundle, { orgId: ORG, now: NOW }),
    ).rejects.toThrow();
  });

  test("quotesOut: only the live SENT quote, not the ACCEPTED one", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.quotesOut.map((r) => r.quoteId)).toEqual(["Q_sent"]);
    expect(result.quotesOut.map((r) => r.quoteId)).not.toContain("Q_accepted");
  });

  test("expiring: the SENT quote inside the 7-day window", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.expiring.map((r) => r.quoteId)).toEqual(["Q_exp_fresh", "Q_sent"]);
    // Q_accepted's validUntil is 10 days out and it isn't SENT anyway.
    expect(result.expiring.map((r) => r.quoteId)).not.toContain("Q_accepted");
  });

  test("neverSent: the active project's DRAFT, excluding the CANCELLED project's DRAFT", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.neverSent.map((r) => r.quoteId)).toEqual(["Q_draft"]);
    expect(result.neverSent.map((r) => r.quoteId)).not.toContain("Q_draft_cancelled");
  });

  test("a SENT quote on a CANCELLED job is neither out nor expiring", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.quotesOut.map((r) => r.quoteId)).not.toContain("Q_cancelled");
    expect(result.expiring.map((r) => r.quoteId)).not.toContain("Q_cancelled");
  });

  test("expired quotes drop off once acknowledged or a week after expiry", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    const ids = result.expiring.map((r) => r.quoteId);
    expect(ids).toContain("Q_exp_fresh");
    expect(ids).not.toContain("Q_exp_acked");
    expect(ids).not.toContain("Q_exp_stale");
  });

  test("acknowledgeExpiredNative stamps the quote and removes it from Expiring", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await t.withIdentity(asUser).mutation(api.quotesWrites.acknowledgeExpiredNative, {
      id: "Q_exp_fresh", organizationId: ORG, actor: { userId: USER, userName: "U" }, auditId: "aud_ack", now: NOW,
    });
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.expiring.map((r) => r.quoteId)).not.toContain("Q_exp_fresh");
  });

  test("acknowledgeExpiredNative rejects a quote that has not expired", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await expect(
      t.withIdentity(asUser).mutation(api.quotesWrites.acknowledgeExpiredNative, {
        id: "Q_sent", organizationId: ORG, actor: { userId: USER, userName: "U" }, auditId: "aud_ack2", now: NOW,
      }),
    ).rejects.toThrow();
  });

  test("outstanding: the ISSUED+UNPAID invoice, excluding the PAID one", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.outstanding.map((r) => r.invoiceId)).toEqual(["INV_outstanding"]);
    expect(result.outstanding.map((r) => r.invoiceId)).not.toContain("INV_deposit_paid");
  });

  test("counts mirrors bundle's section lengths", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const [bundle, counts] = await Promise.all([
      t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW }),
      t.withIdentity(asUser).query(api.financeOrg.counts, { orgId: ORG, now: NOW }),
    ]);
    expect(counts).toEqual({
      quotesOutCount: bundle.quotesOut.length,
      expiringCount: bundle.expiring.length,
      neverSentCount: bundle.neverSent.length,
      outstandingCount: bundle.outstanding.length,
      overdueCount: 0, // INV_outstanding is due in 11 days
      overdueOutstanding: 0,
      overdueTruncated: false,
    });
  });

  test("counts returns a dollar total, so it needs the ROLE's invoice read: without it, null (never a throw)", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m_ghost", organizationId: ORG, userId: "ghost", role: "no-such-role" });
    });
    // A token for the org with no member row: requireOrgReadFor alone would let it through.
    expect(await t.withIdentity({ subject: "stranger", orgId: ORG }).query(api.financeOrg.counts, { orgId: ORG, now: NOW })).toBeNull();
    // A member whose role grants no invoice read.
    expect(await t.withIdentity({ subject: "ghost", orgId: ORG }).query(api.financeOrg.counts, { orgId: ORG, now: NOW })).toBeNull();
    // The org guard still throws on a mismatched org.
    await expect(t.withIdentity(asUser).query(api.financeOrg.counts, { orgId: OTHER_ORG, now: NOW })).rejects.toThrow();
  });
});

describe("financeOrg.counts — overdue invoices (D88)", () => {
  const P = (id: string, org = ORG) => ({
    id, organizationId: org, projectNumber: id, name: id, status: "CONFIRMED" as const, isTemplate: false, createdAt: NOW, updatedAt: NOW,
  });
  const inv = (id: string, extra: Record<string, unknown>, org = ORG) => ({
    id, organizationId: org, projectId: `P_${id}`, clientId: "cli_x", kind: "FULL" as const, status: "ISSUED" as const,
    paymentStatus: "UNPAID" as const, issuedAt: NOW - 40 * DAY, subtotal: 1000, taxAmount: 0, total: 1000, ...extra,
  });

  async function seedOverdue(t: T) {
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
      for (const id of ["late", "part", "paid", "today", "credit", "draft", "nodue"]) await ctx.db.insert("projects", P(`P_${id}`));
      await ctx.db.insert("projects", P("P_far", OTHER_ORG));
      // Overdue, nothing paid: owes 1000.
      await ctx.db.insert("invoices", inv("late", { dueDate: NOW - 5 * DAY }));
      // Overdue, part paid: owes 1000 - 300 paid - 100 credited = 600.
      await ctx.db.insert("invoices", inv("part", { dueDate: NOW - 2 * DAY, paymentStatus: "PARTIALLY_PAID", amountPaid: 300, xeroAmountCredited: 100 }));
      // Not overdue: settled; due today (still on time all day); a credit note; a draft; no due date.
      await ctx.db.insert("invoices", inv("paid", { dueDate: NOW - 9 * DAY, paymentStatus: "PAID", amountPaid: 1000 }));
      await ctx.db.insert("invoices", inv("today", { dueDate: NOW - 1000 }));
      await ctx.db.insert("invoices", inv("credit", { dueDate: NOW - 9 * DAY, kind: "CREDIT" }));
      await ctx.db.insert("invoices", inv("draft", { dueDate: NOW - 9 * DAY, status: "DRAFT" }));
      await ctx.db.insert("invoices", inv("nodue", {}));
      // Another org's overdue invoice never counts.
      await ctx.db.insert("invoices", inv("far", { dueDate: NOW - 9 * DAY }, OTHER_ORG));
    });
  }

  test("counts overdue invoices and sums what is still owed, derived from payments", async () => {
    const t = makeT();
    await seedOverdue(t);
    const c = (await t.withIdentity(asUser).query(api.financeOrg.counts, { orgId: ORG, now: NOW }))!;
    expect(c.overdueCount).toBe(2);
    expect(c.overdueOutstanding).toBe(1600);
    expect(c.overdueTruncated).toBe(false);
  });

  test("past the ISSUED cap the figure says it is a lower bound", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
      await ctx.db.insert("projects", P("P_x"));
      for (let i = 0; i < SECTION_CAP; i++) {
        await ctx.db.insert("invoices", { ...inv(`i${i}`, { dueDate: NOW - 5 * DAY }), projectId: "P_x" });
      }
    });
    const c = (await t.withIdentity(asUser).query(api.financeOrg.counts, { orgId: ORG, now: NOW }))!;
    expect(c.overdueTruncated).toBe(true);
    expect(c.overdueCount).toBe(SECTION_CAP);
  });

  test("a caller from another org is rejected", async () => {
    const t = makeT();
    await seedOverdue(t);
    await expect(
      t.withIdentity({ subject: "x", orgId: OTHER_ORG }).query(api.financeOrg.counts, { orgId: ORG, now: NOW }),
    ).rejects.toThrow();
  });
});

describe("financeOrg.expiringForNotifications", () => {
  test("returns the same quote the bundle's expiring section does — the board and notifier can't disagree", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const [bundle, notif] = await Promise.all([
      t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW }),
      t.withIdentity(asUser).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: NOW }),
    ]);
    expect(notif.map((r) => r.quoteId)).toEqual(bundle.expiring.map((r) => r.quoteId));
    expect(notif.map((r) => r.quoteId)).toEqual(["Q_exp_fresh", "Q_sent"]);
  });

  test("flat row shape carries projectId/projectNumber/clientName rather than a nested project object", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const notif = await t.withIdentity(asUser).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: NOW });
    expect(notif.filter((r) => r.quoteId === "Q_sent")).toEqual([
      expect.objectContaining({
        quoteId: "Q_sent",
        projectId: "P_sent",
        projectNumber: "P-SENT",
        clientName: "Full Upfront Client",
        version: 1,
      }),
    ]);
  });

  test("expired is the quote rule: hours left on the last day is daysLeft 0 and NOT expired", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const validUntil = NOW + 3 * DAY; // Q_sent
    const lastDay = await t.withIdentity(asUser).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: validUntil - 2 * 3_600_000 });
    expect(lastDay.find((r) => r.quoteId === "Q_sent")).toEqual(expect.objectContaining({ daysLeft: 0, expired: false }));
    const after = await t.withIdentity(asUser).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: validUntil + 3_600_000 });
    expect(after.find((r) => r.quoteId === "Q_sent")).toEqual(expect.objectContaining({ expired: true }));
  });

  test("cross-org: never returns OTHER_ORG's expiring quote", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    const notif = await t.withIdentity(asUser).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: NOW });
    expect(notif.map((r) => r.quoteId)).not.toContain("Q_other");
  });

  test("rejects a caller whose token org doesn't match the requested orgId (IDOR)", async () => {
    const t = makeT();
    await seedCoreFixture(t);
    await expect(
      t.withIdentity({ subject: "user_2", orgId: OTHER_ORG }).query(api.financeOrg.expiringForNotifications, { orgId: ORG, now: NOW }),
    ).rejects.toThrow();
  });
});

describe("financeOrg.bundle — bounded read, not an org-wide/per-project scan", () => {
  test("a fixture with more SENT quotes than SECTION_CAP is truncated, not fully collected", async () => {
    const t = makeT();
    await t.run(async (ctx) => {
      await ctx.db.insert("members", { id: "m1", organizationId: ORG, userId: USER, role: "owner" });
      await ctx.db.insert("clients", { id: "cli_bulk", organizationId: ORG, name: "Bulk Client", isActive: true });
      const overflow = SECTION_CAP + 25;
      for (let i = 0; i < overflow; i++) {
        const pid = `P_bulk_${i}`;
        await ctx.db.insert("projects", {
          id: pid, organizationId: ORG, projectNumber: `P-BULK-${i}`, name: `Bulk job ${i}`, status: "QUOTED",
          clientId: "cli_bulk", isTemplate: false, total: 100, createdAt: NOW, updatedAt: NOW, revision: 1,
        });
        await ctx.db.insert("quotes", {
          id: `Q_bulk_${i}`, organizationId: ORG, projectId: pid, version: 1, status: "SENT",
          sentAt: NOW - i * 1000, validUntil: NOW + 60 * DAY, snapshot: { total: 100 }, createdAt: NOW,
        });
      }
    });

    const result = await t.withIdentity(asUser).query(api.financeOrg.bundle, { orgId: ORG, now: NOW });
    expect(result.quotesOut.length).toBeLessThanOrEqual(SECTION_CAP);
    expect(result.capped).toBe(true);
  });
});
