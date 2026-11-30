"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { formatCurrency } from "@/lib/formatters";
import { cn } from "@/lib/utils";

interface GroupBreakdownItem {
  title: string;
  quantity: number;
  /** `null` = the group has no bundle price: it counts as $0 and lists as Unpriced. */
  price: number | null;
}

interface FinancialSummaryProps {
  equipmentRevenue: number | null;
  /** WS11 (#950) — standalone SALE lines' lineTotal, excluded from
   *  equipmentRevenue (convex/lib/recalc.ts). A SALE line inside a priced
   *  group still rides the group's bundle price, unaffected. */
  saleRevenue?: number | null;
  /** WS11 (#950) — resolved COGS for non-cancelled, non-optional SALE lines. */
  saleCostTotal?: number | null;
  serviceChargeTotal?: number | null;
  /** ABSENT (undefined), with `labourCostTotal` and `margin`, for a caller without
   *  job cost (invoice:read, not a noFinancials key — owner ruling 2026-11-24).
   *  Then no margin and no costs render — never a $0. */
  serviceCostTotal?: number | null;
  labourCostTotal?: number | null;
  subHireCostTotal?: number | null;
  /** Maintenance spend on this job's gear (operational P&L). Job cost: only ever
   *  passed when the caller sees job cost, and only shown alongside the costs. */
  maintenance?: { total: number; count: number; href: string; labourRevenue: number } | null;
  subtotal: number | null;
  discountPercent: number | null;
  discountAmount: number | null;
  taxRate: number | null;
  taxAmount: number | null;
  total: number | null;
  /** THE one margin, ex GST (UX Phase 10: the P&L's net margin when loaded, else
   *  the project's). Absent/null for a caller without job cost. */
  margin?: number | null;
  pricedGroupCount?: number;
  totalGroupCount?: number;
  groupBreakdown?: GroupBreakdownItem[];
  /** The billing-period line (`Billed as 2 wk 1 d · change`), rendered in the card's sub-heading. */
  subHeading?: ReactNode;
  /** The job's pricing is locked (a sent quote or a confirmed status): a pill in the card's header. */
  pricingLocked?: boolean;
  /** DRAFT sub-hire orders on the job: they book revenue but no cost until confirmed. Job cost only. */
  draftSubHireCount?: number;
}

function Row({
  label,
  value,
  bold,
  muted,
  negative,
}: {
  label: string;
  value: string;
  bold?: boolean;
  muted?: boolean;
  negative?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className={cn("text-xs", muted ? "text-fg-4" : "text-fg-3")}>{label}</span>
      <span
        className={cn(
          "tabular-nums",
          bold ? "text-sm font-semibold text-fg" : "text-xs text-fg-2",
          negative && "text-[oklch(0.58_0.22_27)]"
        )}
      >
        {value}
      </span>
    </div>
  );
}

function CostsColumn({
  service,
  labour,
  subHire,
  sale,
  maintenance,
  margin,
  revenueExGst,
}: {
  /** THE one margin, ex GST, and the base its % is of (the tile's base). */
  margin: number;
  revenueExGst: number;
  service: number;
  labour: number;
  subHire: number;
  sale: number;
  maintenance: { total: number; count: number; href: string; labourRevenue: number } | null;
}) {
  const m = maintenance ?? { total: 0, count: 0, href: "", labourRevenue: 0 };
  // The costs the margin subtracts (`marginExGst`): services, labour, sub-hire, sale COGS.
  const costs = service + labour + subHire + sale;
  // Only non-zero lines show. Services and labour are ONE cost line (crew and service
  // spend). "Labour revenue" is a memo beside it (WS10 #949): revenue for service-linked
  // LABOUR services, while the cost also covers standalone crew that never has a charge side.
  const lines: { label: string; amount: number; muted?: boolean }[] = [
    { label: "Services & labour", amount: service + labour },
    { label: "Labour revenue", amount: m.labourRevenue, muted: true },
    { label: "Sub-hire (confirmed orders)", amount: subHire },
    { label: "Sale cost of goods", amount: sale },
  ];
  return (
    <div className="space-y-1.5">
      <div className="t-overline text-fg-4">Costs</div>
      {lines.filter((l) => l.amount > 0).map((l) => (
        <Row key={l.label} label={l.label} value={formatCurrency(l.amount)} muted={l.muted} />
      ))}
      {costs > 0 ? <Row label="Total costs" value={formatCurrency(costs)} bold /> : <Row label="No costs recorded" value="—" muted />}
      {/* Maintenance is its own memo line: it is NOT in the margin above, so it never makes a second margin. */}
      <Row
        label="Margin · ex GST"
        value={`${formatCurrency(margin)}${revenueExGst > 0 ? ` · ${Math.round((margin / revenueExGst) * 100)}%` : ""}`}
        bold
        negative={margin < 0}
      />
      {m.total > 0 && <Row label={`Maintenance (${m.count}), not in margin`} value={formatCurrency(m.total)} muted />}
      {m.count > 0 && (
        <Link href={m.href} className="inline-block text-caption text-link underline-offset-2 hover:underline">
          Maintenance records →
        </Link>
      )}
    </div>
  );
}

