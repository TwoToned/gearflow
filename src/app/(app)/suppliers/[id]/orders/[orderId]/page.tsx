"use client";
// use-client: live Convex data via client subscription (useQuery) (R-8.1.1)

import { use, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CopyPlus, PackageCheck, Pencil, Trash2 } from "lucide-react";

import { api } from "../../../../../../../convex/_generated/api";
import { useSupplierOrderDetail } from "@/hooks/use-supplier-orders";
import { useSupplierOrderWrites } from "@/hooks/use-supplier-order-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useActiveOrganization } from "@/lib/auth-client";
import { assetStatusLabels, supplierOrderStatusLabels, supplierOrderTypeLabels, formatLabel } from "@/lib/status-labels";
import { formatCurrency } from "@/lib/formatters";
import { RequirePermission } from "@/components/auth/require-permission";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Column, FactsBand, Line, LinkButton, LowerBand, NotesBlock, OverviewHero, RailBlock, RecentBlock } from "@/components/people/record-overview";
import { RecordHistory } from "@/components/people/record-history";
import { RecordRows, RecordShell, type HealthItem, type RecordRow, type RecordTab } from "@/components/people/record-shell";
import { HireDateDialog, type HireMode } from "@/components/suppliers/orders/hire-dialogs";
import { useDuplicateOrder } from "@/components/suppliers/orders/use-duplicate-order";
import { canReceiveOrder, useReceiveOrder } from "@/components/suppliers/orders/use-receive-order";
import { useStableNow } from "@/hooks/use-stable-now";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { OrderFilesPanel, type OrderFileRow } from "@/components/suppliers/record/order-files-panel";
import { useSupplierRecordWrites } from "@/components/suppliers/record/use-supplier-record-writes";
import { useCanDo } from "@/lib/use-permissions";
import { dayLabel } from "@/lib/list-views/people";
import { downloadUrl } from "@/lib/download-url";
import { fileSizeLabel } from "@/lib/file-size";
import { buildPeopleFileActions } from "@/lib/row-actions/people-record";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { isOnHire, orderHireState, returnLateDays } from "../../../../../../../convex/lib/orderHireState";
import { SUPPLIER_INVOICE_FOLDER } from "../../../../../../../convex/lib/supplierRecordCore";

type OrderDetail = NonNullable<ReturnType<typeof useSupplierOrderDetail>>;

const INVOICE_ACCEPT = "application/pdf,image/*,.doc,.docx,.xls,.xlsx";
const DAY_MS = 86_400_000;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export default function SupplierOrderDetailPage({ params }: { params: Promise<{ id: string; orderId: string }> }) {
  return (
    <RequirePermission resource="supplier" action="read">
      <SupplierOrderDetailContent params={params} />
    </RequirePermission>
  );
}

// Kept thin (loading / not-found branches + the record below) so its own complexity stays low (R-3.6).
function SupplierOrderDetailContent({ params }: { params: Promise<{ id: string; orderId: string }> }) {
  const { id: supplierId, orderId } = use(params);
  const router = useRouter();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const order = useSupplierOrderDetail(orgId, orderId);
  const orderWrites = useSupplierOrderWrites();

  // The record menu's own confirm names what is lost; there is no second dialog (audit O7).
  const deleteMutation = useServerMutation({
    mutationFn: () => orderWrites.remove(orderId),
    onSuccess: () => {
      toast.success("Order deleted");
      router.push(`/suppliers/${supplierId}`);
    },
    onError: (e) => toast.error(e.message),
  });

  if (order === undefined) return <DetailPageSkeleton />;
  if (order === null) {
    return (
      <div className="mx-auto max-w-3xl rounded-[var(--r-lg)] border border-line border-l-2 border-l-t-out bg-card p-6 text-center">
        <p className="text-ui-text text-ink-2">Order not found.</p>
        <p className="mt-1 text-caption text-muted">It may have been deleted, or you don&apos;t have access to it.</p>
        <Button variant="line" size="sm" className="mt-4" asChild>
          <Link href={`/suppliers/${supplierId}`}>Back to supplier</Link>
        </Button>
      </div>
    );
  }
  return <OrderRecord order={order} supplierId={supplierId} orderId={orderId} orgId={orgId} onEdit={() => router.push(`/suppliers/${supplierId}/orders/${orderId}?edit=1`)} onDelete={() => deleteMutation.mutate()} />;
}

