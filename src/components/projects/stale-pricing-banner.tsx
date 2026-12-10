"use client";

/**
 * Stale-price banner (#943) — the project detail page's affordance for the
 * "rental-date edit never silently reprices anything" rule. When a rental-date
 * change leaves auto-priced lines' stored `priceBreakdown` out of sync with
 * what the CURRENT dates would derive, `projectPricingStaleness` reports a
 * non-zero count and this banner appears with an explicit "Recalculate"
 * button. Nothing recomputes on its own — recalcAutoPricedLinesNative only
 * ever runs from this click. Renders nothing when nothing is stale (zero
 * noise on a clean project — mirrors ProjectConflictsBanner's shape).
 */

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useProjectPricingStaleness, useRecalcAutoPricedLines, type PricingStaleness } from "@/hooks/use-billing-summary";
import { billingSummaryLabel } from "@/lib/billing-derivation";
import { showError } from "@/lib/show-error";

interface StalePricingBannerProps {
  projectId: string;
  orgId: string | undefined;
}

/**
 * Says what happened in the job's own words: `2 lines are priced for 1 day, but this job is 2 days.` A job priced
 * before it had dates was priced for 1 day, so "old dates" was often untrue; a hand-typed price is never counted.
 */
export function stalePricingSentence(s: PricingStaleness): string {
  const lines = `${s.staleLineCount} line${s.staleLineCount === 1 ? " is" : "s are"}`;
  const job = s.jobLength ? billingSummaryLabel(s.jobLength) : null;
  if (s.pricedLength && job) return `${lines} priced for ${billingSummaryLabel(s.pricedLength)}, but this job is ${job}.`;
  return job ? `${lines} priced for a different length than this job's ${job}.` : `${lines} priced for different dates.`;
}

export function StalePricingBanner({ projectId, orgId }: StalePricingBannerProps) {
  const [recalculating, setRecalculating] = useState(false);
  const staleness = useProjectPricingStaleness(projectId, orgId);
  const { recalc } = useRecalcAutoPricedLines(orgId);

  if (staleness.staleLineCount === 0) return null;
  const job = staleness.jobLength ? billingSummaryLabel(staleness.jobLength) : null;

  const handleRecalculate = async () => {
    setRecalculating(true);
    try {
      const { linesUpdated } = await recalc(projectId);
      toast.success(`Repriced ${linesUpdated} line${linesUpdated === 1 ? "" : "s"}${job ? ` for ${job}` : ""}`);
    } catch (e) {
      showError(e);
    } finally {
      setRecalculating(false);
    }
  };

  // One look with the quote-drift notice: a warn left rule, the sentence, one quiet verb.
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border-l-[3px] border-l-warn bg-warn-soft px-3 py-2 text-sm text-warn">
      <span className="min-w-0">{stalePricingSentence(staleness)}</span>
      <Button variant="line" size="sm" className="shrink-0" loading={recalculating} onClick={handleRecalculate}>
        {job ? `Reprice for ${job}` : "Reprice"}
      </Button>
    </div>
  );
}
