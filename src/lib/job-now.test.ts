import { describe, expect, it } from "vitest";

import { jobNow, type JobNowInput } from "@/lib/job-now";
import { readinessVerdict } from "@/lib/job-readiness-verdict";
import type { ReadinessCheck } from "@/lib/project-readiness-checks";
import { deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { invoicingMoneyWords } from "@/lib/project-invoicing-words";

const NOW = Date.UTC(2026, 11, 10);
const money = (n: number) => `$${n.toFixed(2)}`;

function moneyOf(invoices: InvoiceLike[], total = 1000) {
  const state = deriveInvoicingState(invoices, 25, total, NOW);
  return { state, words: invoicingMoneyWords({ state, clientName: "Brag", depositPercent: 25, total, money, date: () => "20 Dec" }) };
}

const pass = (id: ReadinessCheck["id"], title: string): ReadinessCheck => ({ id, severity: "pass", title });
const packing: ReadinessCheck = { id: "packing", severity: "warning", title: "No line has a case yet", actionLabel: "Open Packing", fix: { kind: "tab", tab: "packing" } };
const discussion: ReadinessCheck = { id: "discussions", severity: "blocking", title: "1 blocking discussion holds prep", actionLabel: "Open the discussion", fix: { kind: "discussion" } };

function input(over: Partial<JobNowInput> = {}): JobNowInput {
  return {
    status: "QUOTED",
    clientName: "Brag",
    quote: { liveStatus: "SENT", hasOpenDraft: false, detail: "v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan" },
    money: moneyOf([]),
    verdict: readinessVerdict([pass("gear", "Enough gear for this window"), packing], "QUOTED"),
    startLabel: "Thu 31 Dec",
    endLabel: "Fri 1 Jan",
    ...over,
  };
}

describe("jobNow › the quote phase", () => {
  it("a sent quote: waiting on the client, Mark accepted first and Copy a chase second (the approved mockup)", () => {
    const now = jobNow(input());
    expect(now).toMatchObject({
      headline: "Waiting on Brag to accept the quote",
      detail: "v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan",
      aboutQuote: true,
      primary: { key: "accept-quote", label: "Mark accepted" },
      secondary: { key: "copy-chase", label: "Copy a chase" },
    });
  });

  it("nothing sent: Send quote; no client: add one (never a quote addressed to nobody)", () => {
    expect(jobNow(input({ quote: { liveStatus: null, hasOpenDraft: true, detail: "v1 · $10.00 incl. GST · not sent yet" } }))).toMatchObject({
      headline: "Send Brag the quote",
      primary: { key: "send-quote" },
      secondary: null,
    });
    expect(jobNow(input({ clientName: null }))).toMatchObject({ headline: "Add a client to quote this job", primary: { key: "edit" } });
  });

  it("an expired or declined quote moves on with a new version, or by sending the draft already open", () => {
    expect(jobNow(input({ quote: { liveStatus: "EXPIRED", hasOpenDraft: false, detail: "v2" } }))?.primary).toMatchObject({ key: "new-version" });
    expect(jobNow(input({ quote: { liveStatus: "DECLINED", hasOpenDraft: true, detail: "v2" } }))).toMatchObject({
      headline: "Brag declined the quote",
      primary: { key: "send-quote", label: "Send the new version" },
    });
  });

  it("an accepted quote hands over to the money; still loading is null, never a guess", () => {
    expect(jobNow(input({ quote: { liveStatus: "ACCEPTED", hasOpenDraft: false, detail: "v2" } }))).toMatchObject({
      headline: "Invoice Brag the deposit",
      primary: { key: "raise-deposit" },
      secondary: { key: "raise-invoice", label: "Invoice in full" },
    });
    expect(jobNow(input({ quote: null }))).toBeNull();
  });
});

describe("jobNow › the money phase", () => {
  const issued: InvoiceLike = { id: "i1", kind: "DEPOSIT", status: "ISSUED", invoiceNumber: "INV-0041", total: 250, amountPaid: 0, issuedAt: NOW, dueDate: NOW + 864e5 };

  it("an unpaid invoice: waiting on the client to pay, in the derivation's own words", () => {
    expect(jobNow(input({ status: "AWAITING_PAYMENT", money: moneyOf([issued]) }))).toMatchObject({
      headline: "Waiting on Brag to pay",
      detail: "$250.00 outstanding · INV-0041 due 20 Dec",
      primary: { key: "record-payment" },
    });
  });

  it("a draft waiting is issued on Finance; a paid deposit leaves the balance to raise", () => {
    const draft = { ...issued, status: "DRAFT", invoiceNumber: null };
    expect(jobNow(input({ status: "AWAITING_PAYMENT", money: moneyOf([draft]) }))).toMatchObject({ headline: "Issue the draft invoice", primary: { key: "open-finance" } });
    expect(jobNow(input({ status: "AWAITING_PAYMENT", money: moneyOf([{ ...issued, amountPaid: 250 }]) }))).toMatchObject({
      headline: "Invoice Brag the balance",
      detail: "Balance $750.00 to raise",
      primary: { key: "raise-invoice", label: "Raise the balance" },
    });
  });

  it("no client: says what to fix", () => {
    expect(jobNow(input({ status: "AWAITING_PAYMENT", money: "no-client" }))).toMatchObject({ headline: "Add a client to invoice this job", primary: { key: "edit" } });
  });
});

describe("jobNow › prep and after", () => {
  it("a blocker holds prep: the verdict's own words in red, the blocker's own fix", () => {
    const verdict = readinessVerdict([discussion, packing], "CONFIRMED");
    expect(jobNow(input({ status: "CONFIRMED", verdict }))).toMatchObject({
      headline: "Prep is held",
      held: true,
      primary: { key: "fix", label: "Open the discussion", fix: { kind: "discussion" } },
    });
  });

  it("an unknown check is never Ready: the verdict says not ready and its fix is the step", () => {
    const unknown: ReadinessCheck = { id: "conflicts", severity: "unknown", title: "Double-booked assets not checked yet", actionLabel: "Equipment", fix: { kind: "tab", tab: "equipment" } };
    const now = jobNow(input({ status: "CONFIRMED", verdict: readinessVerdict([pass("gear", "Enough gear"), unknown], "CONFIRMED") }));
    expect(now?.headline).toBe("Not ready for prep yet");
    expect(now?.detail).toBe("Gear goes out Thu 31 Dec");
    expect(now?.primary).toMatchObject({ key: "fix", label: "Equipment" });
  });

  it("everything clear: ready for prep, and the warehouse is the next step", () => {
    const now = jobNow(input({ status: "CONFIRMED", verdict: readinessVerdict([pass("gear", "Enough gear")], "CONFIRMED") }));
    expect(now).toMatchObject({ headline: "Ready for prep", primary: { key: "fix", label: "Open in warehouse", fix: { kind: "warehouse" } } });
  });

  it("out: the state sentence and the return date", () => {
    const now = jobNow(input({ status: "CHECKED_OUT", verdict: readinessVerdict([], "CHECKED_OUT") }));
    expect(now).toMatchObject({ headline: "Out — the gear has left the warehouse.", detail: "Due back Fri 1 Jan" });
  });

  it("back with gear still out says so first; otherwise the money left, or a settled sentence with no verb", () => {
    const gearOut: ReadinessCheck = { id: "gearOut", severity: "warning", title: "2 lines still out", actionLabel: "Warehouse", fix: { kind: "warehouse" } };
    expect(jobNow(input({ status: "COMPLETED", verdict: readinessVerdict([gearOut], "COMPLETED") }))).toMatchObject({
      headline: "Completed — but some gear is still out.",
      detail: "2 lines still out",
      primary: { key: "fix", fix: { kind: "warehouse" } },
    });
    const paid: InvoiceLike = { id: "i1", kind: "FULL", status: "ISSUED", invoiceNumber: "INV-1", total: 1000, amountPaid: 1000, issuedAt: NOW };
    const settled = jobNow(input({ status: "INVOICED", verdict: readinessVerdict([], "INVOICED"), money: moneyOf([paid]) }));
    expect(settled).toMatchObject({ headline: "Invoiced — this job is closed out.", primary: null, secondary: null });
    expect(settled?.detail).toContain("$1000.00 of $1000.00");
  });
});
