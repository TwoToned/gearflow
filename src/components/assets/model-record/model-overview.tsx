"use client";

import { useMemo } from "react";
import Link from "next/link";

import { useFormatters } from "@/components/providers/format-provider";
import { MediaThumbnail } from "@/components/media/media-thumbnail";
import { StatusWord } from "@/components/ui/status-word";
import { Button } from "@/components/ui/button";
import { useModelRoi } from "@/hooks/use-roi";
import { useStableNow } from "@/hooks/use-stable-now";
import { resolveModelPhotoUrl } from "@/lib/media-utils";
import { defaultRoiWindow } from "@/lib/roi";
import { freeStripSummary, freeStripVaries, isLowDay, modelHealth, stockLead, stockLine, type ModelAssetExtra, type ModelStock, type ModelTabKey } from "@/lib/model-record";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel } from "@/lib/formatters";
import { OUT_LABEL } from "@/lib/vocabulary";
import { cn } from "@/lib/utils";
import { AccessoriesBlock, Block, ComplianceBlock, ModelBlock, RecentBlock, TechnicalBlock, ValueBlock, linkBtn, Overline } from "./model-facts";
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

function SecHead({ title, count, right }: { title: string; count?: number; right?: React.ReactNode }) {
  return (
    <div className="mb-1 flex items-baseline gap-2 border-b border-line pb-1">
      <h3 className="text-card-title font-bold text-ink">{title}</h3>
      {count != null ? <span className="text-muted tabular-nums">{count}</span> : null}
      <span className="flex-1" />
      {right}
    </div>
  );
}

function Health({ rows, openTab }: { rows: ReturnType<typeof modelHealth>; openTab: (t: ModelTabKey) => void }) {
  if (rows.length === 0) return null;
  return (
    <ul className="mt-3 divide-y divide-line border-y border-line">
      {rows.map((r) => (
        <li key={r.key} className="flex min-h-11 items-center gap-3 py-1.5">
          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", r.tone === "error" ? "bg-t-out" : "bg-warn")} />
          <span className="min-w-0 flex-1 text-table-cell text-ink">{r.text}</span>
          {r.action.href ? (
            <Button variant="ghost" size="sm" className="text-muted" asChild><Link href={r.action.href}>{r.action.label} ›</Link></Button>
          ) : (
            <Button variant="ghost" size="sm" className="text-muted" onClick={() => r.action.tab && openTab(r.action.tab)}>{r.action.label} ›</Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Earning · Reliability: read from the existing ROI and check-failure reads. Replacement value lives in Value. */
function Earning({ model, orgId, stock, openTab }: Pick<OverviewProps, "model" | "orgId" | "stock" | "openTab">) {
  const { formatCurrency } = useFormatters();
  const window = useMemo(() => defaultRoiWindow("earned"), []);
  const { data } = useModelRoi(model.id, { scope: "earned", from: window?.from, to: window?.to });
  const { failures } = useModelFailures(orgId, model.id);
  const top = failures.slice(0, 3);
  return (
    <>
      <Block title="Earning">
        {data ? (
          <>
            <p><b className="t-mono">{formatCurrency(data.revenue, { cents: false })}</b> <span className="text-muted">· last 12 months</span></p>
            <p className="text-muted">{data.projects.length} {data.projects.length === 1 ? "job" : "jobs"}{stock.owned > 0 && data.revenuePerUnit != null ? <> · <span className="t-mono">{formatCurrency(data.revenuePerUnit, { cents: false })}</span> per unit</> : null}</p>
          </>
        ) : <p className="text-muted">…</p>}
        <button type="button" className={linkBtn} onClick={() => openTab("roi")}>ROI ›</button>
      </Block>
      <Block title="Reliability">
        {top.length ? top.map((f) => (
          <p key={f.id}>{f.label} <b className="t-mono">{f.pct}%</b>{f.pct >= 25 ? <span className="ml-1.5 text-t-out">● high</span> : null}</p>
        )) : <p className="text-muted">No check data yet</p>}
        <button type="button" className={linkBtn} onClick={() => openTab("checks")}>Checks ›</button>
      </Block>
    </>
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
    <div>
      <p className="mt-2 mb-0.5 text-overline font-semibold uppercase text-faint">Free units · next {days.length} days</p>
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
    <section aria-label="Booked">
      <SecHead title="Booked" count={rows.length} right={<Link href="/availability" className={linkBtn}>Schedule ›</Link>} />
      <FreeStrip free={free} owned={free?.owned ?? 0} freeToday={freeToday} />
      {rows.length === 0 ? <p className="py-3 text-table-cell text-muted">Not booked in the next 30 days.</p> : (
        <ul className="divide-y divide-line">
          {rows.slice(0, 6).map((b) => (
            <li key={b.id}>
              <Link href={`/projects/${b.projectId}`} className="flex min-h-12 items-center gap-3 py-1.5 hover:bg-elev">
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
    </section>
  );
}

/** One line on how free stock moves over the strip's days; nothing when it doesn't move (the stock line says it). */
function StripSummary({ free, freeToday }: { free: ModelFree | undefined; freeToday: number }) {
  const summary = free ? freeStripSummary(free.cells.slice(1), freeToday) : null;
  return summary ? <p className="mt-2.5 text-caption text-muted">{summary}</p> : null;
}

/**
 * Overview (§9e): the stock line and what needs a look first, then Earning · Value · Reliability,
 * what is Booked, the Accessories, Model · Technical · Compliance, the description and Recent. It
 * shows no table and no rail: nothing here shows twice.
 */
export function ModelOverview({ model, orgId, stock, extras, openTab, onEdit, onChanged }: OverviewProps) {
  const now = useStableNow();
  const { failures } = useModelFailures(orgId, model.id);
  const health = modelHealth(model.assets, extras, failures, now);
  const { data: free } = useModelFree(orgId, model.id, now);
  const photo = resolveModelPhotoUrl(model, false);
  return (
    <div className="space-y-8">
      <section className="grid gap-6 md:grid-cols-[240px_minmax(0,1fr)]">
        <div>
          <MediaThumbnail url={photo} alt={model.name} size={240} className="w-full rounded-[var(--r)]" />
          <button type="button" className={cn(linkBtn, "mt-1")} onClick={() => openTab("photos")}>All photos ›</button>
        </div>
        <div className="min-w-0">
          <Overline>Stock</Overline>
          <h2 className="font-display text-page-title font-extrabold leading-tight text-ink">{stockLine(stock, OUT_LABEL)}</h2>
          <p className="mt-0.5 text-table-cell text-muted">{stockLead(stock, free?.heldFor)}</p>
          <Health rows={health} openTab={openTab} />
          <StripSummary free={free} freeToday={stock.free} />
        </div>
      </section>

      <section className="grid gap-6 sm:grid-cols-3">
        <Earning model={model} orgId={orgId} stock={stock} openTab={openTab} />
        <ValueBlock model={model} onEdit={onEdit} />
      </section>

      <Booked model={model} orgId={orgId} free={free} freeToday={stock.free} />

      <AccessoriesBlock model={model} onChanged={onChanged} />

      <section className="grid gap-6 sm:grid-cols-3">
        <ModelBlock model={model} />
        <TechnicalBlock model={model} />
        <ComplianceBlock model={model} />
      </section>

      {model.description ? (
        <section aria-label="Description"><Overline>Description</Overline><p className="max-w-3xl whitespace-pre-wrap text-table-cell text-ink-2">{model.description}</p></section>
      ) : null}

      <RecentBlock modelId={model.id} />
    </div>
  );
}
