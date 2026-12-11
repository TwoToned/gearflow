"use client";

/**
 * The small pieces a service row in a day card hangs in its columns (Logistics A, 2026-12): the type
 * glyph (also the `+ Add` menu's), the people cell (who is on it, what is still needed, and the toggle
 * that folds the crew open), the money cell (the charge on the quote, `internal` when only a cost
 * exists, never `$0`, and with `Show cost` the server-sent cost under it) and the status word that is
 * its own menu. All derived from the service: nothing is stored.
 */
import { ArrowDownToLine, ArrowUpFromLine, Building2, ChevronDown, HardHat, Truck, Wrench, type LucideIcon } from "lucide-react";

import { SERVICE_STATUS_LABELS } from "@/lib/constants/services";
import { formatCurrency } from "@/lib/formatters";
import { crewCellModel, TYPE_WORDS, type LogisticsService, type ServiceStatus, type ServiceType } from "@/lib/logistics-model";
import { cn } from "@/lib/utils";
import { StatusMenu } from "./crew-ui";
import { peopleText, shortDaysWords } from "./day-card-model";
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

/** The glyph for a service type (the `+ Add` menu's kinds). */
export function TypeGlyph({ type }: { type: ServiceType }) {
  const Icon = TYPE_ICONS[type];
  return <Icon className="size-3.5 shrink-0 text-muted" aria-label={TYPE_WORDS[type]} role="img" />;
}

export const money = (n: number) => formatCurrency(n, undefined, { cents: "whenNeeded" });

const hasMoney = (n: number | null | undefined): n is number => n != null && Number(n) > 0;

/** `cost $380 · 37%`: the cost with the margin as a percentage of the charge, red when negative. */
export function costLine(s: Pick<LogisticsService, "costTotal" | "lineTotal">): { text: string; negative: boolean } | null {
  if (s.costTotal === undefined || !hasMoney(s.costTotal)) return null;
  const cost = Number(s.costTotal);
  if (!hasMoney(s.lineTotal)) return { text: `cost ${money(cost)}`, negative: false };
  const pct = Math.round(((Number(s.lineTotal) - cost) / Number(s.lineTotal)) * 100);
  return { text: `cost ${money(cost)} · ${pct}%`, negative: pct < 0 };
}

/**
 * The money column: the price on the quote in the figure font, `internal` (a word, body font) when
 * only a cost exists, nothing when neither (never `$0`). With `Show cost` and a cost the server sent
 * (it is absent below the pay line), `cost $380 · 37%` under it.
 */
export function MoneyCell({ s, showCost }: { s: LogisticsService; showCost: boolean }) {
  const priced = hasMoney(s.lineTotal);
  const cost = showCost ? costLine(s) : null;
  const internal = !priced && hasMoney(s.costTotal);
  return (
    <div className="text-right">
      {priced && <div className="t-mono whitespace-nowrap text-table-cell text-ink-2">{money(Number(s.lineTotal))}</div>}
      {internal && <div className="whitespace-nowrap text-table-cell text-muted">internal</div>}
      {cost && <div className={cn("t-mono whitespace-nowrap text-caption", cost.negative ? "text-t-out" : "text-muted")}>{cost.text}</div>}
    </div>
  );
}

function neededText(n: number, days: string): string {
  return [`${n} needed`, days].filter(Boolean).join(" · ");
}

function PeopleWords({ s }: { s: LogisticsService }) {
  const m = crewCellModel(s);
  const who = peopleText(m);
  return (
    <span className="flex min-w-0 items-baseline gap-x-2">
      {who ? <span className="truncate text-ink">{who}</span> : m.needed === 0 && <span className="text-muted">No crew</span>}
      {m.needed > 0 && <span className="shrink-0 font-medium text-t-out">{neededText(m.needed, shortDaysWords(s))}</span>}
      {m.toOffer > 0 && <span className="shrink-0 font-medium text-warn">{`${m.toOffer} to offer`}</span>}
    </span>
  );
}

/**
 * Who is on the service, as one line, and the button that folds its crew open or shut (`aria-expanded`).
 * A short service says `n needed` in red; calls still to be offered say `n to offer` in amber.
 */
export function PeopleCell({ s, open, onToggle, className }: { s: LogisticsService; open: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${s.title} crew`}
      onClick={onToggle}
      className={cn(
        "flex min-h-9 min-w-0 items-center gap-1 rounded-[var(--r)] px-1 -mx-1 text-left text-ui-text outline-none hover:bg-elev focus-visible:ring-2 focus-visible:ring-red",
        className,
      )}
    >
      <PeopleWords s={s} />
      <ChevronDown className={cn("size-3 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden="true" />
    </button>
  );
}

/** The service's status word as a menu of the other statuses; a plain word for a caller who cannot edit. */
export function ServiceStatusMenu({ s, onSetStatus }: { s: LogisticsService; onSetStatus?: (status: ServiceStatus) => void }) {
  return (
    <StatusMenu
      status={serviceStatusValue(s)}
      options={STATUSES.filter((st) => st !== s.status).map((st) => ({ key: st, label: SERVICE_STATUS_LABELS[st] }))}
      onSelect={onSetStatus ? (k) => onSetStatus(k as ServiceStatus) : undefined}
      label={`${s.title} status`}
    />
  );
}
