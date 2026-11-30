"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusWord } from "@/components/ui/status-word";
import { useFormatters } from "@/components/providers/format-provider";
import { useSubHireWrites, type SubHireHeadInput } from "@/hooks/use-sub-hire-writes";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel, subHireStatusLabels } from "@/lib/status-labels";
import { nextOrderStep, orderMargin, orderSubLine, orderTrail, paymentTag } from "@/lib/sub-hire-order-facts";
import { SUB_HIRE_TRANSITIONS, type SubHireOrderStatus } from "@/lib/sub-hire-transitions";
import { cn } from "@/lib/utils";
import { OrderFiles, PurchaseOrderRow } from "./sub-hire-order-paperwork";

/**
 * The order sheet (spec §7.5, prototype `orderSheet`): status trail, Cost / Charge / Margin tiles, the
 * items with `Edit` and `Add an item`, and the paperwork. Every control is an EXISTING write
 * (`setStatus`, `setPaymentStatus`, `update` for the supplier ref); the item editor is the existing
 * `SubHireOrderDialog`, opened through `onEditItems`. Cost, margin and per-item cost words are only
 * built when the caller says cost is visible. `Create PO` is `createPurchaseOrderNative`; the files are
 * the linked purchase order's own (`sub-hire-order-paperwork.tsx`).
 */

interface OrderSheetItem {
  id: string;
  description: string;
  quantity: number;
  unitCost: number;
  unitCharge: number;
  showOnQuote: boolean;
  showOnDocs: boolean;
}

export interface OrderSheetSource {
  id: string;
  orderNumber: string;
  status: string;
  supplierId: string;
  projectId?: string | null;
  supplier?: { name?: string | null } | null;
  hireStart?: string | Date | null;
  hireEnd?: string | Date | null;
  supplierReference?: string | null;
  paymentStatus?: string | null;
  hasPurchaseOrder?: boolean;
  /** The linked PO's number and id (its files attach through it). */
  poNumber?: string | null;
  poOrderId?: string | null;
  showOnDocs?: boolean;
  notes?: string | null;
  defaultTargetCategoryId?: string | null;
  defaultTargetGroupId?: string | null;
  totalCharge?: number | null;
  totalCost?: number | null;
  items?: OrderSheetItem[];
}

export interface SubHireOrderSheetProps {
  order: OrderSheetSource | null;
  showCost: boolean;
  /** Whether the member may change the order (status, payment, reference). */
  canUpdate: boolean;
  onClose: () => void;
  /** Opens the existing order dialog on this order: the item editor (`Edit`, `Add an item`). */
  onEditItems: (subHireId: string) => void;
  /** After any write, so the tab refreshes what it does not subscribe to. */
  onChanged?: () => void;
}

const PAYMENTS: ReadonlyArray<{ value: "UNPAID" | "PARTIALLY_PAID" | "PAID"; label: string }> = [
  { value: "UNPAID", label: "Unpaid" },
  { value: "PARTIALLY_PAID", label: "Part paid" },
  { value: "PAID", label: "Paid" },
];

function headInput(o: OrderSheetSource, supplierReference: string): SubHireHeadInput {
  return {
    supplierId: o.supplierId,
    projectId: o.projectId ?? undefined,
    supplierReference,
    hireStart: o.hireStart ?? undefined,
    hireEnd: o.hireEnd ?? undefined,
    showOnDocs: o.showOnDocs ?? false,
    notes: o.notes ?? undefined,
    defaultTargetCategoryId: o.defaultTargetCategoryId ?? null,
    defaultTargetGroupId: o.defaultTargetGroupId ?? null,
  };
}

