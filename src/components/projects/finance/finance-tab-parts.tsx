"use client";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { useProjectOperationalCosts } from "@/hooks/use-project-operational-costs";
import { useProjectPricingLock } from "@/hooks/use-project-lock";
import { useCanDo } from "@/lib/use-permissions";
import { api } from "../../../../convex/_generated/api";
import { FinancialSummary } from "@/components/projects/financial-summary";
import { BillingSummaryRow } from "@/components/projects/billing-summary-row";
import { ProjectQuoteRail, ASSIGN_CLIENT_FOR_QUOTES_MESSAGE, type QuoteRailVersionContext } from "@/components/projects/project-quote-rail";
import { ProjectInvoiceLedger } from "@/components/projects/finance/project-invoice-ledger";
import { useProjectVersion } from "@/components/projects/project-version-context";
import { formatCurrency } from "@/lib/formatters";
import { ChevronRight } from "lucide-react";

/**
 * The Finance tab's pieces (UX Phase 10, spec §8b), composed by
 * `FinanceTabSlot` in `job-tab-slots.tsx`. Split out so each stays small.
 */

/**
 * ONE list of the job's client documents (the Ledger layout, 2026-12-10), replacing the
 * Quotes / Invoices words-switch: invoices first once there are any (they are what is
 * live), otherwise the quote the client holds, with earlier revisions folded. The rows are
 * the SAME `ProjectInvoiceLedger` and `ProjectQuoteRail` the Overview tab's manager
 * dialogs embed (R-3.1), in their `inLedger` mode: the money line above owns the next
 * verb, so neither draws a header that repeats it. The invoice list is project-level,
 * never per-version (invoices are lineage-labelled), so it stays live while a version
 * is being viewed.
 */
export function FinanceDocuments({
  projectId,
  projectNumber,
  clientId,
  projectStatus,
  subtotal,
  taxAmount,
  total,
}: {
  projectId: string;
  projectNumber: string;
  clientId: string | null | undefined;
  projectStatus: string | null | undefined;
  subtotal: number | null;
  taxAmount: number | null;
  total: number | null;
}) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const invoices = useAuthedQuery(api.invoices.listForProject, orgId ? { orgId, projectId } : "skip");
  const { versions, isViewingVersion, viewingVersion } = useProjectVersion();
  const versionContext: QuoteRailVersionContext = {
    versions: versions.map((v) => ({ id: v.id, number: v.number, label: v.label })),
    viewing: isViewingVersion && viewingVersion ? { id: viewingVersion.id, number: viewingVersion.number, label: viewingVersion.label } : null,
  };
  const quoteRows = clientId ? (
    <ProjectQuoteRail
      projectId={projectId}
      orgId={orgId}
      projectNumber={projectNumber}
      clientId={clientId}
      projectStatus={projectStatus}
      subtotal={subtotal}
      taxAmount={taxAmount}
      total={total}
      invoices={invoices}
      versionContext={versionContext}
      inLedger
    />
  ) : (
    <p className="t-micro text-faint">{ASSIGN_CLIENT_FOR_QUOTES_MESSAGE}</p>
  );
  const invoiceRows = <ProjectInvoiceLedger projectId={projectId} orgId={orgId} clientId={clientId} projectStatus={projectStatus} total={total} inLedger />;
  const invoicesFirst = (invoices?.length ?? 0) > 0;
  return (
    <section aria-labelledby="finance-documents" className="space-y-3">
      <h2 id="finance-documents" className="font-display text-section-header font-bold text-ink">
        Documents
      </h2>
      <div className="space-y-4">
        {invoicesFirst ? invoiceRows : quoteRows}
        {invoicesFirst ? quoteRows : invoiceRows}
      </div>
    </section>
  );
}

/**
 * The breakdown and margin, folded under `What makes up $X` (closed by default): the
 * money line already says the total once, so the columns are there for whoever needs
 * them, never a second headline.
 */
export function FinanceBreakdown({ total, taxAmount, children }: { total: number | null; taxAmount: number | null; children: React.ReactNode }) {
  const parts = total != null && taxAmount != null ? `${formatCurrency(total - taxAmount)} + GST ${formatCurrency(taxAmount)}` : null;
  return (
    <details className="group rounded-[var(--radius)] border border-line bg-paper-2">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 max-md:px-4 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 text-ui-text font-semibold text-ink">
          <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden="true" />
          {total != null ? `What makes up ${formatCurrency(total)}` : "Breakdown"}
        </span>
        {parts ? <span className="text-caption tabular-nums text-ink-2">{parts}</span> : null}
      </summary>
      <div className="space-y-4 border-t border-line px-5 py-4 max-md:px-4">{children}</div>
    </details>
  );
}

type SummaryProps = Omit<React.ComponentProps<typeof FinancialSummary>, "margin" | "maintenance" | "subHeading">;

/** The sub-hired slice of equipment revenue, or undefined when it should not print (none, or no job-cost read). */
function subHireOf(pnl: { subHireRevenue: number } | null): number | undefined {
  return pnl && pnl.subHireRevenue > 0 ? pnl.subHireRevenue : undefined;
}

/**
 * Financials card: Revenue and Costs in two columns with ONE margin, ex GST.
 * The operational P&L (net margin, maintenance) is read ONLY when the project
 * carries a margin: the server leaves job cost out for a caller without it, so
 * `margin == null` means ABSENT and nothing here asks for, or prints, a cost.
 * A zero-filled `operationalCosts` shape (what such a caller would get) is
 * therefore never rendered as real.
 */
export function FinancialsCard({
  projectId,
  orgId,
  margin,
  billing,
  ...summary
}: SummaryProps & {
  projectId: string;
  orgId: string | undefined;
  margin: number | null;
  billing: Pick<React.ComponentProps<typeof BillingSummaryRow>, "rentalStartDate" | "rentalEndDate" | "billingWeeksOverride" | "billingDaysOverride">;
}) {
  const { data: pnl } = useProjectOperationalCosts(margin != null ? projectId : "");
  const pnlLoaded = margin != null && pnl != null && pnl.total > 0;
  const lock = useProjectPricingLock(projectId, orgId);
  // Draft sub-hire orders book revenue but no cost until confirmed: a job-cost note, so only
  // read for a caller who sees the costs (and may read sub-hires).
  const canSubHire = useCanDo("subHire", "read");
  const orders = useAuthedQuery(api.subHires.listByProject, margin != null && canSubHire && orgId ? { projectId, orgId } : "skip") as
    | { status?: string }[]
    | undefined;
  const draftSubHireCount = (orders ?? []).filter((o) => o.status === "DRAFT").length;
  return (
    <FinancialSummary
      {...summary}
      // Absent below the job-cost line (that P&L read is all-zero then): Equipment keeps the whole figure.
      subHireRevenue={subHireOf(pnlLoaded ? pnl : null)}
      pricingLocked={lock.pricingLocked}
      draftSubHireCount={draftSubHireCount}
      // ONE margin: the project's (the tile's), ex GST. The P&L only supplies the
      // maintenance and labour-revenue memo lines; its own net margin is never shown.
      margin={margin}
      maintenance={
        pnlLoaded
          ? {
              total: pnl.maintenanceCostTotal,
              count: pnl.counts.maintenanceRecords,
              href: `/maintenance?projectId=${encodeURIComponent(projectId)}`,
              labourRevenue: pnl.labourServiceRevenue,
            }
          : null
      }
      subHeading={<BillingSummaryRow projectId={projectId} orgId={orgId} {...billing} />}
    />
  );
}
