import { INVOICE_PILL_LABEL, invoicePillState, type InvoicePillState } from "../../convex/lib/invoiceOverdue";
import type { ColorIntent } from "@/lib/status-colors";
import type { StatusValue } from "@/lib/primitives/types";

/**
 * An invoice's ONE status word as a `StatusValue` (dot + word, D91). The state
 * and its precedence (D56: Overdue outranks Part paid) come from
 * `invoicePillState`; this only attaches the intent. Problems are `error`, "needs
 * you" is `warning`, done is `success`, in flight is `info`.
 */
const PILL_INTENT: Record<InvoicePillState, ColorIntent> = {
  VOID: "neutral",
  CREDIT: "neutral",
  DRAFT: "neutral",
  PAID: "success",
  OVERDUE: "error",
  PART_PAID: "warning",
  ISSUED: "info",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The invoice's kind as a short tag: `Deposit 25%` (or `Deposit $500` when the
 * slice was entered in dollars), `Balance`, `Full`, `Credit note`. Words only:
 * never the raw enum (`DEPOSIT`), which is what a draft row used to print.
 */
export function invoiceKindTag(
  inv: { kind: string; depositPercent?: number | null; depositMode?: string | null; depositAmount?: number | null },
  money: (n: number) => string = (n) => `$${n}`,
): string {
  switch (inv.kind) {
    case "DEPOSIT":
      if (inv.depositMode === "$" && inv.depositAmount != null) return `Deposit ${money(inv.depositAmount)}`;
      return inv.depositPercent != null ? `Deposit ${Math.round(inv.depositPercent * 100) / 100}%` : "Deposit";
    case "BALANCE":
      return "Balance";
    case "CREDIT":
      return "Credit note";
    case "FULL":
      return "Full";
    default:
      return inv.kind.charAt(0) + inv.kind.slice(1).toLowerCase();
  }
}

/**
 * The row's date line, in the mockup's words: a draft reads
 * `from quote v3 · not numbered until issued`; an issued invoice
 * `issued 6 Nov · due 20 Nov`, plus `3 days overdue` once past due and
 * unsettled (D56) or `$x to go` once part paid; `paid 8 Nov` once settled.
 * Dates and money are formatted by the caller so this stays pure and locale-free.
 */
export function invoiceDatesLine(
  inv: Parameters<typeof invoicePillState>[0] & {
    issuedAt?: number | null;
    sourceRevision?: number | null;
    total?: number;
    amountPaid?: number | null;
  },
  now: number,
  lastPaidAt: number | null,
  fmt: (ms: number) => string,
  money: (n: number) => string = (n) => `$${n}`,
): string {
  const state = invoicePillState(inv, now);
  if (state === "DRAFT") {
    return [inv.sourceRevision != null ? `from quote v${inv.sourceRevision}` : null, "not numbered until issued"].filter(Boolean).join(" · ");
  }
  if (state === "PAID" && lastPaidAt != null) return `paid ${fmt(lastPaidAt)}`;
  const parts: (string | null)[] = [inv.issuedAt != null ? `issued ${fmt(inv.issuedAt)}` : null, inv.dueDate != null ? `due ${fmt(inv.dueDate)}` : null, balanceNote(state, inv, now, money)];
  return parts.filter(Boolean).join(" · ");
}

/** The tail of an issued row's dates: `3 days overdue`, or `$x to go` once part paid. */
function balanceNote(
  state: InvoicePillState,
  inv: { dueDate?: number | null; total?: number; amountPaid?: number | null },
  now: number,
  money: (n: number) => string,
): string | null {
  if (state === "OVERDUE" && inv.dueDate != null) {
    const days = Math.max(1, Math.floor((now - (inv.dueDate + DAY_MS)) / DAY_MS) + 1);
    return `${days} day${days === 1 ? "" : "s"} overdue`;
  }
  const left = state === "PART_PAID" && inv.total != null ? inv.total - (inv.amountPaid ?? 0) : 0;
  return left > 0.005 ? `${money(left)} to go` : null;
}

/** The status word for an already-derived pill state (the Finance hub gets the state from the server). */
export function invoicePillValue(state: InvoicePillState): StatusValue {
  return { label: INVOICE_PILL_LABEL[state], intent: PILL_INTENT[state], outline: state === "VOID" };
}

export function invoiceStatusWord(
  inv: Parameters<typeof invoicePillState>[0],
  now: number,
): StatusValue {
  return invoicePillValue(invoicePillState(inv, now));
}
