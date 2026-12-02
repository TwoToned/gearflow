"use client";

import * as React from "react";
import Link from "next/link";

import { SubHireShortfallDialog } from "@/components/overbookings/sub-hire-shortfall-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { displayDate, keyOfMs } from "@/lib/crew-planner";
import { formatDateDayMonth, formatWeekdayDayMonth } from "@/lib/formatters";
import { claimsOnDay, risksOn, shortfallsOn, type GearCell, type GearClaim, type GearRow, type OpenedGearCell } from "@/lib/schedule-gear";
import { intentStyles } from "@/lib/status-colors";
import { cn } from "@/lib/utils";
import type { SubHireRequest } from "./use-schedule-extras";

/**
 * The model-day sheet (spec §9o.4): what a Gear cell opens. Serviceable, Held and
 * Free for that model on that day; `Held by` (each opens the job sheet),
 * `Pencilled, holds nothing`, and for a pencilled risk the line `would be short 2
 * if #2350 confirms`. Then `Sub-hire n…` (a hard shortfall, `subHire:create`),
 * `Overbookings ›` and `Open model ›` (`model:read`): a verb the caller cannot
 * use is absent, never disabled. Driven by the URL (`?cell=model:day`) and read
 * from the LIVE grid every render.
 */
type OpenedCell = OpenedGearCell;

interface Props {
  opened: OpenedCell | null;
  /** The model's category name, for the kicker above the title (null = none). */
  categoryName?: string | null;
  /** Sub-hire items asked of a supplier over the range (any model); this sheet shows the model's that cover its day. */
  requests?: SubHireRequest[];
  onOpenJob: (id: string) => void;
  onClose: () => void;
  canSubHire: boolean;
  canModel: boolean;
}