/** Lines (O1): a record list, the line description with its model / asset, `qty ×` on the right, the line total as the amount. */
function LinesList({ order }: { order: OrderDetail }) {
  const money = order.items.some((i) => "lineTotal" in i);
  const rows: RecordRow[] = order.items.map((i) => ({
    id: i.id,
    title: i.description,
    href: i.asset ? `/assets/registry/${i.asset.id}` : undefined,
    meta: [i.model?.name, i.asset?.assetTag, i.unitPrice != null ? `${formatCurrency(Number(i.unitPrice))} each` : null],
    value: `${i.quantity ?? 1} ×`,
    amount: money ? (i.lineTotal != null ? Number(i.lineTotal) : null) : undefined,
  }));
  const linked: RecordRow[] = order.assets.map((a) => ({
    id: a.id,
    title: a.assetTag,
    href: `/assets/registry/${a.id}`,
    meta: [a.model?.name],
    status: a.status ? { label: assetStatusLabels[a.status] || formatLabel(a.status), intent: "neutral" } : undefined,
  }));
  return (
    <div className="flex flex-col gap-8">
      <RecordRows noun="line" itemHeader="Line" valueHeader="Qty" empty="No lines yet. Items added to this order appear here." rows={rows} footer={`${plural(order.items.reduce((n, i) => n + (i.quantity ?? 1), 0), "unit")} across ${plural(order.items.length, "line")}`} />
      {linked.length > 0 ? <RecordRows noun="linked asset" itemHeader="Linked assets" empty="" rows={linked} /> : null}
    </div>
  );
}

// ─── The record (UX Phase 13, spec §9m): Overview · Lines · Files · History ──────────────

