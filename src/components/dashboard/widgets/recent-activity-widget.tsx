"use client";
// Home's Recent activity (UX mockup fidelity H6): every item a full-width
// hairline row-link with bold names, a dot-word status and a sub line; the
// columns follow the WIDGET width (1 / 2 / 3), not the viewport.

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { useNativeActivity } from "@/hooks/use-native-dashboard";
import { StaggerList, StaggerItem } from "@/components/ui/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusWord } from "@/components/ui/status-word";
import { WidgetCount, useWidgetColumns } from "@/components/dashboard/widget-chrome";
import { activityColumns, hasTopRule } from "@/lib/dashboard-widget-layout";
import { getStatusIntent } from "@/lib/status-colors";
import { cn, focusRing } from "@/lib/utils";

interface TimelineItem {
  key: string;
  type: "scan" | "test" | "maintenance";
  time: Date;
  data: Record<string, unknown>;
}

function buildActivityTimeline(activity: Record<string, unknown> | undefined): TimelineItem[] {
  if (!activity) return [];
  const logs = activity.logs as Record<string, unknown>[] | undefined;
  const testRecords = activity.testRecords as Record<string, unknown>[] | undefined;
  const maintRecords = activity.maintenanceRecords as Record<string, unknown>[] | undefined;
  const items: TimelineItem[] = [];
  for (const log of logs || []) items.push({ key: `scan-${log.id}`, type: "scan", time: new Date(log.scannedAt as string), data: log });
  for (const rec of testRecords || []) items.push({ key: `test-${rec.id}`, type: "test", time: new Date(rec.testDate as string), data: rec });
  for (const mr of maintRecords || []) items.push({ key: `maint-${mr.id}`, type: "maintenance", time: new Date(mr.updatedAt as string), data: mr });
  items.sort((a, b) => b.time.getTime() - a.time.getTime());
  return items.slice(0, 9);
}

const MAINT_LABEL: Record<string, string> = { SCHEDULED: "Scheduled", IN_PROGRESS: "In progress", COMPLETED: "Completed", CANCELLED: "Cancelled" };

interface RowParts {
  href: string;
  title: React.ReactNode;
  sub: string;
}

type Rec = Record<string, unknown>;

/** A scan opens its job, else its asset. */
function scanHref(project: Rec | null, asset: Rec | null): string {
  if (project) return `/projects/${project.id}`;
  return asset ? `/assets/registry/${asset.id}` : "/dashboard";
}

function scanParts(log: Rec, ago: string): RowParts {
  const asset = log.asset as Rec | null;
  const bulkAsset = log.bulkAsset as Rec | null;
  const project = log.project as Rec | null;
  const user = log.scannedBy as Rec | null;
  const model = (asset ?? bulkAsset)?.model as Rec | undefined;
  const isCheckOut = log.action === "CHECK_OUT";
  return {
    href: scanHref(project, asset),
    title: (
      <>
        <b>{(model?.name as string) || "Asset"}</b> {isCheckOut ? "deployed to" : "returned from"}{" "}
        {project ? <b>{project.name as string}</b> : "unknown job"}
      </>
    ),
    sub: `${(user?.name as string) || "Unknown"} · ${ago}`,
  };
}

function testParts(rec: Rec, ago: string): RowParts {
  const ttAsset = rec.testTagAsset as Rec | null;
  const tester = rec.testedBy as Rec | null;
  const result = rec.result as string;
  return {
    href: ttAsset?.id ? `/test-and-tag/${ttAsset.id}` : "/test-and-tag",
    title: (
      <>
        <b>{(ttAsset?.description as string) || (ttAsset?.testTagId as string) || "Item"}</b> tested &mdash;{" "}
        <StatusWord status={{ label: result, intent: getStatusIntent("maintenanceResult", result) }} className="font-semibold" />
      </>
    ),
    sub: `${(tester?.name as string) || "Unknown"} · ${ago}`,
  };
}

function maintParts(mr: Rec, ago: string): RowParts {
  const mrAssets = (mr.assets as Record<string, unknown>[]) || [];
  const firstAsset = mrAssets[0]?.asset as Record<string, unknown> | undefined;
  const firstModel = firstAsset?.model as Record<string, unknown> | undefined;
  const reporter = mr.reportedBy as Record<string, unknown> | null;
  const status = mr.status as string;
  const what = firstModel ? `${firstAsset?.assetTag as string} ${firstModel.name as string}${mrAssets.length > 1 ? ` + ${mrAssets.length - 1} more` : ""}` : "";
  return {
    href: `/maintenance/${mr.id}`,
    title: (
      <>
        <b>{mr.title as string}</b> &mdash;{" "}
        <StatusWord status={{ label: MAINT_LABEL[status] || status, intent: getStatusIntent("maintenance", status) }} className="font-semibold" />
      </>
    ),
    sub: [what, (reporter?.name as string) || "Unknown", ago].filter(Boolean).join(" · "),
  };
}

function rowParts(item: TimelineItem): RowParts {
  const ago = formatDistanceToNow(item.time, { addSuffix: true });
  if (item.type === "scan") return scanParts(item.data, ago);
  if (item.type === "test") return testParts(item.data, ago);
  return maintParts(item.data, ago);
}

function ActivityRow({ item, rule }: { item: TimelineItem; rule: boolean }) {
  const { href, title, sub } = rowParts(item);
  return (
    <Link
      href={href}
      className={cn("group block min-h-[52px] py-2.5 text-ink", rule && "border-t border-line", focusRing)}
    >
      <span className="block text-[13.5px] leading-snug text-ink-2 group-hover:[&_b]:underline [&_b]:font-semibold [&_b]:text-ink">{title}</span>
      <span className="mt-px block truncate text-[12.5px] text-muted">{sub}</span>
    </Link>
  );
}

const COLS_CLASS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3" } as const;

export function RecentActivityWidget({ orgId }: { orgId: string | undefined }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activity = useNativeActivity(orgId) as any;
  const activityItems = buildActivityTimeline(activity);
  const columns = activityColumns(useWidgetColumns());

  return (
    <div className="h-full">
      {!activity ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : activityItems.length === 0 ? (
        <p className="py-3 text-[13.5px] text-muted">
          <span className="font-semibold text-ink">Quiet so far.</span> Scan some gear and it&rsquo;ll show up here.
        </p>
      ) : (
        <>
          <WidgetCount>scans, tests, maintenance</WidgetCount>
          <StaggerList className={cn("grid gap-x-8", COLS_CLASS[columns])}>
            {activityItems.map((item, i) => (
              <StaggerItem key={item.key}>
                <ActivityRow item={item} rule={hasTopRule(i, columns)} />
              </StaggerItem>
            ))}
          </StaggerList>
        </>
      )}
    </div>
  );
}
