import type { ReactNode } from "react";
import { Plus } from "lucide-react";

import type { LineRowListSection } from "@/components/ui/line-row";
import { formatCurrency } from "@/lib/formatters";
import type { Fact, LineRowData, StatusValue } from "@/lib/primitives/types";
import { buildSubHireOrderActions } from "@/lib/row-actions/sub-hire-order";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel, subHireStatusLabels } from "@/lib/status-labels";
import { onQuoteWords, orderMargin, orderSubLine, paymentTag } from "@/lib/sub-hire-order-facts";
import type { SubHireOrderStatus } from "@/lib/sub-hire-transitions";
import { CellFigure } from "./equipment-row-extras";

/**
 * The Orders section (spec §7.5): the job's sub-hire orders pinned at the END
 * of the Equipment table, one row each: `SH-no · supplier · status · PO · paid`,
 * a `start → end · n items · ref · n files` sub-line, `n lines on the quote` under
 * Availability, the charge under Total and (only when cost is visible) cost and
 * margin. Pure: the rows carry the tab's own handlers and never write anything.
 * Rows are selectable so the bulk bar can `Confirm n orders` over the existing
 * status write. Totals are the order's stored `totalCharge`/`totalCost`; nothing
 * is summed here.
 */

const ORDERS_SECTION_ID = "orders";

/** The row id of an order (what a selection holds). */
export const orderRowId = (subHireId: string) => `order-${subHireId}`;

/** The slice of a project sub-hire order the row reads (the bundle's shape is looser). */
export interface OrderSource {
  id: string;
  orderNumber: string;
  status: string;
  supplierId?: string | null;
  supplier?: { name?: string | null } | null;
  hireStart?: string | Date | null;
  hireEnd?: string | Date | null;
  supplierReference?: string | null;
  paymentStatus?: string | null;
  /** A purchase order is linked. */
  hasPurchaseOrder?: boolean;
  /** The linked PO's number (`PO PO-0012`), when the read carried it. */
  poNumber?: string | null;
  /** Items that print on the quote. */
  onQuoteItems?: number;
  /** Stored attachments (absent until the read carries them; the sub-line then omits files). */
  fileCount?: number | null;
  totalCharge?: number | null;
  totalCost?: number | null;
  _count?: { items?: number } | null;
}

export interface OrdersCtx {
  now: Date;
  showCost: boolean;
  onOpen: (subHireId: string) => void;
  onSetStatus: (subHireId: string, next: SubHireOrderStatus) => void;
  /** Absent when the member cannot create sub-hire orders. */
  onNew?: () => void;
  onDuplicate?: (subHireId: string) => void;
  /** Absent when the member cannot create purchase orders; the row then has no `Create PO`. */
  onCreatePo?: (subHireId: string) => void;
  /** Absent when the member cannot change orders; opens the order sheet at its Files. */
  onAttachFile?: (subHireId: string) => void;
}

const money = (n: number | null | undefined): Fact => ({ kind: "money", amount: n == null ? null : Number(n) });
const fmt = (n: number) => formatCurrency(n, undefined, { cents: "whenNeeded" });

function orderStatus(o: OrderSource, now: Date): StatusValue {
  const overdue = o.status === "ON_HIRE" && !!o.hireEnd && new Date(o.hireEnd) < now;
  if (overdue) return { label: "Overdue", intent: "error" };
  return {
    label: subHireStatusLabels[o.status] ?? formatLabel(o.status),
    intent: getStatusIntent("subHire", o.status),
    ...(o.status === "RETURNED" || o.status === "CANCELLED" ? { outline: true } : {}),
  };
}

function orderTags(o: OrderSource): string[] {
  const tags: string[] = [];
  if (o.supplier?.name) tags.push(o.supplier.name);
  if (o.hasPurchaseOrder) tags.push(o.poNumber ? `PO ${o.poNumber}` : "PO");
  const paid = paymentTag(o.paymentStatus);
  if (paid) tags.push(paid);
  return tags;
}

/** Cost and margin cells, built only when the caller may see cost; a margin under 15% reads as a warning. */
function costCells(o: OrderSource): Record<string, ReactNode> {
  const margin = orderMargin(o.totalCharge, o.totalCost);
  return {
    cost: o.totalCost != null ? <CellFigure>{fmt(Number(o.totalCost))}</CellFigure> : undefined,
    margin: margin != null ? <CellFigure tone={margin < 15 ? "warn" : undefined}>{margin}%</CellFigure> : undefined,
  };
}

function orderRow(o: OrderSource, c: OrdersCtx): LineRowData {
  const items = o._count?.items ?? 0;
  const open = () => c.onOpen(o.id);
  return {
    id: orderRowId(o.id),
    kind: "subhire",
    title: o.orderNumber,
    subtitle: orderSubLine({
      hireStart: o.hireStart,
      hireEnd: o.hireEnd,
      itemCount: items,
      supplierReference: o.supplierReference,
      fileCount: o.fileCount,
    }),
    tags: orderTags(o),
    facts: {
      availability: { kind: "text", label: onQuoteWords(o.onQuoteItems ?? 0) },
      total: money(o.totalCharge),
    },
    ...(c.showCost ? { cells: costCells(o) } : {}),
    status: orderStatus(o, c.now),
    onOpen: open,
    menu: buildSubHireOrderActions(
      { orderNumber: o.orderNumber, status: o.status },
      {
        onOpen: open,
        onSetStatus: (next) => c.onSetStatus(o.id, next),
        onDuplicate: c.onDuplicate ? () => c.onDuplicate?.(o.id) : undefined,
        // A PO is made once; its files then live on it, so Attach appears only after.
        onCreatePo: c.onCreatePo && !o.hasPurchaseOrder ? () => c.onCreatePo?.(o.id) : undefined,
        onAttachFile: c.onAttachFile && o.hasPurchaseOrder ? () => c.onAttachFile?.(o.id) : undefined,
      },
    ),
  };
}

/** `null` when the job has no orders (no empty section). */
export function buildOrdersSection(orders: OrderSource[], c: OrdersCtx): LineRowListSection | null {
  if (orders.length === 0) return null;
  return {
    section: {
      id: ORDERS_SECTION_ID,
      title: "Sub-hire orders",
      count: orders.length,
      subtitle: "what we owe suppliers",
      menu: c.onNew ? { items: [{ key: "new-order", label: "New sub-hire order", group: "edit", icon: Plus, onSelect: c.onNew }] } : undefined,
    },
    rows: orders.map((o) => orderRow(o, c)),
  };
}