function RevenueColumn(p: {
  equipment: number;
  sale: number;
  service: number;
  subtotal: number | null;
  discountPercent: number | null;
  discountAmount: number | null;
  taxRate: number | null;
  taxAmount: number | null;
  total: number;
}) {
  return (
    <div className="space-y-1.5">
      <div className="t-overline text-fg-4">Revenue</div>
      <Row label="Equipment" value={formatCurrency(p.equipment)} />
      {p.sale > 0 && <Row label="Sale items" value={formatCurrency(p.sale)} />}
      {p.service > 0 && <Row label="Services" value={formatCurrency(p.service)} />}
      <Row label="Subtotal" value={formatCurrency(p.subtotal)} bold />
      {p.discountPercent != null && Number(p.discountPercent) > 0 && (
        <Row label={`Discount (${Number(p.discountPercent)}%)`} value={`-${formatCurrency(p.discountAmount)}`} negative />
      )}
      <Row label={`Tax (${p.taxRate != null ? Number(p.taxRate) : 10}%)`} value={formatCurrency(p.taxAmount)} muted />
      <Row label="Total inc GST" value={formatCurrency(p.total)} bold />
    </div>
  );
}

/** `Show group pricing`'s list: each group's bundle price (the audit trail), unpriced ones named. */
function GroupPricingList({ items }: { items: GroupBreakdownItem[] }) {
  return (
    <div className="space-y-0.5">
      {items.map((g, i) => (
        <div key={i} className="flex items-baseline justify-between text-[11px]">
          <span className="min-w-0 truncate text-fg-4">{g.title}</span>
          {g.price == null ? (
            <span className="flex-none font-medium text-warn">Unpriced</span>
          ) : (
            <span className="flex-none tabular-nums text-fg-3">
              {g.quantity > 1 ? `${g.quantity} × ` : ""}
              {formatCurrency(g.price)}
              {g.quantity > 1 && ` = ${formatCurrency(g.price * g.quantity)}`}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** The header's right side: the lock pill (when pricing is locked) and the `Show group pricing` toggle. */
function HeaderActions({ locked, hasGroups, open, onToggle }: { locked: boolean; hasGroups: boolean; open: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-center gap-3">
      {locked && (
        <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-caption text-ink-2">
          <Lock className="h-3 w-3" aria-hidden /> Pricing locked
        </span>
      )}
      {hasGroups && (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex items-center gap-1 text-caption text-fg-4 transition-colors hover:text-fg-3"
        >
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          Show group pricing
        </button>
      )}
    </div>
  );
}

/** The two quiet notes under the heading: groups priced, and draft sub-hire orders carrying no cost yet. */
function Notes({ priced, total, draftSubHires }: { priced?: number; total?: number; draftSubHires: number }) {
  const unpriced = total != null && priced != null ? total - priced : 0;
  const showGroups = total != null && total > 0;
  if (!showGroups && draftSubHires === 0) return null;
  return (
    <div className="space-y-0.5">
      {showGroups && (
        <p className={cn("text-caption tabular-nums", unpriced > 0 ? "text-warn" : "text-fg-4")}>
          {priced} of {total} groups priced
          {unpriced > 0 ? ` · ${unpriced} unpriced ${unpriced === 1 ? "group counts" : "groups count"} as $0` : ""}
        </p>
      )}
      {draftSubHires > 0 && <p className="text-caption text-fg-4">Draft sub-hire orders book revenue but no cost until confirmed.</p>}
    </div>
  );
}

/** `GST 10%` (or `no GST` at 0%): the rate the totals above were taxed at. */
function gstText(taxRate: number | null): string | null {
  if (taxRate == null) return null;
  return Number(taxRate) === 0 ? "no GST" : `GST ${Number(taxRate)}%`;
}

/**
 * The Finance tab's Financials card (spec §8b): Revenue and Costs in two
 * columns with ONE margin, ex GST. Invoiced / paid figures live in the
 * position tiles above (derived once, never repeated here). The cost column and
 * the margin render by PRESENCE: the server leaves the job-cost totals out for a
 * caller without job cost, and absent and null are the SAME here (a
 * reconstructed project maps absent to null).
 */
export function FinancialSummary({
  equipmentRevenue,
  saleRevenue,
  saleCostTotal,
  serviceChargeTotal,
  serviceCostTotal,
  labourCostTotal,
  subHireCostTotal,
  maintenance = null,
  subtotal,
  discountPercent,
  discountAmount,
  taxRate,
  taxAmount,
  total,
  margin,
  pricedGroupCount,
  totalGroupCount,
  groupBreakdown = [],
  subHeading,
  pricingLocked = false,
  draftSubHireCount = 0,
}: FinancialSummaryProps) {
  const [groupsOpen, setGroupsOpen] = useState(false);
  const totalVal = total != null ? Number(total) : 0;
  const marginVal = margin != null ? Number(margin) : 0;
  // The margin's base is revenue EX GST (the same base as the tile): total less tax.
  const revenueExGst = totalVal - (taxAmount != null ? Number(taxAmount) : 0);
  const costsShown = margin != null && serviceCostTotal != null && labourCostTotal != null;
  const gst = gstText(taxRate);

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between gap-3">
          <div className="t-overline text-fg-3">Financials</div>
          <HeaderActions locked={pricingLocked} hasGroups={groupBreakdown.length > 0} open={groupsOpen} onToggle={() => setGroupsOpen((v) => !v)} />
        </div>
        {subHeading || gst ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2">
            {subHeading}
            {gst && <span className="text-caption text-muted">{subHeading ? "· " : ""}{gst}</span>}
          </div>
        ) : null}
      </div>

      <Notes priced={pricedGroupCount} total={totalGroupCount} draftSubHires={costsShown ? draftSubHireCount : 0} />

      {groupsOpen && groupBreakdown.length > 0 && <GroupPricingList items={groupBreakdown} />}

      <div className="h-px bg-border" />

      <div className={cn("grid gap-6", costsShown && "sm:grid-cols-2")}>
        <RevenueColumn
          equipment={equipmentRevenue != null ? Number(equipmentRevenue) : 0}
          sale={saleRevenue != null ? Number(saleRevenue) : 0}
          service={serviceChargeTotal != null ? Number(serviceChargeTotal) : 0}
          subtotal={subtotal}
          discountPercent={discountPercent}
          discountAmount={discountAmount}
          taxRate={taxRate}
          taxAmount={taxAmount}
          total={totalVal}
        />
        {costsShown && (
          <CostsColumn
            service={Number(serviceCostTotal)}
            labour={Number(labourCostTotal)}
            subHire={subHireCostTotal != null ? Number(subHireCostTotal) : 0}
            sale={saleCostTotal != null ? Number(saleCostTotal) : 0}
            maintenance={maintenance}
            margin={marginVal}
            revenueExGst={revenueExGst}
          />
        )}
      </div>
    </div>
  );
}