function Claims({ title, claims, onOpenJob }: { title: string; claims: GearClaim[]; onOpenJob: (id: string) => void }) {
  if (claims.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <h3 className="text-caption font-medium uppercase tracking-wide text-muted">
        {title} <span className="font-mono normal-case">{claims.length}</span>
      </h3>
      <ul className="flex flex-col divide-y divide-line">
        {claims.map((c) => (
          <li key={c.projectId}>
            <button type="button" onClick={() => onOpenJob(c.projectId)} className="flex min-h-11 w-full items-center gap-2 text-left text-ui-text text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
              <span className="font-mono font-medium">{c.projectNumber}</span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="font-mono text-muted">× {c.qty}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `Sub-hire requested n`: supplier, quantity and window; the shortfall stays until the gear arrives (the Overbookings board does not count sub-hire stock). */
function RequestedRows({ rows }: { rows: SubHireRequest[] }) {
  if (rows.length === 0) return null;
  const range = (r: SubHireRequest) => {
    const a = formatDateDayMonth(displayDate(keyOfMs(r.startMs)));
    const b = formatDateDayMonth(displayDate(keyOfMs(r.endMs)));
    return a === b ? a : `${a} – ${b}`;
  };
  return (
    <section aria-label="Sub-hire requested" className="flex flex-col gap-1">
      <h3 className="text-caption font-medium uppercase tracking-wide text-muted">
        Sub-hire requested <span className="font-mono normal-case">{rows.length}</span>
      </h3>
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <li key={`${r.orderId}-${r.modelId}`} className="flex min-h-11 items-center gap-2 text-ui-text text-ink">
            <span className="min-w-0 flex-1 truncate">{r.supplierName ?? "Supplier"}</span>
            <span className="font-mono text-muted">
              {r.quantity} · {range(r)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-caption text-muted">The shortfall stays until the gear arrives.</p>
    </section>
  );
}

function Numbers({ row, cell, dayStart }: { row: GearRow; cell: GearCell; dayStart: number }) {
  if (cell.unknown) {
    return <p className="text-ui-text text-muted">Not checked. This model&apos;s bookings, or its stock, are more than the Schedule reads at once, so no number is shown.</p>;
  }
  return (
    <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2 text-ui-text">
      <dt className="text-muted">Day</dt>
      <dd className="text-ink">{formatWeekdayDayMonth(displayDate(keyOfMs(dayStart)))}</dd>
      <dt className="text-muted">Serviceable</dt>
      <dd className="text-ink">
        <span className="font-mono">{row.owned - row.inService}</span>
        {row.inService > 0 && <span className="text-muted"> · {row.inService} in service</span>}
      </dd>
      <dt className="text-muted">Held</dt>
      <dd className="font-mono text-ink">{cell.held}</dd>
      <dt className="text-muted">Free</dt>
      <dd className={cn("font-mono", cell.short > 0 ? intentStyles.error.text : "text-ink")}>{cell.free}</dd>
    </dl>
  );
}

/** `would be short 2 if #2350 confirms`: the pencilled jobs the board says would not fit if they were confirmed. */
function RiskLine({ cell, who }: { cell: GearCell; who: GearClaim[] }) {
  if (cell.unknown || cell.atRisk === 0 || who.length === 0) return null;
  return (
    <p className={cn("text-ui-text", intentStyles.warning.text)}>
      would be short {cell.atRisk} if {who.map((c) => c.projectNumber).join(", ")} confirm{who.length === 1 ? "s" : ""}
    </p>
  );
}

function Verbs({ opened, canSubHire, canModel, onSubHire }: { opened: OpenedCell; canSubHire: boolean; canModel: boolean; onSubHire: () => void }) {
  const hardShort = !opened.cell.unknown && opened.cell.short > 0;
  return (
    <SheetFooter className="flex-col gap-2 sm:flex-col">
      {canSubHire && hardShort && (
        <Button type="button" variant="line" onClick={onSubHire}>
          Sub-hire {opened.cell.short}…
        </Button>
      )}
      <Button asChild variant="line">
        <Link href="/overbookings">Overbookings ›</Link>
      </Button>
      {canModel && (
        <Button asChild variant="line">
          <Link href={`/assets/models/${opened.row.modelId}`}>Open model ›</Link>
        </Button>
      )}
    </SheetFooter>
  );
}

/** `short 2 · 12 – 14 Nov` when the model is short (the run it stays short for), else `9 free`. */
function HeadLine({ opened }: { opened: OpenedCell }) {
  const { cell, run } = opened;
  if (cell.unknown) return <span>not checked</span>;
  if (cell.short > 0) {
    const span = run && run.from !== run.to ? `${formatDateDayMonth(displayDate(run.from))} – ${formatDateDayMonth(displayDate(run.to))}` : null;
    return (
      <>
        <span className={cn("font-medium", intentStyles.error.text)}>short {cell.short}</span>
        {span && <span>{span}</span>}
      </>
    );
  }
  return <span className="font-mono">{cell.free} free</span>;
}

function SheetBody({ opened, categoryName, requests, onOpenJob, canSubHire, canModel }: Omit<Props, "opened" | "onClose"> & { opened: OpenedCell }) {
  const [subHire, setSubHire] = React.useState(false);
  const { row, cell, dayStart } = opened;
  const on = claimsOnDay(row, dayStart);
  const byId = new Map(row.claims.map((c) => [c.projectId, c]));
  // Only the jobs the board's sweep leaves short, each with its own shortfall (never every held job of the day).
  const short = shortfallsOn(row, dayStart).flatMap((o) => (byId.get(o.projectId) ? [{ claim: byId.get(o.projectId)!, qty: o.qty }] : []));
  const risk = risksOn(row, dayStart).flatMap((o) => (byId.get(o.projectId) ? [byId.get(o.projectId)!] : []));
  return (
    <div className="flex flex-col gap-5 p-1">
      <SheetHeader>
        {categoryName && <p className="text-caption font-medium uppercase tracking-wide text-muted">{categoryName}</p>}
        <SheetTitle>{row.name}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-x-2">
          <HeadLine opened={opened} />
        </SheetDescription>
      </SheetHeader>
      <Numbers row={row} cell={cell} dayStart={dayStart} />
      <RiskLine cell={cell} who={risk} />
      <Claims title={cell.unknown ? "Held by (may be incomplete)" : "Held by"} claims={on.held} onOpenJob={onOpenJob} />
      <Claims title={cell.unknown ? "Pencilled, holds nothing (may be incomplete)" : "Pencilled, holds nothing"} claims={on.pencilled} onOpenJob={onOpenJob} />
      <RequestedRows rows={(requests ?? []).filter((r) => r.modelId === row.modelId && r.startMs < dayStart + 86_400_000 && r.endMs >= dayStart)} />
      <Verbs opened={opened} canSubHire={canSubHire} canModel={canModel} onSubHire={() => setSubHire(true)} />
      <SubHireShortfallDialog
        open={subHire}
        onOpenChange={setSubHire}
        modelName={row.name}
        shortfallQty={cell.short}
        projects={short.map((s) => ({ id: s.claim.projectId, name: s.claim.name, projectNumber: s.claim.projectNumber }))}
        shortBy={Object.fromEntries(short.map((s) => [s.claim.projectId, s.qty]))}
      />
    </div>
  );
}

export function ModelDaySheet({ opened, categoryName, requests, onOpenJob, onClose, canSubHire, canModel }: Props) {
  const side = useIsMobile() ? "bottom" : "right";
  return (
    <Sheet open={!!opened} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side={side} className="overflow-y-auto sm:max-w-md">
        {opened && <SheetBody opened={opened} categoryName={categoryName} requests={requests} onOpenJob={onOpenJob} canSubHire={canSubHire} canModel={canModel} />}
      </SheetContent>
    </Sheet>
  );
}
