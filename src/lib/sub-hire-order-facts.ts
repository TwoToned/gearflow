/**
 * What a sub-hire ORDER row and its sheet say about the order (spec §7.5, prototype `orderRow` /
 * `orderSheet`). Pure and derived from the order's own stored header: nothing here is stored.
 */
import { formatDateDayMonth } from "@/lib/formatters";
import { SUB_HIRE_TRANSITIONS, type SubHireOrderStatus } from "@/lib/sub-hire-transitions";

/** Margin percent on a charge, whole numbers; `null` unless both figures exist and the charge is positive. */
export function orderMargin(charge: number | null | undefined, cost: number | null | undefined): number | null {
  if (charge == null || cost == null || !(charge > 0)) return null;
  return Math.round(((charge - cost) / charge) * 100);
}

/** `part paid` / `paid`; nothing for unpaid (the prototype prints no tag then). */
export function paymentTag(paymentStatus: string | null | undefined): string | null {
  if (paymentStatus === "PAID") return "paid";
  if (paymentStatus === "PARTIALLY_PAID") return "part paid";
  return null;
}

const dayText = (d: string | Date | null | undefined): string | null => {
  if (!d || Number.isNaN(new Date(d).getTime())) return null;
  // `12 Jun`: the order row's hire window is a compact range, never a full date.
  return formatDateDayMonth(d);
};

/** `start → end`, or whichever end exists. */
function rangeText(a: string | Date | null | undefined, b: string | Date | null | undefined): string | null {
  const start = dayText(a);
  const end = dayText(b);
  return start && end ? `${start} → ${end}` : (start ?? end);
}

export interface OrderSubLineInput {
  hireStart?: string | Date | null;
  hireEnd?: string | Date | null;
  itemCount: number;
  supplierReference?: string | null;
  fileCount?: number | null;
}

/** `start → end · n items · ref X · n files` (each part only when it exists). */
export function orderSubLine(o: OrderSubLineInput): string {
  const range = rangeText(o.hireStart, o.hireEnd);
  const parts: string[] = range ? [range] : [];
  parts.push(`${o.itemCount} item${o.itemCount === 1 ? "" : "s"}`);
  if (o.supplierReference) parts.push(`ref ${o.supplierReference}`);
  if (o.fileCount && o.fileCount > 0) parts.push(`${o.fileCount} file${o.fileCount === 1 ? "" : "s"}`);
  return parts.join(" · ");
}

/** The Availability cell: `n lines on the quote`. */
export function onQuoteWords(lines: number): string {
  return `${lines} line${lines === 1 ? "" : "s"} on the quote`;
}

/** The status trail (`Draft › Confirmed › On hire › Returned`). */
const ORDER_TRAIL: ReadonlyArray<{ status: SubHireOrderStatus; label: string }> = [
  { status: "DRAFT", label: "Draft" },
  { status: "CONFIRMED", label: "Confirmed" },
  { status: "ON_HIRE", label: "On hire" },
  { status: "RETURNED", label: "Returned" },
];

interface TrailStep {
  status: SubHireOrderStatus;
  label: string;
  state: "done" | "current" | "todo";
}

/** A cancelled order has no trail. */
export function orderTrail(status: string): TrailStep[] | null {
  if (status === "CANCELLED") return null;
  const at = ORDER_TRAIL.findIndex((s) => s.status === status);
  return ORDER_TRAIL.map((s, i) => ({ ...s, state: i < at ? "done" : i === at ? "current" : "todo" }));
}

/** The one forward step for the sheet primary, from the shared transition table (never a second one). */
export function nextOrderStep(status: string): { label: string; status: SubHireOrderStatus } | null {
  return SUB_HIRE_TRANSITIONS[status]?.forward ?? null;
}
