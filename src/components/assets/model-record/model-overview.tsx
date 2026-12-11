"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useFormatters } from "@/components/providers/format-provider";
import { MediaThumbnail } from "@/components/media/media-thumbnail";
import { StatusWord } from "@/components/ui/status-word";
import { CardDetail, CardHeadline, CardLabel, CardStack, CardTextButton, CardTextLink, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import { ChecksCard, type CheckRowData } from "@/components/ui/record-cards/checks";
import { DetailCard, FactCard, FactGrid } from "@/components/ui/record-cards/facts";
import { useModelRoi } from "@/hooks/use-roi";
import { useStableNow } from "@/hooks/use-stable-now";
import { resolveModelPhotoUrl } from "@/lib/media-utils";
import { defaultRoiWindow } from "@/lib/roi";
import { freeStripSummary, freeStripVaries, isLowDay, modelHealth, stockLead, stockLine, type ModelAssetExtra, type ModelStock, type ModelTabKey } from "@/lib/model-record";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel } from "@/lib/formatters";
import { OUT_LABEL } from "@/lib/vocabulary";
import { cn } from "@/lib/utils";
import { AccessoriesBlock, RecentBlock, complianceRows, modelRows, technicalRows, useModelValue } from "./model-facts";
import { useModelBookings, useModelFailures, useModelFree, type ModelDetail, type ModelFree } from "./use-model-record";

interface OverviewProps {
  model: ModelDetail;
  orgId: string | undefined;
  stock: ModelStock;
  extras: Record<string, ModelAssetExtra>;
  openTab: (tab: ModelTabKey) => void;
  onEdit?: () => void;
  onChanged: () => void;
}

const SEVERITY = { error: "blocking", warning: "warning" } as const;

/**
 * What needs a look first (`modelHealth`: units in service, test & tag overdue, a check that fails often) on the kit's
 * checks card; each row opens the place that owns its fix. Nothing to sort = no card (the stock line says the rest).
 */
function Health({ rows, openTab }: { rows: ReturnType<typeof modelHealth>; openTab: (t: ModelTabKey) => void }) {
  const router = useRouter();
  if (rows.length === 0) return null;
  const data: CheckRowData[] = rows.map((r) => ({
    id: r.key,
    severity: SEVERITY[r.tone],
    title: r.text,
    actionLabel: r.action.label,
    onAction: r.action.href ? () => router.push(r.action.href!) : r.action.tab ? () => openTab(r.action.tab!) : undefined,
  }));
  return <ChecksCard label="Health" title="Needs a look" rows={data} />;
}

/** Earning: the last 12 months from the ROI read. */
function EarningFact({ model, stock, openTab }: Pick<OverviewProps, "model" | "stock" | "openTab">) {
  const { formatCurrency } = useFormatters();
  const window = useMemo(() => defaultRoiWindow("earned"), []);
  const { data } = useModelRoi(model.id, { scope: "earned", from: window?.from, to: window?.to });
  const perUnit = data && stock.owned > 0 && data.revenuePerUnit != null ? ` · ${formatCurrency(data.revenuePerUnit, { cents: "whenNeeded" })} per unit` : "";
  return (
    <FactCard
      label="Earning"
      value={data ? <span className="t-mono">{formatCurrency(data.revenue, { cents: "whenNeeded" })}</span> : "…"}
      missing={!data}
      sub={data ? `${data.projects.length} ${data.projects.length === 1 ? "job" : "jobs"} · last 12 months${perUnit}` : undefined}
      link={<CardTextButton onClick={() => openTab("roi")}>ROI ›</CardTextButton>}
    />
  );
}

/** Value: replacement first, then the monthly rate (`useModelValue`, the rail's words). */
function ValueFact({ model, onEdit }: Pick<OverviewProps, "model" | "onEdit">) {
  const value = useModelValue(model);
  return (
    <FactCard
      label="Value"
      value={value.replacement ? <><span className="t-mono">{value.replacement}</span> to replace</> : "No value yet"}
      missing={!value.replacement}
      sub={value.monthly ? <>Monthly rate <span className="t-mono">{value.monthly}</span></> : undefined}
      link={onEdit ? <CardTextButton onClick={onEdit}>Edit model</CardTextButton> : undefined}
    />
  );
}

