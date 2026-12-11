"use client";
// use-client: reads the route param and drives tab / dialog state (R-8.1.1)

import { use, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { Archive, FilePlus, Mail, Pencil, RotateCcw, Trash2, Truck, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../../convex/_generated/api";
import { isOnHire, orderHireState, returnLateDays } from "../../../../../convex/lib/orderHireState";

import { RequirePermission } from "@/components/auth/require-permission";
import { Column, FactsBand, Line, LinkButton, LowerBand, NotesBlock, OverviewHero, OverviewRows, RailBlock, RecentBlock } from "@/components/people/record-overview";
import { CardStack } from "@/components/ui/record-cards/card";
import { RecordHistory } from "@/components/people/record-history";
import { RecordRows, RecordShell, type HealthItem, type RecordTab } from "@/components/people/record-shell";
import { StatusWord } from "@/components/ui/status-word";
import { AddressDisplay } from "@/components/ui/address-display";
import { FadeIn } from "@/components/ui/motion";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useServerQuery } from "@/hooks/use-server-query";
import { ContactsTab, DocumentsTab, documentHealthItems, type ContactRow, type DocumentRow } from "@/components/suppliers/record/people-tabs";
import { useSupplierRecordWrites } from "@/components/suppliers/record/use-supplier-record-writes";
import { HireDateDialog, type HireMode } from "@/components/suppliers/orders/hire-dialogs";
import { useDuplicateOrder } from "@/components/suppliers/orders/use-duplicate-order";
import { buildSubHireRowActions, buildSupplierOrderRowActions } from "@/lib/row-actions/people-record";
import { copyText } from "@/lib/copy-text";
import { useStableNow } from "@/hooks/use-stable-now";
import { useSupplierWrites } from "@/hooks/use-supplier-writes";
import { useSupplierOrdersBySupplier } from "@/hooks/use-supplier-orders";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { formatCurrency } from "@/lib/formatters";
import { dayLabel } from "@/lib/list-views/people";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { supplierOrderTypeLabels, assetStatusLabels, supplierOrderStatusLabels } from "@/lib/status-labels";
import { useCanDo } from "@/lib/use-permissions";

const DAY_MS = 86_400_000;
const day = (ms: number) => dayLabel(Math.floor(ms / DAY_MS));

export default function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <RequirePermission resource="supplier" action="read">
      <FadeIn>
        <SupplierRecord params={params} />
      </FadeIn>
    </RequirePermission>
  );
}

type OrderRow = { id: string; orderNumber: string; type: string; status: string; returnDueDate?: number | null; returnedDate?: number | null; orderDate?: number | null; expectedDate?: number | null; units?: number; project: { id: string; projectNumber: string; name: string } | null; _count: { items: number }; total: number | null };

/** `3 Nov – 14 Nov` for a hire, the order day otherwise. */
function orderDates(o: OrderRow): string | null {
  const from = o.orderDate ? day(o.orderDate) : "";
  if (o.returnDueDate) return `${from} – ${day(o.returnDueDate)}`;
  return from || null;
}

function orderStatus(o: OrderRow): StatusValue {
  const s = orderHireState({ type: o.type, status: o.status, returnDueDate: o.returnDueDate, returnedDate: o.returnedDate });
  const intent = s.intent === "live" ? "primary" : s.intent === "warn" ? "warning" : s.intent === "ok" ? "success" : s.intent === "info" ? "info" : "neutral";
  return { label: s.word, intent };
}

function SupplierRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const convex = useConvex();
  const now = useStableNow();
  const { isAuthenticated } = useConvexAuth();
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const writes = useSupplierWrites();
  const setActiveMany = useMutation(api.peopleBulkWrites.setActiveManyNative);
  const canUpdate = useCanDo("supplier", "update");
  const canCreate = useCanDo("supplier", "create");
  const canDelete = useCanDo("supplier", "delete");

  const { data: supplier, isLoading } = useServerQuery({
    queryKey: ["supplier", orgId, id],
    enabled: !!orgId && isAuthenticated,
    queryFn: () => convex.query(api.suppliers.detail, { orgId: orgId!, id }),
  });
  const ordersData = useSupplierOrdersBySupplier(orgId, id);
  const { data: assetsData } = useServerQuery({
    queryKey: ["supplier-assets", orgId, id],
    queryFn: () => convex.query(api.suppliers.assetsPage, { orgId: orgId as string, supplierId: id, page: 1, pageSize: 50 }),
    enabled: !!supplier && !!orgId && isAuthenticated,
  });
  const { data: subhiresData } = useServerQuery({
    queryKey: ["supplier-subhires", orgId, id],
    queryFn: () => convex.query(api.suppliers.subhiresPage, { orgId: orgId as string, supplierId: id, page: 1, pageSize: 50 }),
    enabled: !!supplier && !!orgId && isAuthenticated,
  });
  const recordWrites = useSupplierRecordWrites(orgId);
  const duplicateOrder = useDuplicateOrder(orgId);
  const [hire, setHire] = useState<{ order: OrderRow; mode: HireMode } | null>(null);
  const contacts = (useAuthedQuery(api.supplierRecord.contacts, orgId && supplier ? { orgId, supplierId: id } : "skip") ?? []) as ContactRow[];
  const documents = (useAuthedQuery(api.supplierRecord.documents, orgId && supplier ? { orgId, supplierId: id } : "skip") ?? []) as DocumentRow[];
  const orders = useMemo(() => (ordersData?.orders ?? []) as unknown as OrderRow[], [ordersData]);

  if (isLoading) return <DetailPageSkeleton />;
  if (!supplier) return <p className="py-10 text-center text-ui-text text-muted">Supplier not found. It may have been deleted, or you don&apos;t have access to it.</p>;

  const today = Math.floor(now / DAY_MS);
  const active = supplier.isActive;
  const assets = assetsData?.assets ?? [];
  const subhires = subhiresData?.subHires ?? [];
  const onHire = orders.filter((o) => o.type === "SUBHIRE" && orderHireState(o).word === "On hire");
  const late = onHire.map((o) => ({ o, days: returnLateDays(o, today) })).filter((x) => x.days > 0);
  const openOrders = orders.filter((o) => ["DRAFT", "ORDERED", "PARTIAL"].includes(o.status));
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const setActive = (isActive: boolean) =>
    void setActiveMany({ orgId: orgId!, kind: "supplier", items: [{ id, auditId: createId() }], active: isActive, todayMs: Date.now(), now: Date.now(), actor: actor() }).then(() => toast.success(isActive ? "Supplier reactivated" : "Supplier archived"));

  // Delete sits behind Archive, and is absent while the supplier has orders (D74); the server guard stays.
  const canRemove = canDelete && !active && orders.length === 0;
  const menu: ActionMenuSpec = {
    items: [
      ...(canUpdate ? [{ key: "edit", label: "Edit supplier…", group: "edit" as const, icon: Pencil, onSelect: () => router.push(`/suppliers/${id}?edit=1`) }] : []),
      ...(canCreate && active ? [{ key: "new-order", label: "New order…", group: "edit" as const, icon: FilePlus, onSelect: () => router.push(`/suppliers/${id}?new-order=1`) }] : []),
      ...(canUpdate && active ? [{ key: "add-contact", label: "Add contact…", group: "edit" as const, icon: UserPlus, onSelect: () => router.push(`/suppliers/${id}?tab=contacts&add=1`) }, { key: "upload-doc", label: "Upload document…", group: "edit" as const, icon: Upload, onSelect: () => router.push(`/suppliers/${id}?tab=documents&add=1`) }] : []),
      ...(supplier.email ? [{ key: "email", label: "Email supplier", group: "reporting" as const, icon: Mail, onSelect: () => { window.location.href = `mailto:${supplier.email}`; } }] : []),
      { key: "list", label: "Suppliers", group: "reporting" as const, icon: Truck, onSelect: () => router.push("/suppliers") },
      ...(canUpdate && !active ? [{ key: "reactivate", label: "Restore supplier", group: "organise" as const, icon: RotateCcw, onSelect: () => setActive(true) }] : []),
      ...(canUpdate && active
        ? [{ key: "archive", label: "Archive supplier…", group: "danger" as const, icon: Archive, danger: true, onSelect: () => setActive(false), confirm: { title: `Archive ${supplier.name}?`, body: "The supplier leaves pickers and the active list. Its orders, sub-hires and history stay as they were, and you can reactivate it.", confirmLabel: "Archive" } }]
        : []),
      ...(canRemove
        ? [{ key: "delete", label: "Delete supplier…", group: "danger" as const, icon: Trash2, danger: true, onSelect: () => void writes.remove(id).then(() => { toast.success("Supplier deleted"); router.push("/suppliers"); }).catch((e: Error) => toast.error(e.message)), confirm: { title: `Delete ${supplier.name}?`, body: "This permanently removes the supplier and its rates. It cannot be undone, and it is only possible because it has no orders.", confirmLabel: "Delete supplier" } }]
        : []),
    ],
  };

  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const unitsOf = (o: OrderRow) => o.units ?? 0;
  const unitsOnHire = onHire.reduce((n, o) => n + unitsOf(o), 0);
  const orderHref = (o: OrderRow) => `/suppliers/${id}/orders/${o.id}`;
  const nextDeliveries = orders.filter((o) => o.status === "ORDERED" && o.expectedDate != null && o.expectedDate >= now).sort((a, b) => (a.expectedDate as number) - (b.expectedDate as number)).slice(0, 2);
  const health: HealthItem[] = [
    ...late.map(({ o, days }) => ({
      key: o.id, tone: "error" as const, text: `${o.orderNumber} return ${days}d overdue · ${plural(unitsOf(o), "unit")}${o.project ? ` for ${o.project.projectNumber}` : ""}`, action: { label: "Extend or return", onSelect: () => router.push(orderHref(o)) },
    })),
    ...nextDeliveries.map((o) => ({
      key: `del-${o.id}`, tone: "neutral" as const, text: `${o.orderNumber} delivers ${day(o.expectedDate as number)} · ${plural(unitsOf(o), "unit")}${o.project ? ` for ${o.project.projectNumber}` : ""}`, action: { label: "Order", onSelect: () => router.push(orderHref(o)) },
    })),
    ...(contacts.length === 0 && !supplier.contactName ? [{ key: "no-contact", tone: "neutral" as const, text: "No contact on file", action: { label: "Contacts", onSelect: () => router.push(`/suppliers/${id}?tab=contacts`) } }] : []),
    ...documentHealthItems(documents, now, () => router.push(`/suppliers/${id}?tab=documents`)),
  ];
  const jobsUsed = new Set(subhires.map((s) => s.project?.id).filter(Boolean)).size;
  const tagLine = supplier.tags.length ? supplier.tags.join(" · ") : null;
  const goHistory = () => router.replace(`/suppliers/${id}?tab=history`, { scroll: false });
  const goTab = (t: string) => router.replace(`/suppliers/${id}?tab=${t}`, { scroll: false });
  const spendOrders = supplier._count?.orders ?? orders.length;

  const overview = (
    <CardStack className="max-w-[1080px]">
      <OverviewHero
        overline="On hire now"
        headline={`${unitsOnHire > 0 ? plural(unitsOnHire, "unit") + " on hire" : "Nothing on hire"} · ${plural(openOrders.length, "open order")}`}
        // The tags live in the Tags block below (absent with none); the lead never repeats them.
        lead={jobsUsed > 0 ? `Used on ${plural(jobsUsed, "job")}` : undefined}
        items={health}
        allClear="Nothing needs a look."
      />
      <FactsBand>
        {/* Spend is the job-cost line: the whole column is absent (not zero) without it. */}
        {supplier.spend ? (
          <Column title="Spend" links={<LinkButton onClick={() => goTab("orders")}>Orders ›</LinkButton>}>
            <Line><b className="t-mono">{formatCurrency(supplier.spend.totalSpend)}</b> <span className="text-muted">· committed</span></Line>
            {spendOrders > 0 ? <Line><span className="text-muted">{plural(spendOrders, "order")} · {formatCurrency(supplier.spend.totalSpend / spendOrders)} average</span></Line> : null}
          </Column>
        ) : null}
        <Column title="Account">
          <Line label="Account #">{supplier.accountNumber}</Line>
          <Line label="Payment terms">{supplier.paymentTerms}</Line>
          <Line label="Lead time">{supplier.defaultLeadTime}</Line>
          {/* A default is absent: only what this supplier sets is a line (as on the client record). */}
          {!supplier.accountNumber && !supplier.paymentTerms && !supplier.defaultLeadTime ? <Line><span className="text-muted">Org defaults</span></Line> : null}
        </Column>
        {/* With no contact the health row already says so with its own Contacts ›. */}
        <Column title="Address" links={contacts.length > 0 ? <LinkButton onClick={() => goTab("contacts")}>{plural(contacts.length, "contact")} ›</LinkButton> : undefined}>
          <Line>{supplier.address ? <AddressDisplay address={supplier.address} latitude={supplier.latitude} longitude={supplier.longitude} label={supplier.name} compact /> : null}</Line>
          <Line>{supplier.website}</Line>
          {!supplier.address && !supplier.website ? <Line><span className="text-muted">No address</span></Line> : null}
        </Column>
      </FactsBand>
      {/* No open orders: the headline already says `0 open orders`, and New order is in ⋯. */}
      {openOrders.length === 0 ? null : <OverviewRows
        title="Open orders"
        count={openOrders.length}
        empty="No open orders."
        action={canCreate && active ? <LinkButton onClick={() => router.push(`/suppliers/${id}?new-order=1`)}>+ New order</LinkButton> : undefined}
        rows={openOrders.slice(0, 5).map((o) => ({
          id: o.id, code: o.orderNumber, title: o.project?.name ?? supplierOrderTypeLabels[o.type] ?? o.type,
          meta: [o.returnDueDate ? `to ${day(o.returnDueDate)}` : o.orderDate ? day(o.orderDate) : null, plural(unitsOf(o), "unit")],
          status: orderStatus(o), amount: o.total != null ? formatCurrency(o.total) : null, href: orderHref(o),
        }))}
      />}
      <LowerBand>
        <NotesBlock notes={supplier.notes} canEdit={canUpdate} onEdit={() => router.push(`/suppliers/${id}?edit=1`)} />
        {tagLine ? <Column title="Tags"><Line>{tagLine}</Line></Column> : null}
      </LowerBand>
      <RecentBlock card entityType="supplier" entityId={id} onHistory={goHistory} />
    </CardStack>
  );

  const tabs: RecordTab[] = [
    { value: "overview", label: "Overview", panel: overview },
    {
      value: "orders", label: "Orders", count: orders.length,
      panel: (
        <RecordRows
          noun="order"
          itemHeader="Order"
          empty="No orders yet. Purchase and sub-hire orders appear here."
          words={[{ key: "open", label: "Open" }, { key: "overdue", label: "Overdue" }]}
          action={canCreate && active ? { label: "+ New order", onSelect: () => router.push(`/suppliers/${id}?new-order=1`) } : undefined}
          footer={supplier.spend ? `Spend ${formatCurrency(supplier.spend.totalSpend)} · ${orders.length} order${orders.length === 1 ? "" : "s"}` : undefined}
          rows={orders.map((o) => {
            const lateDays = returnLateDays(o, today);
            return {
              id: o.id, title: o.project ? `${o.orderNumber} · ${o.project.name}` : o.orderNumber, href: `/suppliers/${id}/orders/${o.id}`,
              meta: [supplierOrderTypeLabels[o.type] ?? o.type, o.project?.projectNumber, orderDates(o), plural(unitsOf(o), "unit"), lateDays > 0 ? `return ${lateDays}d overdue` : null],
              status: orderStatus(o),
              amount: o.total ?? undefined,
              words: [...(["DRAFT", "ORDERED", "PARTIAL"].includes(o.status) ? ["open"] : []), ...(lateDays > 0 ? ["overdue"] : [])],
              menu: buildSupplierOrderRowActions({
                onOpen: () => router.push(`/suppliers/${id}/orders/${o.id}`),
                onEdit: canUpdate ? () => router.push(`/suppliers/${id}/orders/${o.id}?edit=1`) : undefined,
                onExtendHire: canUpdate && isOnHire(o) ? () => setHire({ order: o, mode: "extend" }) : undefined,
                onMarkReturned: canUpdate && isOnHire(o) ? () => setHire({ order: o, mode: "return" }) : undefined,
                onDuplicate: canCreate ? () => void duplicateOrder(o, (copy) => router.push(`/suppliers/${id}/orders/${copy.id}`)) : undefined,
                onCopyNumber: () => void copyText(o.orderNumber, "order number"),
              }),
            };
          })}
        />
      ),
    },
    {
      value: "subhires", label: "Sub-hires", count: subhires.length,
      panel: <RecordRows noun="sub-hire" empty="No sub-hire orders from this supplier." rows={subhires.map((s) => ({
        // Charge on the right; cost and margin only when the read sent them (the job-cost line).
        id: s.id, title: s.project ? `${s.project.projectNumber} · ${s.project.name}` : s.orderNumber, href: s.project ? `/projects/${s.project.id}` : undefined,
        meta: [s.orderNumber, s.linkedOrder ? `PO ${s.linkedOrder.orderNumber}` : null, s.totalCost != null ? `cost ${formatCurrency(s.totalCost)}` : null, s.margin != null ? `margin ${formatCurrency(s.margin)}` : null],
        status: { label: supplierOrderStatusLabels[s.status] ?? s.status, intent: "neutral" } as StatusValue,
        amount: s.totalCharge ?? undefined,
        menu: buildSubHireRowActions({
          onOpenOrder: s.linkedOrder ? () => router.push(`/suppliers/${id}/orders/${s.linkedOrder!.id}`) : undefined,
          onOpenJob: s.project ? () => router.push(`/projects/${s.project!.id}`) : undefined,
        }),
      }))} />,
    },
    {
      value: "assets", label: "Assets", count: supplier._count?.assets ?? assets.length,
      panel: <RecordRows noun="asset" empty="No assets from this supplier." rows={assets.map((a) => ({
        id: a.id, title: a.assetTag, href: `/assets/registry/${a.id}`, meta: [a.model?.name],
        status: { label: assetStatusLabels[a.status ?? ""] ?? a.status ?? "", intent: "neutral" } as StatusValue,
      }))} />,
    },
    {
      value: "contacts", label: "Contacts", count: contacts.length,
      panel: <ContactsTab contacts={contacts} canUpdate={canUpdate} onAdd={(v) => recordWrites.addContact(id, v)} onEdit={(cid, v) => recordWrites.updateContact(id, cid, v)} onMakePrimary={(cid, label) => recordWrites.makePrimary(id, cid, label)} onRemove={(cid, label) => recordWrites.removeContact(id, cid, label)} />,
    },
    {
      value: "documents", label: "Documents", count: documents.length,
      panel: <DocumentsTab documents={documents} now={now} canUpdate={canUpdate} onAdd={(v, file) => recordWrites.addDocument(id, file, v)} onEdit={(did, v) => recordWrites.updateDocument(id, did, v)} onRemove={(did, name) => recordWrites.removeDocument(id, did, name)} />,
    },
    { value: "history", label: "History", panel: <RecordHistory entityType="supplier" entityId={id} /> },
  ];

  return (
    <>
    <RecordShell
      title={supplier.name}
      status={active ? { label: "Active", intent: "success" } : { label: "Archived", intent: "neutral", outline: true }}
      meta={[supplier.contactName, supplier.email, supplier.phone, supplier.website].filter(Boolean)}
      banner={!active ? <span>Archived. Hidden from pickers; its orders, sub-hires and history stay as they were.</span> : undefined}
      onEdit={canUpdate ? () => router.push(`/suppliers/${id}?edit=1`) : undefined}
      phonePrimary={canUpdate ? { label: "Edit", onSelect: () => router.push(`/suppliers/${id}?edit=1`) } : undefined}
      menu={menu}
      tabs={tabs}
      rail={
        <>
          <RailBlock title="On hire">
            <Line><b>{plural(unitsOnHire, "unit")}</b> <span className="text-muted">· {plural(openOrders.length, "open order")}</span></Line>
            {late.length > 0 ? <Line><StatusWord status={{ label: `Return ${Math.max(...late.map((l) => l.days))}d overdue`, intent: "error" }} /></Line> : null}
          </RailBlock>
          <RailBlock title="Account">
            <Line label="Account #">{supplier.accountNumber}</Line>
            <Line label="Terms">{supplier.paymentTerms}</Line>
            <Line label="Lead time">{supplier.defaultLeadTime}</Line>
            <Line label="Spend">{supplier.spend ? formatCurrency(supplier.spend.totalSpend) : null}</Line>
            {canUpdate ? <LinkButton href={`/suppliers/${id}?edit=1`}>Edit supplier</LinkButton> : null}
          </RailBlock>
          {supplier.address ? <RailBlock title="Address"><Line><AddressDisplay address={supplier.address} latitude={supplier.latitude} longitude={supplier.longitude} label={supplier.name} compact /></Line></RailBlock> : null}
        </>
      }
    />
    <HireDateDialog mode={hire?.mode ?? null} onOpenChange={(o) => !o && setHire(null)} orgId={orgId} order={{ id: hire?.order.id ?? "", orderNumber: hire?.order.orderNumber ?? "", returnDueDate: hire?.order.returnDueDate ?? null }} />
    </>
  );
}
