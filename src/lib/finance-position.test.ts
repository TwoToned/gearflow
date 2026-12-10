// @vitest-environment node
import { describe, expect, test } from "vitest";
import { financePositionTiles, marginIntent } from "@/lib/finance-position";
import { deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 24);
const money = (n: number) => `$${n}`;
const date = (ms: number) => new Date(ms).toISOString().slice(5, 10);
const inv = (over: Partial<InvoiceLike>): InvoiceLike => ({ id: "i", kind: "FULL", status: "ISSUED", total: 1000, amountPaid: 0, ...over });
const tiles = (invoices: InvoiceLike[], over: Partial<Parameters<typeof financePositionTiles>[0]> = {}) =>
  financePositionTiles({
    liveQuote: { version: 3, status: "SENT", validUntil: NOW + 5 * DAY, frozenTotal: 4000 },
    invoicing: deriveInvoicingState(invoices, 25, 4000, NOW),
    total: 4000,
    margin: 1200,
    revenueExGst: 3600,
    now: NOW,
    money,
    date,
    ...over,
  });
const by = (t: ReturnType<typeof tiles>, key: string) => t.find((x) => x.key === key)!;

describe("financePositionTiles", () => {
  test("quote tile: frozen total, status pill, validity and the next action", () => {
    expect(by(tiles([]), "quote")).toMatchObject({
      label: "Quote · v3",
      headline: "$4000",
      pill: { label: "Sent" },
      detail: "valid until 11-29 · 5 days",
      action: { key: "accept-quote", label: "Mark accepted" },
    });
    expect(by(tiles([], { liveQuote: null }), "quote")).toMatchObject({ action: { key: "send-quote" } });
    // The last day says so, never `0 days`.
    const today = tiles([], { liveQuote: { version: 3, status: "SENT", validUntil: NOW, frozenTotal: 4000 } });
    expect(by(today, "quote").detail).toBe("valid until 11-24 · expires today");
  });

  test("an accepted quote shows the accepted date and reference, and offers the next version", () => {
    const t = tiles([], { liveQuote: { version: 3, status: "ACCEPTED", validUntil: null, frozenTotal: 4000, acceptedAt: NOW - 2 * DAY, acceptanceRef: "PO 77812" } });
    expect(by(t, "quote")).toMatchObject({ detail: "11-22 · PO 77812", action: { key: "new-quote", label: "Create quote v4" } });
  });

  test("a draft quote shows live pricing, not a frozen figure", () => {
    const t = tiles([], { liveQuote: { version: 4, status: "DRAFT", validUntil: null } });
    expect(by(t, "quote")).toMatchObject({ headline: "$4000", detail: "not sent · live pricing", action: { key: "send-quote", label: "Send quote v4" } });
  });

  test("invoiced and paid tiles read the one derivation, incl. Deposit paid and the draft count", () => {
    const t = tiles([inv({ kind: "DEPOSIT", total: 1000, amountPaid: 1000, paymentStatus: "PAID" })], { draftInvoiceCount: 1 });
    expect(by(t, "invoiced")).toMatchObject({
      headline: "$1000 of $4000",
      pill: { label: "Deposit paid" },
      detail: "$3000 not yet raised · 1 draft",
      action: { key: "invoice" },
    });
    expect(by(t, "paid")).toMatchObject({ headline: "$1000 of $1000 issued", pill: { label: "Paid" }, detail: "nothing owing", action: null });
  });

  test("an outstanding invoice names its number and due date and offers Record payment", () => {
    const t = tiles([inv({ invoiceNumber: "INV-0041", dueDate: NOW + 3 * DAY, issuedAt: NOW - DAY })]);
    expect(by(t, "paid")).toMatchObject({
      pill: { label: "Outstanding" },
      detail: "INV-0041 due 11-27 · $1000 outstanding",
      action: { key: "record-payment" },
    });
  });

  test("an overdue invoice reads in error tone and outranks part paid (D56)", () => {
    const t = tiles([inv({ invoiceNumber: "INV-0041", amountPaid: 100, paymentStatus: "PARTIALLY_PAID", dueDate: NOW - 3 * DAY })]);
    expect(by(t, "invoiced").pill?.label).toBe("Overdue");
    expect(by(t, "paid")).toMatchObject({ tone: "error", pill: { label: "Overdue", intent: "error" } });
    expect(by(t, "paid").detail).toContain("INV-0041 · 3 days overdue");
  });

  test("the margin tile is ABSENT, not $0, when the server sent no margin", () => {
    expect(tiles([]).map((x) => x.key)).toContain("margin");
    expect(tiles([], { margin: null }).map((x) => x.key)).not.toContain("margin");
    expect(tiles([], { margin: undefined }).map((x) => x.key)).not.toContain("margin");
  });

  test("the margin tile is a percentage with a threshold-coloured bar and revenue/costs", () => {
    expect(by(tiles([]), "margin")).toMatchObject({ headline: "33%", detail: "$3600 revenue · $2400 costs", bar: { pct: 33, intent: "warning" } });
    expect(marginIntent(19)).toBe("error");
    expect(marginIntent(20)).toBe("warning");
    expect(marginIntent(40)).toBe("success");
  });

  test("a $0 job with no invoice is not fully invoiced: its Invoiced tile says nothing to raise", () => {
    const t = tiles([], { total: 0, invoicing: deriveInvoicingState([], 25, 0, NOW) });
    expect(by(t, "invoiced").detail).toBe("nothing to raise");
    const paid = tiles([inv({ total: 4000, amountPaid: 4000, paymentStatus: "PAID" })]);
    expect(by(paid, "invoiced").detail).toBe("fully invoiced");
  });
});