/** Reliability: the check that fails most (red from 25%), the next two under it. */
function ReliabilityFact({ model, orgId, openTab }: Pick<OverviewProps, "model" | "orgId" | "openTab">) {
  const { failures } = useModelFailures(orgId, model.id);
  const [worst, ...rest] = failures.slice(0, 3);
  return (
    <FactCard
      label="Reliability"
      value={worst ? <>{worst.label} fails <span className={cn("t-mono", worst.pct >= 25 && "text-t-out")}>{worst.pct}%</span></> : "No check data yet"}
      missing={!worst}
      sub={rest.length ? rest.map((f) => `${f.label} ${f.pct}%`).join(" · ") : undefined}
      link={<CardTextButton onClick={() => openTab("checks")}>Checks ›</CardTextButton>}
    />
  );
}

const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/**
 * `Free units · next 14 days`: one cell per day from tomorrow, the free count the Schedule's Gear view
 * shows (`scheduleBoard.modelFree`); low days (half the fleet or fewer) in the warn colour, a day that
 * could not be read prints a dash, never a number.
 */
function FreeStrip({ free, owned, freeToday }: { free: ModelFree | undefined; owned: number; freeToday: number }) {
  const { formatWeekdayDayMonth } = useFormatters();
  // Fourteen days of the same number only repeat the stock line's `4 free`: show the strip only when it varies.
  if (!free || !freeStripVaries(free.cells.slice(1), freeToday)) return null;
  const days = free.cells.slice(1).map((cell, i) => ({ cell, day: free.dayStarts[i + 1] }));
  return (
    <div className="border-t border-line px-4 py-2.5 md:px-5">
      <p className="mb-1 text-caption text-muted">Free units · next {days.length} days</p>
      <div className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-0.5" role="list" aria-label="Free units per day">
        {days.map(({ cell, day }) => (
          <div
            key={day}
            role="listitem"
            title={`${formatWeekdayDayMonth(new Date(day))} · ${cell.unknown ? "not checked" : `${cell.free} free`}`}
            className={cn("border-t border-line-2 py-1 text-center t-mono text-caption", isLowDay(cell, owned) ? "text-warn" : "text-ink")}
          >
            <i className="mb-0.5 block text-[10.5px] not-italic text-faint">{DOW[new Date(day).getUTCDay()]} {new Date(day).getUTCDate()}</i>
            {cell.unknown ? "—" : cell.free}
          </div>
        ))}
      </div>
    </div>
  );
}

