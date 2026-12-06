"use client";

import type { ReactNode } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Building2, HardHat, Truck, Wrench, type LucideIcon } from "lucide-react";

import { SERVICE_STATUS_LABELS } from "@/lib/constants/services";
import { formatCurrency } from "@/lib/formatters";
import { crewCellModel, truckText, TYPE_WORDS, whenText, type LogisticsService, type ServiceStatus, type ServiceType } from "@/lib/logistics-model";
import { isClientServiceType } from "../../../../convex/lib/serviceTypes";
import { cn } from "@/lib/utils";
import { CrewCell, StatusMenu } from "./crew-ui";
import { serviceStatusValue } from "./service-rows";

const STATUSES: ServiceStatus[] = ["PLANNED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];

const TYPE_ICONS: Record<ServiceType, LucideIcon> = {
  DELIVERY: Truck,
  PICKUP: Truck,
  CLIENT_PICKUP: Building2,
  CLIENT_DROPOFF: Building2,
  BUMP_IN: ArrowDownToLine,
  BUMP_OUT: ArrowUpFromLine,
  LABOUR: HardHat,
  MISC: Wrench,
};

/** The glyph before a service's title: the type at a glance (the word stays a tag when the title differs). */
export function TypeGlyph({ type }: { type: ServiceType }) {
  const Icon = TYPE_ICONS[type];
  return <Icon className="size-3.5 shrink-0 text-muted" aria-label={TYPE_WORDS[type]} role="img" />;
}

/** The window in mono, and the truck's own time as a blue micro-line (`drop 07:00`, `client collects 10:00`). */
export function WhenCell({ s }: { s: LogisticsService }) {
  const truck = truckText(s);
  const Icon = isClientServiceType(s.type) ? Building2 : Truck;
  return (
    <div className="min-w-0">
      <div className="t-mono whitespace-nowrap text-table-cell text-ink">{whenText(s) || "—"}</div>
      {truck && (
        <div className="flex items-center gap-1 text-caption text-link">
          <Icon className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{truck}</span>
        </div>
      )}
    </div>
  );
}

const hasMoney = (n: number | null | undefined): n is number => n != null && Number(n) > 0;

/** `cost $380 · 37%`: the cost with the margin as a percentage of the charge, red when negative. */
function costLine(s: LogisticsService): { text: string; negative: boolean } | null {
  if (s.costTotal === undefined || !hasMoney(s.costTotal)) return null;
  const cost = Number(s.costTotal);
  if (!hasMoney(s.lineTotal)) return { text: `cost ${formatCurrency(cost, undefined, { cents: false })}`, negative: false };
  const pct = Math.round(((Number(s.lineTotal) - cost) / Number(s.lineTotal)) * 100);
  return { text: `cost ${formatCurrency(cost, undefined, { cents: false })} · ${pct}%`, negative: pct < 0 };
}

/**
 * The Charge cell: the price on the quote, `internal` when only a cost exists
 * (never a $0), a `on quote` micro-label, and, when the viewer asked for cost
 * and the server sent it, `cost $380 · 37%` underneath. Cost is absent below
 * the pay line, so the line simply is not there.
 */
export function ChargeCell({ s, showCost }: { s: LogisticsService; showCost: boolean }) {
  const priced = hasMoney(s.lineTotal);
  const cost = showCost ? costLine(s) : null;
  const internal = !priced && hasMoney(s.costTotal);
  return (
    <div className="text-right">
      {/* `internal` is a word, so it prints in the body font; only a figure is mono. */}
      <div className={cn("whitespace-nowrap text-table-cell", priced ? "t-mono text-ink" : "text-muted")}>{priced ? formatCurrency(Number(s.lineTotal), undefined, { cents: false }) : internal ? "internal" : "—"}</div>
      {priced && <div className="text-caption text-muted">on quote</div>}
      {cost && <div className={cn("t-mono whitespace-nowrap text-caption", cost.negative ? "text-t-out" : "text-muted")}>{cost.text}</div>}
    </div>
  );
}

/**
 * The service row's desktop cell overrides: When (window and truck time), the crew
 * cell (role tag, avatars ringed by status, `3 of 4 · 1 needed`, `3 to offer`), the
 * charge with its cost line, and the status word as a menu. All derived from the
 * service (`crewCellModel`, `serviceStatusValue`): nothing is stored. Without
 * `onSetStatus` the caller cannot change status, so the word is plain.
 */
export function serviceCells(
  s: LogisticsService,
  opts: { onSetStatus?: (status: ServiceStatus) => void; showCost?: boolean },
): Record<string, ReactNode> {
  return {
    when: <WhenCell s={s} />,
    crew: <CrewCell model={crewCellModel(s)} />,
    charge: <ChargeCell s={s} showCost={!!opts.showCost} />,
    status: (
      <StatusMenu
        status={serviceStatusValue(s)}
        options={STATUSES.filter((st) => st !== s.status).map((st) => ({ key: st, label: SERVICE_STATUS_LABELS[st] }))}
        onSelect={opts.onSetStatus ? (k) => opts.onSetStatus!(k as ServiceStatus) : undefined}
        label={`${s.title} status`}
      />
    ),
  };
}
