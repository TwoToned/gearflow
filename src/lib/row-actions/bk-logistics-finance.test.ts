import { describe, expect, test } from "vitest";

import { crewActions } from "./crew";
import { invoiceRowMenuActions } from "./invoice-row";
import { quoteRowFlags, standardQuoteRowActions } from "./quote-row";
import { serviceActions } from "./service";
import { invoicePaymentText } from "@/lib/finance-chase";
import type { LogisticsService } from "@/lib/logistics-model";

const noop = () => {};
const svc = (crew: number) =>
  ({ id: "s1", title: "Load in", status: "PLANNED", date: null, crewCountRequired: 2, crewAssignments: Array.from({ length: crew }, (_, i) => ({ id: `a${i}`, status: "PENDING" })) }) as unknown as LogisticsService;
const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);

describe("service row: Message these crew + Duplicate", () => {
  test("Message these crew needs crew on the service; both are absent without a handler", () => {
    expect(keys(serviceActions(svc(1), { onMessageCrew: noop, onDuplicate: noop }))).toEqual(expect.arrayContaining(["message-crew", "duplicate"]));
    expect(keys(serviceActions(svc(0), { onMessageCrew: noop }))).not.toContain("message-crew");
    expect(keys(serviceActions(svc(1), {}))).not.toContain("duplicate");
  });
  test("Duplicate sits before the red Delete, which stays last", () => {
    const k = keys(serviceActions(svc(1), { onDuplicate: noop, onDelete: noop }));
    expect(k.indexOf("duplicate")).toBeLessThan(k.indexOf("delete"));
    expect(k[k.length - 1]).toBe("delete");
  });
});

describe("crew row: preferred", () => {
  test("the label follows the current state and the verb is absent without a handler", () => {
    const on = crewActions({ id: "a", name: "Bob", status: "PENDING", preferred: true }, { onTogglePreferred: noop });
    const off = crewActions({ id: "a", name: "Bob", status: "PENDING" }, { onTogglePreferred: noop });
    expect(on.items.find((i) => i.key === "preferred")?.label).toBe("Remove preferred");
    expect(off.items.find((i) => i.key === "preferred")?.label).toBe("Mark as preferred");
    expect(keys(crewActions({ id: "a", name: "Bob", status: "PENDING" }, {}))).not.toContain("preferred");
  });
});

describe("quote row: Raise an invoice from vN", () => {
  const handlers = { onView: noop, onCompare: noop, onAccept: noop, onDecline: noop, onRecall: noop, onEditLabel: noop, onChase: noop, onRaiseInvoice: noop };
  test("only an ACCEPTED revision offers it, named for its version", () => {
    const accepted = standardQuoteRowActions(quoteRowFlags({ version: 2, effectiveStatus: "ACCEPTED" }), handlers);
    expect(accepted.find((i) => i.key === "raise-invoice")?.label).toBe("Raise an invoice from v2");
    for (const s of ["SENT", "DRAFT", "DECLINED", "EXPIRED", "SUPERSEDED"]) {
      expect(standardQuoteRowActions(quoteRowFlags({ version: 2, effectiveStatus: s }), handlers).map((i) => i.key)).not.toContain("raise-invoice");
    }
  });
  test("absent when the job has no client to invoice (no handler)", () => {
    const { onRaiseInvoice: _omit, ...rest } = handlers;
    void _omit;
    expect(standardQuoteRowActions(quoteRowFlags({ version: 2, effectiveStatus: "ACCEPTED" }), rest).map((i) => i.key)).not.toContain("raise-invoice");
  });
});

describe("invoice row: Copy payment details", () => {
  const perms = { canDelete: true, canVoid: true, canIssue: true, canCreate: true };
  const h = { onIssue: noop, onCreditRequest: noop, onDeleteDraft: noop, onVoidRequest: noop, onDeleteVoidRequest: noop, onCopyPayment: noop };
  test("issued invoices only; a draft and a void have none", () => {
    expect(invoiceRowMenuActions({ status: "ISSUED", kind: "FULL" }, perms, h).map((i) => i.key)).toContain("copy-payment");
    expect(invoiceRowMenuActions({ status: "DRAFT", kind: "FULL" }, perms, h).map((i) => i.key)).not.toContain("copy-payment");
    expect(invoiceRowMenuActions({ status: "VOID", kind: "FULL" }, perms, h).map((i) => i.key)).not.toContain("copy-payment");
  });
  test("Delete draft no longer says it cannot be undone", () => {
    const del = invoiceRowMenuActions({ status: "DRAFT", kind: "FULL" }, perms, h).find((i) => i.key === "delete-draft");
    expect(del?.confirm?.body).not.toMatch(/cannot be undone/);
  });
  test("the copied text is the org's own details plus what is owed (copy-only, no email)", () => {
    const t = invoicePaymentText({ invoiceNumber: "INV-0041", total: 1100, amountPaid: 100, dueDate: Date.UTC(2026, 10, 20) }, "BSB 000-000\nAcc 1234");
    expect(t).toContain("INV-0041");
    expect(t).toContain("Amount due: $1,000.00");
    expect(t).toContain("BSB 000-000");
    expect(invoicePaymentText({ invoiceNumber: null, total: 5 }, "")).not.toContain("Pay to");
  });
});