function Trail({ status }: { status: string }) {
  const steps = orderTrail(status);
  if (!steps) return null;
  return (
    <ol aria-label="Order status" className="mt-3 flex flex-wrap items-center gap-1 text-caption">
      {steps.map((s, i) => (
        <li key={s.status} aria-current={s.state === "current" ? "step" : undefined} className="flex items-center gap-1">
          {i > 0 && <span className="text-muted" aria-hidden>›</span>}
          <span className={cn(s.state === "current" ? "font-semibold text-ink" : s.state === "done" ? "text-ink-2" : "text-muted")}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: "warn" }) {
  return (
    <div className="rounded-[var(--r)] border border-line p-3">
      <div className="text-overline text-muted">{label}</div>
      <div className={cn("tabular-nums text-card-title font-semibold", tone === "warn" ? "text-warning" : "text-ink")}>{value}</div>
    </div>
  );
}

function Tiles({ order, showCost }: { order: OrderSheetSource; showCost: boolean }) {
  const { formatCurrency } = useFormatters();
  const money = (n: number | null | undefined) => (n == null ? "—" : formatCurrency(Number(n)));
  const margin = orderMargin(order.totalCharge, order.totalCost);
  return (
    <div className={cn("grid gap-3", showCost ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1")}>
      {showCost && <Tile label="Cost" value={money(order.totalCost)} />}
      <Tile label="Charge" value={money(order.totalCharge)} />
      {showCost && <Tile label="Margin" value={margin == null ? "—" : `${margin}%`} tone={margin != null && margin < 15 ? "warn" : undefined} />}
    </div>
  );
}

function ItemLine({ item, showCost, canUpdate, onEdit }: { item: OrderSheetItem; showCost: boolean; canUpdate: boolean; onEdit: () => void }) {
  const { formatCurrency } = useFormatters();
  const money = showCost ? ` · cost ${formatCurrency(item.unitCost)} · charge ${formatCurrency(item.unitCharge)}` : ` · charge ${formatCurrency(item.unitCharge)}`;
  return (
    <li className="flex items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-table-cell font-medium text-ink">
          {item.description} <span className="t-mono text-muted">×{item.quantity}</span>
        </div>
        <div className="truncate text-caption text-muted">
          {item.showOnQuote ? "on quote" : "cost only"}
          {item.showOnDocs ? " · shown as sub-hired" : ""}
          {money}
        </div>
      </div>
      {canUpdate && (
        <Button type="button" variant="line" size="sm" onClick={onEdit} aria-label={`Edit ${item.description}`}>Edit</Button>
      )}
    </li>
  );
}

function ItemsSection({ order, showCost, canUpdate, onEditItems }: Pick<SubHireOrderSheetProps, "showCost" | "canUpdate" | "onEditItems"> & { order: OrderSheetSource }) {
  const items = order.items ?? [];
  return (
    <section aria-label="Items">
      <h3 className="mb-2 text-overline text-muted">Items</h3>
      {items.length === 0 ? (
        <p className="text-caption text-muted">No items yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((it) => (
            <ItemLine key={it.id} item={it} showCost={showCost} canUpdate={canUpdate} onEdit={() => onEditItems(order.id)} />
          ))}
        </ul>
      )}
      {canUpdate && (
        <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => onEditItems(order.id)}>+ Add an item</Button>
      )}
    </section>
  );
}

type Run = (write: () => Promise<unknown>, done: string) => Promise<void>;

function PaymentControl({ order, canUpdate, busy, run }: { order: OrderSheetSource; canUpdate: boolean; busy: boolean; run: Run }) {
  const writes = useSubHireWrites();
  return (
    <div role="radiogroup" aria-label="Payment" className="flex overflow-hidden rounded-[var(--r)] border border-line">
      {PAYMENTS.map((p) => {
        const on = (order.paymentStatus ?? "UNPAID") === p.value;
        return (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={!canUpdate || busy}
            onClick={() => !on && void run(() => writes.setPaymentStatus(order.id, p.value), "Payment updated")}
            className={cn("px-3 py-1.5 text-caption", on ? "bg-elev font-semibold text-ink" : "text-ink-2 hover:bg-elev/50")}
          >
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

function Paperwork({ order, canUpdate, busy, run }: { order: OrderSheetSource; canUpdate: boolean; busy: boolean; run: Run }) {
  const writes = useSubHireWrites();
  const [ref, setRef] = useState(order.supplierReference ?? "");
  useEffect(() => setRef(order.supplierReference ?? ""), [order.supplierReference]);
  const saveRef = () => {
    if (canUpdate && ref !== (order.supplierReference ?? "")) void run(() => writes.update(order.id, headInput(order, ref)), "Supplier reference saved");
  };
  return (
    <section aria-label="Paperwork" className="space-y-3">
      <h3 className="text-overline text-muted">Paperwork</h3>
      <PurchaseOrderRow orderId={order.id} poNumber={order.poNumber} canUpdate={canUpdate} supplierName={order.supplier?.name} />
      <div className="flex items-center gap-3 text-table-cell">
        <span className="w-28 text-muted">Supplier ref</span>
        <Input value={ref} disabled={!canUpdate} placeholder="Their quote or invoice number" onChange={(e) => setRef(e.target.value)} onBlur={saveRef} />
      </div>
      <div className="flex items-center gap-3 text-table-cell">
        <span className="w-28 text-muted">Payment</span>
        <PaymentControl order={order} canUpdate={canUpdate} busy={busy} run={run} />
      </div>
      <OrderFiles poOrderId={order.poOrderId} canUpdate={canUpdate} />
    </section>
  );
}

function OrderFooter({ order, canUpdate, busy, onClose, setStatus }: { order: OrderSheetSource; canUpdate: boolean; busy: boolean; onClose: () => void; setStatus: (s: SubHireOrderStatus) => void }) {
  const cancellable = !!SUB_HIRE_TRANSITIONS[order.status]?.cancel;
  const next = nextOrderStep(order.status);
  return (
    <SheetFooter>
      {canUpdate && cancellable && (
        <Button type="button" variant="ghost" className="mr-auto text-danger" disabled={busy} onClick={() => setStatus("CANCELLED")}>Cancel order</Button>
      )}
      <Button type="button" variant="line" onClick={onClose}>Close</Button>
      {canUpdate && next && <Button type="button" disabled={busy} onClick={() => setStatus(next.status)}>{next.label} order</Button>}
    </SheetFooter>
  );
}

function OrderHeader({ order }: { order: OrderSheetSource }) {
  const tag = paymentTag(order.paymentStatus);
  return (
    <SheetHeader>
      <div className="flex flex-wrap items-center gap-2">
        <span className="t-mono font-semibold">{order.orderNumber}</span>
        <StatusWord status={{ label: subHireStatusLabels[order.status] ?? formatLabel(order.status), intent: getStatusIntent("subHire", order.status) }} />
        {order.hasPurchaseOrder && <span className="text-caption text-muted">{order.poNumber ? `PO ${order.poNumber}` : "PO"}</span>}
        {tag && <span className="text-caption text-muted">{tag}</span>}
      </div>
      <SheetTitle>{order.supplier?.name ?? "Sub-hire order"}</SheetTitle>
      <SheetDescription>
        {orderSubLine({ hireStart: order.hireStart, hireEnd: order.hireEnd, itemCount: order.items?.length ?? 0, supplierReference: order.supplierReference })}
      </SheetDescription>
      <Trail status={order.status} />
    </SheetHeader>
  );
}

/** One in-flight write at a time: the toast says what happened, `onChanged` refreshes the tab. */
function useOrderWrite(onChanged?: () => void) {
  const [busy, setBusy] = useState(false);
  const run: Run = async (write, done) => {
    setBusy(true);
    try {
      await write();
      onChanged?.();
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function OrderBody({ order, showCost, canUpdate, onClose, onEditItems, onChanged }: Omit<SubHireOrderSheetProps, "order"> & { order: OrderSheetSource }) {
  const writes = useSubHireWrites();
  const { busy, run } = useOrderWrite(onChanged);
  const setStatus = (status: SubHireOrderStatus) => void run(() => writes.setStatus(order.id, status), "Order status updated");
  return (
    <>
      <OrderHeader order={order} />
      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-4">
        <Tiles order={order} showCost={showCost} />
        <ItemsSection order={order} showCost={showCost} canUpdate={canUpdate} onEditItems={onEditItems} />
        <Paperwork order={order} canUpdate={canUpdate} busy={busy} run={run} />
      </div>
      <OrderFooter order={order} canUpdate={canUpdate} busy={busy} onClose={onClose} setStatus={setStatus} />
    </>
  );
}

export function SubHireOrderSheet(props: SubHireOrderSheetProps) {
  const { order, onClose } = props;
  return (
    <Sheet open={!!order} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-lg">
        {order && <OrderBody key={order.id} {...props} order={order} />}
      </SheetContent>
    </Sheet>
  );
}