function Booked({ model, orgId, free, freeToday }: { model: ModelDetail; orgId: string | undefined; free: ModelFree | undefined; freeToday: number }) {
  const now = useStableNow();
  const { formatDateDayMonth } = useFormatters();
  const { data } = useModelBookings(orgId, model.id, now, 30);
  const rows = data?.bookings ?? [];
  return (
    <RecordCard flush aria-label="Booked">
      <div className="flex items-baseline justify-between gap-3 px-4 py-3 md:px-5">
        <CardTitle>Booked <span className="font-normal text-muted tabular-nums">{rows.length}</span></CardTitle>
        <CardTextLink href="/availability">Schedule ›</CardTextLink>
      </div>
      <FreeStrip free={free} owned={free?.owned ?? 0} freeToday={freeToday} />
      {rows.length === 0 ? <p className="border-t border-line px-4 py-2.5 text-table-cell text-muted md:px-5">Not booked in the next 30 days.</p> : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.slice(0, 6).map((b) => (
            <li key={b.id}>
              <Link href={`/projects/${b.projectId}`} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-ui-text hover:bg-elev md:px-5">
                <span className="t-mono min-w-14 shrink-0 whitespace-nowrap text-muted">{b.projectNumber}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{b.projectName}</span>
                  <span className="block truncate text-caption text-muted">{b.rentalStartDate ? formatDateDayMonth(b.rentalStartDate) : "—"}{b.rentalEndDate && b.rentalEndDate !== b.rentalStartDate ? ` – ${formatDateDayMonth(b.rentalEndDate)}` : ""}</span>
                </span>
                <span className="t-mono text-caption text-muted">×{b.quantity}</span>
                <StatusWord status={{ label: b.projectStatus === "CHECKED_OUT" ? OUT_LABEL : formatLabel(b.projectStatus), intent: getStatusIntent("project", b.projectStatus) }} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </RecordCard>
  );
}

/** One line on how free stock moves over the strip's days; nothing when it doesn't move (the stock line says it). */
function StripSummary({ free, freeToday }: { free: ModelFree | undefined; freeToday: number }) {
  const summary = free ? freeStripSummary(free.cells.slice(1), freeToday) : null;
  return summary ? <CardDetail>{summary}</CardDetail> : null;
}

/** The lead card: the stock line in one sentence, who holds what, how free stock moves; the photo beside it. */
function StockCard({ model, stock, free, openTab }: { model: ModelDetail; stock: ModelStock; free: ModelFree | undefined; openTab: (t: ModelTabKey) => void }) {
  const photo = resolveModelPhotoUrl(model, false);
  return (
    <RecordCard tone="lead" aria-label="Stock" className="flex gap-4">
      <div className="shrink-0 max-sm:hidden">
        <MediaThumbnail url={photo} alt={model.name} size={96} className="rounded-[var(--r)]" />
        <CardTextButton className="mt-1" onClick={() => openTab("photos")}>All photos ›</CardTextButton>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <CardLabel>Stock</CardLabel>
        <CardHeadline>{stockLine(stock, OUT_LABEL)}</CardHeadline>
        <CardDetail>{stockLead(stock, free?.heldFor)}</CardDetail>
        <StripSummary free={free} freeToday={stock.free} />
      </div>
    </RecordCard>
  );
}

/**
 * Overview on the record-card kit (record cards, 2026-12-11; §9e): the Stock card (the stock line, who holds what),
 * what needs a look first (checks card), Earning · Value · Reliability as fact cards, what is Booked, the
 * Accessories, Model · Technical · Compliance, the description and Recent. No table and no rail: nothing here shows
 * twice.
 */
export function ModelOverview({ model, orgId, stock, extras, openTab, onEdit, onChanged }: OverviewProps) {
  const now = useStableNow();
  const { failures } = useModelFailures(orgId, model.id);
  // Every row the rule finds: the checks card shows three, then `and n more`.
  const health = modelHealth(model.assets, extras, failures, now, Number.POSITIVE_INFINITY);
  const { data: free } = useModelFree(orgId, model.id, now);
  return (
    <CardStack className="max-w-[1080px]">
      <StockCard model={model} stock={stock} free={free} openTab={openTab} />
      <Health rows={health} openTab={openTab} />
      <FactGrid columns={3} label="Facts">
        <EarningFact model={model} stock={stock} openTab={openTab} />
        <ValueFact model={model} onEdit={onEdit} />
        <ReliabilityFact model={model} orgId={orgId} openTab={openTab} />
      </FactGrid>
      <Booked model={model} orgId={orgId} free={free} freeToday={stock.free} />
      <AccessoriesBlock card model={model} onChanged={onChanged} />
      <div className="grid gap-3 md:grid-cols-3 md:gap-4">
        <DetailCard title="Model" rows={modelRows(model)} />
        <DetailCard title="Technical" rows={technicalRows(model)} />
        <DetailCard title="Compliance" rows={complianceRows(model)} />
      </div>
      {model.description ? (
        <RecordCard aria-label="Description" className="flex flex-col gap-2">
          <CardTitle>Description</CardTitle>
          <p className="max-w-3xl whitespace-pre-wrap text-table-cell text-ink-2">{model.description}</p>
        </RecordCard>
      ) : null}
      <RecentBlock card modelId={model.id} />
    </CardStack>
  );
}