function OrderRecord({
  order, supplierId, orderId, orgId, onEdit, onDelete,
}: { order: OrderDetail; supplierId: string; orderId: string; orgId: string | undefined; onEdit: () => void; onDelete: () => void }) {
  const router = useRouter();
  const canUpdate = useCanDo("supplier", "update");
  const canDelete = useCanDo("supplier", "delete");
  const canCreate = useCanDo("supplier", "create");
  const duplicateOrder = useDuplicateOrder(orgId);
  const receiveOrder = useReceiveOrder();
  const now = useStableNow();
  const recordWrites = useSupplierRecordWrites(orgId);
  const orderWrites = useSupplierOrderWrites();
  const supplier = useAuthedQuery(api.suppliers.getById, orgId ? { id: supplierId } : "skip") as { paymentTerms?: string | null } | null | undefined;
  const orderFiles = (useAuthedQuery(api.supplierRecord.orderFiles, orgId ? { orgId, orderId } : "skip") ?? []) as OrderFileRow[];
  const [hire, setHire] = useState<HireMode | null>(null);
  const invoiceInput = useRef<HTMLInputElement>(null);
  const hireOrder = { type: order.type, status: order.status, returnDueDate: order.returnDueDate, returnedDate: order.returnedDate };
  const state = orderHireState(hireOrder);
  const lateDays = returnLateDays(hireOrder, Math.floor(now / DAY_MS));
  const units = order.items.reduce((n, i) => n + (i.quantity ?? 1), 0);
  const day = (ms: number | null) => (ms == null ? null : dayLabel(Math.floor(ms / DAY_MS)));
  const onHire = isOnHire(hireOrder);
  const isSubhire = order.type === "SUBHIRE";
  const total = order.total != null ? formatCurrency(Number(order.total)) : null;
  const typeLabel = supplierOrderTypeLabels[order.type] ?? order.type;
  const tab = (t: string) => router.replace(`/suppliers/${supplierId}/orders/${orderId}?tab=${t}`, { scroll: false });

  const uploadInvoice = useServerMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      form.append("folder", SUPPLIER_INVOICE_FOLDER);
      form.append("entityId", orderId);
      const res = await fetch("/api/uploads", { method: "POST", body: form });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error || "Upload failed");
      const up: { id: string } = await res.json();
      return orderWrites.attachInvoice(orderId, up.id);
    },
    onSuccess: () => toast.success("Invoice attached"),
    onError: (e) => toast.error(e.message),
  });
  const removeInvoice = useServerMutation({ mutationFn: () => orderWrites.removeInvoice(orderId), onSuccess: () => toast.success("Invoice removed"), onError: (e) => toast.error(e.message) });
  const pickInvoice = () => invoiceInput.current?.click();

  const stillNeeded = lateDays > 0 && order.project?.rentalEndDate != null ? `, still needed on ${order.project.projectNumber} until ${day(order.project.rentalEndDate)}` : "";
  const invoiceMissing = !order.invoice && ["RECEIVED"].includes(order.status);
  const health: HealthItem[] = [
    ...(lateDays > 0 && canUpdate ? [{ key: "late", tone: "error" as const, text: `Return ${lateDays}d overdue · was due ${day(order.returnDueDate)}${stillNeeded}`, action: { label: "Extend hire", onSelect: () => setHire("extend") } }] : []),
    ...(invoiceMissing ? [{ key: "invoice", tone: "warning" as const, text: "Supplier invoice not attached · needed before the bill can be paid", ...(canUpdate ? { action: { label: "Attach", onSelect: pickInvoice } } : {}) }] : []),
  ];
  const menu: ActionMenuSpec = {
    items: [
      ...(canUpdate ? [{ key: "edit", label: "Edit order…", group: "edit" as const, icon: Pencil, onSelect: onEdit }] : []),
      ...(canUpdate && canReceiveOrder(order.status) ? [{ key: "receive", label: "Receive the gear…", group: "edit" as const, icon: PackageCheck, onSelect: () => void receiveOrder({ id: orderId, supplierId, orderNumber: order.orderNumber, type: order.type as never, status: order.status as never, orderDate: order.orderDate, expectedDate: order.expectedDate, poNumber: order.poNumber, notes: order.notes }), confirm: { title: `Receive the gear on ${order.orderNumber}?`, body: `Marks ${plural(units, "unit")} received today and the order Received. You can undo it right after.`, confirmLabel: "Receive" } }] : []),
      ...(canUpdate && onHire ? [{ key: "extend", label: "Extend hire…", group: "edit" as const, onSelect: () => setHire("extend") }, { key: "return", label: "Mark returned…", group: "edit" as const, onSelect: () => setHire("return") }] : []),
      ...(canUpdate ? [{ key: "invoice", label: order.invoice ? "Replace supplier invoice…" : "Attach supplier invoice…", group: "edit" as const, onSelect: pickInvoice }] : []),
      ...(canCreate ? [{ key: "duplicate", label: "Duplicate order", group: "organise" as const, icon: CopyPlus, onSelect: () => void duplicateOrder({ id: orderId, orderNumber: order.orderNumber }, (copy) => router.push(`/suppliers/${supplierId}/orders/${copy.id}`)) }] : []),
      ...(order.project ? [{ key: "job-equipment", label: `${order.project.projectNumber} Equipment`, group: "organise" as const, onSelect: () => router.push(`/projects/${order.project!.id}?tab=equipment`) }, { key: "job", label: `${order.project.projectNumber} Overview`, group: "organise" as const, onSelect: () => router.push(`/projects/${order.project!.id}`) }] : []),
      ...(canDelete ? [{ key: "delete", label: "Delete order…", group: "danger" as const, icon: Trash2, danger: true, onSelect: onDelete, confirm: { title: `Delete ${order.orderNumber}?`, body: `This permanently removes the order and its ${plural(order.items.length, "line")}. An order with linked assets or a linked sub-hire can't be deleted. This cannot be undone.`, confirmLabel: "Delete order" } }] : []),
    ],
  };

  const headline = isSubhire && onHire ? `On hire · ${plural(units, "unit")}` : isSubhire && order.returnedDate ? `Returned ${day(order.returnedDate)} · ${plural(units, "unit")}` : `${state.word} · ${plural(units, "unit")}`;
  const lead = isSubhire
    ? [order.receivedDate ? `Picked up ${day(order.receivedDate)}` : `Ordered ${day(order.orderDate)}`, order.returnedDate ? `returned ${day(order.returnedDate)}` : lateDays === 0 && order.returnDueDate ? `return due ${day(order.returnDueDate)}` : null, total ? `${total} incl GST` : null].filter(Boolean).join(" · ")
    : [day(order.orderDate), order.expectedDate ? `expected ${day(order.expectedDate)}` : null, total].filter(Boolean).join(" · ");
  const invoiceWord = order.invoice ? order.invoice.fileName : <span className="text-muted">Not attached</span>;
  const lineNames = order.items.slice(0, 3).map((i) => i.description).join(", ");
  const jobLabel = order.project ? `${order.project.projectNumber} ${order.project.name}` : null;

  const overview = (
    <div className="flex flex-col gap-8">
      <OverviewHero overline={isSubhire ? "Hire" : typeLabel} headline={headline} lead={lead} items={health} allClear="Nothing needs a look." />
      <FactsBand>
        <Column title="Dates">
          <Line label="Ordered">{day(order.orderDate)}</Line>
          <Line label={isSubhire ? "Picked up" : "Received"}>{order.receivedDate ? day(order.receivedDate) : order.expectedDate ? `expected ${day(order.expectedDate)}` : null}</Line>
          {isSubhire ? <Line label="Return due">{order.returnDueDate ? (lateDays > 0 ? <span className="text-t-out">{day(order.returnDueDate)}</span> : day(order.returnDueDate)) : null}</Line> : null}
          {isSubhire ? <Line label="Returned">{day(order.returnedDate)}</Line> : null}
        </Column>
        <Column title="Payment">
          <Line label="Subtotal">{order.subtotal != null ? formatCurrency(Number(order.subtotal)) : null}</Line>
          <Line label="GST">{order.taxAmount != null ? formatCurrency(Number(order.taxAmount)) : null}</Line>
          <Line label="Total">{total ? <b className="t-mono">{total}</b> : null}</Line>
          <Line label="Terms">{supplier?.paymentTerms || "Org default"}</Line>
          <Line label="Supplier invoice">{invoiceWord}</Line>
        </Column>
        <Column title="Order" links={order.project ? <LinkButton href={`/projects/${order.project.id}?tab=equipment`}>{order.project.projectNumber} Equipment ›</LinkButton> : undefined}>
          <Line label="Type">{typeLabel}</Line>
          <Line label={order.type === "PURCHASE" ? "Purchase order" : "Order no."}><span className="t-mono">{order.orderNumber}</span></Line>
          <Line label="PO number">{order.poNumber ? <span className="t-mono">{order.poNumber}</span> : null}</Line>
          <Line label="Supplier">{order.supplier ? <Link href={`/suppliers/${supplierId}`} className="hover:underline">{order.supplier.name}</Link> : null}</Line>
          <Line label="Job">{order.project ? <Link href={`/projects/${order.project.id}`} className="hover:underline">{jobLabel}</Link> : null}</Line>
        </Column>
      </FactsBand>
      <section aria-label="Lines">
        <div className="mb-1 flex items-baseline gap-2">
          <h3 className="text-ui-text font-semibold text-ink">Lines</h3>
          <span className="t-mono text-muted">{order.items.length}</span>
          <span className="ml-auto"><LinkButton onClick={() => tab("lines")}>Lines ›</LinkButton></span>
        </div>
        <p className="text-table-cell text-muted">{plural(units, "unit")} across {plural(order.items.length, "line")}{lineNames ? ` · ${lineNames}${order.items.length > 3 ? "…" : ""}` : ""}</p>
      </section>
      <LowerBand>
        <NotesBlock notes={order.notes} canEdit={canUpdate} onEdit={onEdit} />
        <Column title="Files" links={<LinkButton onClick={() => tab("files")}>Files ›</LinkButton>}>
          <Line>{plural(orderFiles.length + (order.invoice ? 1 : 0), "file")}</Line>
          <p className="text-muted">{[...orderFiles.map((f) => f.kind), ...(order.invoice ? ["INVOICE"] : [])].join(" · ").toLowerCase() || "None yet"}</p>
        </Column>
      </LowerBand>
      <RecentBlock entityType="supplierOrder" entityId={orderId} onHistory={() => tab("history")} />
    </div>
  );

  // Files (O2): ONE list, the supplier invoice as a row of its own kind beside the PO / docket rows.
  const invoiceRows: RecordRow[] = order.invoice
    ? [{
        id: "invoice",
        title: order.invoice.fileName,
        meta: ["Supplier invoice", fileSizeLabel(order.invoice.fileSize)],
        menu: buildPeopleFileActions({
          label: order.invoice.fileName,
          onOpen: () => void window.open(order.invoice!.url, "_blank", "noopener"),
          onDownload: () => downloadUrl(order.invoice!.url, order.invoice!.fileName),
          onRemove: canUpdate ? () => removeInvoice.mutate(undefined) : undefined,
        }),
      }]
    : [];

  const tabs: RecordTab[] = [
    { value: "overview", label: "Overview", panel: overview },
    { value: "lines", label: "Lines", count: order.items.length, panel: <LinesList order={order} /> },
    {
      value: "files", label: "Files", count: orderFiles.length + invoiceRows.length,
      panel: (
        <div className="space-y-4">
          {invoiceRows.length > 0 ? <RecordRows noun="invoice" itemHeader="Supplier invoice" empty="" rows={invoiceRows} action={canUpdate ? { label: "Replace invoice", onSelect: pickInvoice } : undefined} /> : canUpdate ? <div className="flex justify-end"><LinkButton onClick={pickInvoice}>+ Attach supplier invoice</LinkButton></div> : null}
          <OrderFilesPanel files={orderFiles} canUpdate={canUpdate} onAdd={(file, kind, name) => recordWrites.addOrderFile(orderId, file, kind, name)} onRemove={(id, label) => recordWrites.removeOrderFile(orderId, id, label)} />
        </div>
      ),
    },
    { value: "history", label: "History", panel: <RecordHistory entityType="supplierOrder" entityId={orderId} /> },
  ];

  const intent = state.intent === "live" ? "primary" : state.intent === "warn" ? "warning" : state.intent === "ok" ? "success" : state.intent === "info" ? "info" : "neutral";
  return (
    <>
      <input ref={invoiceInput} type="file" accept={INVOICE_ACCEPT} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadInvoice.mutate(f); e.target.value = ""; }} />
      <RecordShell
        crumb={{ label: order.supplier?.name ?? "Supplier", href: `/suppliers/${supplierId}` }}
        title={order.orderNumber}
        status={{ label: state.word, intent }}
        meta={[
          typeLabel,
          order.supplier ? <Link key="s" href={`/suppliers/${supplierId}`} className="hover:text-ink">{order.supplier.name}</Link> : null,
          order.project ? <Link key="j" href={`/projects/${order.project.id}`} className="hover:text-ink">{jobLabel}</Link> : null,
          isSubhire && order.receivedDate ? `${day(order.receivedDate)}${order.returnDueDate ? ` – ${day(order.returnDueDate)}` : ""}` : day(order.orderDate),
          total,
        ].filter(Boolean)}
        onEdit={canUpdate ? onEdit : undefined}
        phonePrimary={canUpdate ? { label: "Edit", onSelect: onEdit } : undefined}
        menu={menu}
        tabs={tabs}
        rail={
          <>
            <RailBlock title="Total">
              <Line><b className="t-mono">{total}</b> <span className="text-muted">incl GST</span></Line>
              <Line><span className="text-muted">{plural(units, "unit")} · {plural(order.items.length, "line")}</span></Line>
            </RailBlock>
            <RailBlock title="Hire">
              <Line label="Ordered">{day(order.orderDate)}</Line>
              <Line label="Picked up">{day(order.receivedDate)}</Line>
              {isSubhire ? <Line label="Return due">{order.returnDueDate ? (lateDays > 0 ? <span className="text-t-out">{day(order.returnDueDate)}</span> : day(order.returnDueDate)) : null}</Line> : null}
              <Line label="Returned">{day(order.returnedDate)}</Line>
            </RailBlock>
            <RailBlock title="Supplier">
              <Line>{order.supplier ? <Link href={`/suppliers/${supplierId}`} className="hover:underline">{order.supplier.name}</Link> : null}</Line>
              <Line label="Invoice">{order.invoice ? "Attached" : <span className="text-muted">Not attached</span>}</Line>
            </RailBlock>
            {order.project ? (
              <RailBlock title="Job">
                <Line><Link href={`/projects/${order.project.id}`} className="hover:underline">{jobLabel}</Link></Line>
                <LinkButton href={`/projects/${order.project.id}?tab=equipment`}>Equipment ›</LinkButton>
              </RailBlock>
            ) : null}
          </>
        }
      />
      <HireDateDialog mode={hire} onOpenChange={(o) => !o && setHire(null)} orgId={orgId} order={{ id: orderId, orderNumber: order.orderNumber, returnDueDate: order.returnDueDate ?? null }} />
    </>
  );
}
