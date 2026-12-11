"use client";

import { MoneyLine } from "@/components/projects/finance/money-line";
import { FinanceBreakdown, FinanceDocuments, FinancialsCard } from "@/components/projects/finance/finance-tab-parts";
import { XeroLine } from "@/components/projects/finance/xero-line";
import { VersionNotTrackedNote } from "@/components/projects/version-not-tracked-note";
import { useProjectVersion } from "@/components/projects/project-version-context";

/**
 * The job page's Finance tab body, moved out of
 * `src/app/(app)/projects/[id]/page.tsx` (UX Phase 7) so the page stays small enough
 * for Phases 9 and 10 to merge into. (The Notes body moved to
 * `tasks-notes/notes-section.tsx` when Tasks, Notes and Files merged, UX Phase 10.)
 */

interface FinanceTabSlotProps {
  projectId: string;
  orgId: string | undefined;
  projectNumber: string;
  clientId: string | null | undefined;
  projectStatus: string | null | undefined;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
  rentalStartDate: Date | null;
  rentalEndDate: Date | null;
  billingWeeksOverride: number | null;
  billingDaysOverride: number | null;
  categories: { groups: { title: string; quantity: number; price: unknown }[] }[] | undefined;
  equipmentRevenue: number | null;
  saleRevenue: number | null;
  saleCostTotal: number | null;
  serviceCostTotal: number | null;
  labourCostTotal: number | null;
  subHireCostTotal: number | null;
  discountPercent: number | null;
  discountAmount: number | null;
  taxRate: number | null;
  margin: number | null;
  /** Told when the money line's red next step is on screen (the page quiets the header's `Advance to …`). */
  onPrimaryShown?: (shown: boolean) => void;
}

/**
 * The Finance tab, in the Ledger layout (2026-12-10, replacing UX Phase 10's tiles and
 * Quotes / Invoices switch): the money line (the figure once, `Quoted → Accepted →
 * Invoiced → Paid`, ONE next step, the stale-pricing notice), ONE document list, the
 * breakdown and margin folded under `What makes up $X`, then Xero as one line. Margin,
 * costs and the P&L render by PRESENCE: a caller without job cost gets none of them
 * from the server (`null` = absent).
 */
export function FinanceTabSlot(props: FinanceTabSlotProps) {
  const { isViewingVersion } = useProjectVersion();
  const allGroups = props.categories?.flatMap((c) => c.groups) ?? [];
  const totalGroupCount = allGroups.length;
  const pricedGroupCount = allGroups.filter((g) => g.price != null && Number(g.price) > 0).length;
  // Every group lists: an unpriced one reads `Unpriced` (it counts as $0), never silently absent.
  const groupBreakdown = allGroups.map((g) => ({
    title: g.title,
    quantity: g.quantity,
    price: g.price != null && Number(g.price) > 0 ? Number(g.price) : null,
  }));

  return (
    <div className="space-y-6">
      <MoneyLine
        projectId={props.projectId}
        orgId={props.orgId}
        clientId={props.clientId}
        projectNumber={props.projectNumber}
        projectStatus={props.projectStatus}
        subtotal={props.subtotal}
        total={props.total}
        taxAmount={props.taxAmount}
        readOnly={isViewingVersion}
        onPrimaryShown={props.onPrimaryShown}
      />
      <FinanceDocuments
        projectId={props.projectId}
        projectNumber={props.projectNumber}
        clientId={props.clientId}
        projectStatus={props.projectStatus}
        subtotal={props.subtotal}
        taxAmount={props.taxAmount}
        total={props.total}
      />
      <FinanceBreakdown total={props.total} taxAmount={props.taxAmount}>
      {/* The money breakdown is always the LIVE project's — a viewed version's OWN
          figures aren't computable without recalculating totals against that
          version's line items (`recalcVersionTotals`, a Convex-side job). */}
      {isViewingVersion && <VersionNotTrackedNote what="This financial breakdown" />}
      <FinancialsCard
        projectId={props.projectId}
        orgId={props.orgId}
        billing={{
          rentalStartDate: props.rentalStartDate,
          rentalEndDate: props.rentalEndDate,
          billingWeeksOverride: props.billingWeeksOverride,
          billingDaysOverride: props.billingDaysOverride,
        }}
        equipmentRevenue={props.equipmentRevenue}
        saleRevenue={props.saleRevenue}
        saleCostTotal={props.saleCostTotal}
        serviceChargeTotal={
          props.subtotal != null && props.equipmentRevenue != null
            ? props.subtotal - props.equipmentRevenue - (props.saleRevenue ?? 0)
            : null
        }
        serviceCostTotal={props.serviceCostTotal}
        labourCostTotal={props.labourCostTotal}
        subHireCostTotal={props.subHireCostTotal}
        subtotal={props.subtotal}
        discountPercent={props.discountPercent}
        discountAmount={props.discountAmount}
        taxRate={props.taxRate}
        taxAmount={props.taxAmount}
        total={props.total}
        margin={props.margin}
        pricedGroupCount={pricedGroupCount}
        totalGroupCount={totalGroupCount}
        groupBreakdown={groupBreakdown}
      />
      </FinanceBreakdown>
      <XeroLine projectId={props.projectId} orgId={props.orgId} />
    </div>
  );
}
