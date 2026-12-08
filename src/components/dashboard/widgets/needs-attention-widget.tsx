"use client";

import Link from "next/link";
import {
  useNativeDashboardStats,
  useNativeSubHireStats,
  useNativeBlocking,
  useNativePendingCrewOffers,
  useNativeOverbookingCounts,
  useNativeOrgFinanceCounts,
} from "@/hooks/use-native-dashboard";
import { useCurrentRole } from "@/lib/use-permissions";
import { useFormatters } from "@/components/providers/format-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusWord } from "@/components/ui/status-word";
import { WidgetCount, useBoardHas, useWidgetColumns } from "@/components/dashboard/widget-chrome";
import { needsAttentionColumns } from "@/lib/dashboard-widget-layout";
import { buildNeedsAttentionLines, type NeedsAttentionLine, type NeedsAttentionTone } from "@/lib/needs-attention";
import { canOpenLink } from "@/lib/dashboard-links";
import { canReadResource } from "@/lib/permission-reach";
import type { ColorIntent } from "@/lib/status-colors";
import type { Resource } from "@/lib/permissions";
import { cn, focusRing } from "@/lib/utils";

const TONE_INTENT: Record<NeedsAttentionTone, ColorIntent> = { error: "error", warning: "warning", info: "neutral" };

type Permissions = ReturnType<typeof useCurrentRole>["permissions"];

/**
 * The org id for a query only when the role may READ every resource it feeds
 * (`canReadResource`: the `read` action, not any action); otherwise the query is
 * skipped. Opening the line's target is a separate check (`canOpenLink`).
 */
function gated(orgId: string | undefined, permissions: Permissions, ...resources: Resource[]): string | undefined {
  return resources.every((r) => canReadResource(permissions, r)) ? orgId : undefined;
}

/**
 * Each line's read, skipped (and the line absent) when the role can't read what
 * it counts (UX Phase 11, §6c.2). `useAuthedQuery` does not catch errors, so
 * hiding a line is not enough: the query must not run.
 */
function useNeedsAttentionSources(orgId: string | undefined) {
  const { permissions, isLoading: roleLoading } = useCurrentRole();
  const projectOrg = gated(orgId, permissions, "project");
  const stats = useNativeDashboardStats(projectOrg);
  // Counted under subHire, opened on Suppliers: the read runs only when both are open.
  const subHireStats = useNativeSubHireStats(gated(orgId, permissions, "subHire", "supplier"));
  const subHireOverdue = subHireStats?.overdueReturns;
  const overbookings = useNativeOverbookingCounts(projectOrg);
  const finance = useNativeOrgFinanceCounts(gated(orgId, permissions, "invoice"));
  const blockers = useNativeBlocking(projectOrg) as { projectId: string; projectNumber?: string; projectName?: string }[] | undefined;
  const crewOffers = useNativePendingCrewOffers(gated(orgId, permissions, "project", "crew"));
  const canMaintenance = gated(orgId, permissions, "maintenance") !== undefined;
  return {
    permissions,
    loading: roleLoading || stats.isLoading,
    stats: stats.data,
    maintenance: canMaintenance ? stats.data : undefined,
    subHireOverdue,
    subHireFirst: subHireStats?.firstOverdue,
    overbookings,
    // null = the server says this role can't read invoices: no line, never a crash.
    finance: finance ?? undefined,
    blockers,
    crewOffers,
  };
}

function LineRow({ line }: { line: NeedsAttentionLine }) {
  return (
    <Link
      href={line.link.href}
      title={line.link.tip}
      className={cn("group flex min-h-11 items-center gap-x-2.5 py-1 text-[13.5px] text-ink", focusRing)}
    >
      {/* The words take what is left and wrap; the detail stays whole on the right (prototype `.na`). */}
      <span className="min-w-0 flex-1 group-hover:underline">
        <StatusWord
          status={{ label: line.count, intent: TONE_INTENT[line.tone] }}
          className="font-mono text-[13.5px] font-semibold"
        />{" "}
        {line.text}
      </span>
      {line.detail && <span className="shrink-0 whitespace-nowrap font-mono text-[12.5px] text-muted">{line.detail}</span>}
    </Link>
  );
}

/** Home's Needs attention (§6c.2): dot-word lines with a mono count, each deep-linked. */
export function NeedsAttentionWidget({ orgId }: { orgId: string | undefined }) {
  const { loading, permissions, ...sources } = useNeedsAttentionSources(orgId);
  const { formatCurrency } = useFormatters();
  const overdueTileOnBoard = useBoardHas("statOverdueReturns");
  const twoUp = needsAttentionColumns(useWidgetColumns()) === 2;

  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-6 w-3/4" />
        <Skeleton className="h-6 w-1/2" />
      </div>
    );
  }
  const lines = buildNeedsAttentionLines({
    ...sources,
    overdueTileOnBoard,
    canOpen: (link) => canOpenLink(link, permissions),
    formatMoney: (n) => formatCurrency(n, { cents: false }),
  });
  if (lines.length === 0) {
    return (
      <p className="py-3 text-[13.5px] text-muted">
        <span className="font-semibold text-ink">All clear.</span> No overdue returns, no clashes, nothing waiting on you.
      </p>
    );
  }
  return (
    <>
      <WidgetCount>{lines.length}</WidgetCount>
      {/* Two columns only when the widget is wide enough IN PIXELS for a row to keep its detail on
          its own line: 6 board columns can be ~500px, which squeezed each row to ~250px. A hairline
          sits above every row but those in the first grid row, whichever layout applies. */}
      <div className="@container">
        <div
          className={cn(
            "grid grid-cols-1 gap-x-8 [&>*+*]:border-t [&>*]:border-line",
            twoUp && "@[44rem]:grid-cols-2 @[44rem]:[&>*:nth-child(2)]:border-t-0",
          )}
        >
          {lines.map((l) => (
            <LineRow key={l.key} line={l} />
          ))}
        </div>
      </div>
    </>
  );
}
