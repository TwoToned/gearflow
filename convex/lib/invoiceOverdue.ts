import type { Doc } from "../_generated/dataModel";

/**
 * When an invoice is overdue, and what is still owed on it (UX Phase 11, D88).
 * Pure: ONE predicate for every surface that says "overdue" about an invoice.
 * Home's Needs attention line and the More sheet's Finance count read it today;
 * the job Finance tab and the Finance hub are meant to (D56).
 *
 * Overdue = ISSUED, not settled (`paymentStatus !== "PAID"`, itself derived from
 * `payments` + the Xero read-back in `paymentsWrites.recomputeInvoicePaymentState`),
 * not a credit note, and its due DAY is over, so the invoice is on time for the whole
 * of that day. `dueDate` carries one of two stamps for the same day: its START in the
 * org's timezone (a due date picked on issue, `startOfDayInTimezone`) or its LAST
 * millisecond (the payment-terms default, `computeDueDate`). `dueDayStart` reads both,
 * and every "n days overdue" is `invoiceOverdueDays`: never copy the day math.
 *
 * The outstanding amount is DERIVED, never stored: `total` less what has been paid
 * (`amountPaid`, the derived sum of the invoice's non-voided payments, or Xero's
 * paid figure when larger) less any Xero credit allocated against it. It is never
 * negative.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const QUARTER_HOUR_MS = 15 * 60 * 1000;

/**
 * The start of the invoice's due day. Every timezone offset is a whole number of quarter
 * hours, so a local midnight is a multiple of 15 minutes in UTC: a stamp one millisecond
 * short of one is the end-of-day stamp, and its day began a day earlier. Treating it as a
 * start-of-day stamp made an invoice on default terms overdue a day late and every count
 * a day short.
 */
export function dueDayStart(dueDate: number): number {
  return (dueDate + 1) % QUARTER_HOUR_MS === 0 ? dueDate + 1 - DAY_MS : dueDate;
}

/** Whole days the due day is past: 1 on the first day after it, 0 while it is not over. */
export function invoiceOverdueDays(dueDate: number, now: number): number {
  return Math.max(0, Math.floor((now - dueDayStart(dueDate)) / DAY_MS));
}

type InvoiceMoney = Pick<Doc<"invoices">, "total" | "amountPaid" | "xeroAmountCredited">;
/** Structural (plain strings), so a client-side row shape reads it too. */
type InvoiceDue = { status: string; kind: string; paymentStatus?: string | null; dueDate?: number | null };

function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/** What is still owed on the invoice, in dollars (≥ 0). */
export function invoiceOutstanding(inv: InvoiceMoney): number {
  const owed = (Number(inv.total) || 0) - (inv.amountPaid ?? 0) - (inv.xeroAmountCredited ?? 0);
  return Math.max(0, cents(owed));
}

/** Is the invoice overdue at `now`? */
export function isInvoiceOverdue(inv: InvoiceDue, now: number): boolean {
  if (inv.status !== "ISSUED" || inv.kind === "CREDIT") return false;
  if ((inv.paymentStatus ?? "UNPAID") === "PAID") return false;
  return inv.dueDate != null && invoiceOverdueDays(inv.dueDate, now) > 0;
}

/**
 * The ONE status word an invoice row shows (UX Phase 10, D56): payment folded
 * into the document state, in this precedence — Void, Credit, Draft, Paid,
 * **Overdue**, Part paid, Issued. Overdue outranks Part paid: a part-paid
 * invoice past its due day reads as overdue, because that is what the operator
 * has to act on. Paid outranks Overdue (a settled invoice is never late).
 * Phase 17's hub imports this same function.
 */
export type InvoicePillState = "VOID" | "CREDIT" | "DRAFT" | "PAID" | "OVERDUE" | "PART_PAID" | "ISSUED";

type InvoicePill = InvoiceDue & { amountPaid?: number | null };

export function invoicePillState(inv: InvoicePill, now: number): InvoicePillState {
  if (inv.status === "VOID") return "VOID";
  if (inv.kind === "CREDIT") return "CREDIT";
  if (inv.status === "DRAFT") return "DRAFT";
  if ((inv.paymentStatus ?? "UNPAID") === "PAID") return "PAID";
  if (isInvoiceOverdue(inv, now)) return "OVERDUE";
  if (inv.paymentStatus === "PARTIALLY_PAID" || (inv.amountPaid ?? 0) > 0) return "PART_PAID";
  return "ISSUED";
}

export const INVOICE_PILL_LABEL: Record<InvoicePillState, string> = {
  VOID: "Void",
  CREDIT: "Credit",
  DRAFT: "Draft",
  PAID: "Paid",
  OVERDUE: "Overdue",
  PART_PAID: "Part paid",
  ISSUED: "Issued",
};
