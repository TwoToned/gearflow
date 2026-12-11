"use client";

import { useState } from "react";
import Link from "next/link";

import { RecentBlock as RecordRecent } from "@/components/people/record-overview";
import { CanDo } from "@/components/auth/permission-gate";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ModelAccessoriesManager } from "@/components/assets/model-accessories-manager";
import { ModelCustomAccessoriesManager } from "@/components/assets/model-custom-accessories-manager";
import { useFormatters } from "@/components/providers/format-provider";
import type { ModelStock } from "@/lib/model-record";
import { stockLead, stockLine } from "@/lib/model-record";
import { OUT_LABEL } from "@/lib/vocabulary";
import { cn } from "@/lib/utils";
import type { DetailRow } from "@/components/ui/record-cards/facts";
import { CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import type { ModelDetail } from "./use-model-record";

/**
 * The model page's facts, each defined ONCE (spec §9e): Overview composes Value · Model · Technical ·
 * Compliance into columns and the context rail on every other tab prints the same Value · Model ·
 * Technical blocks, so a fact never shows twice on one screen and the two cannot drift. Cost
 * (`replacementCost`) is simply absent for a `noFinancials` caller: nothing here prints a blank for it.
 */
function Overline({ children }: { children: React.ReactNode }) {
  return <div className="mb-1 text-badge font-semibold uppercase tracking-wide text-muted">{children}</div>;
}

export function Block({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("min-w-0", className)}>
      <Overline>{title}</Overline>
      <div className="space-y-0.5 text-table-cell text-ink">{children}</div>
    </section>
  );
}

function Kv({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-28 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  );
}

const Mono = ({ children }: { children: React.ReactNode }) => <span className="t-mono">{children}</span>;
const dash = <span className="text-muted">—</span>;
export const linkBtn = "text-table-cell font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red";

export function StockBlock({ stock }: { stock: ModelStock }) {
  return (
    <Block title="Stock">
      <p className="font-semibold">{stockLine(stock, OUT_LABEL)}</p>
      <p className="text-muted">{stockLead(stock)}</p>
    </Block>
  );
}

/** Replacement and monthly rate, worded once for the Overview's Value card and the rail, in the page's one money format
 * (cents only when a figure has them, as the header's rates and the Earning card). Replacement is absent for a `noFinancials` caller. */
export function useModelValue(model: ModelDetail): { replacement: string | null; monthly: string | null } {
  const { formatCurrency } = useFormatters();
  const m = model as ModelDetail & { replacementCost?: number | null };
  return {
    replacement: m.replacementCost != null ? formatCurrency(m.replacementCost, { cents: "whenNeeded" }) : null,
    monthly: model.monthlyRate != null ? formatCurrency(model.monthlyRate, { cents: "whenNeeded" }) : null,
  };
}

export function ValueBlock({ model, onEdit }: { model: ModelDetail; onEdit?: () => void }) {
  const v = useModelValue(model);
  return (
    <Block title="Value">
      <dl>
        {v.replacement ? <Kv label="Replacement"><Mono>{v.replacement}</Mono></Kv> : null}
        <Kv label="Monthly rate">{v.monthly ? <Mono>{v.monthly}</Mono> : dash}</Kv>
      </dl>
      {onEdit ? <button type="button" className={linkBtn} onClick={onEdit}>Edit model</button> : null}
    </Block>
  );
}

/** Manufacturer, numbers, category and type: the Overview's Model card and the rail's Model block. */
export function modelRows(model: ModelDetail): DetailRow[] {
  return [
    { label: "Manufacturer", value: model.manufacturer },
    { label: "Model number", value: model.modelNumber, mono: true },
    { label: "SKU", value: model.sku, mono: true },
    { label: "Category", value: model.category?.name },
    { label: "Type", value: model.assetType === "SERIALIZED" ? "Serialised" : "Bulk" },
  ];
}

/** Weight, power draw and the free-form specifications. A stored 0 is an untouched form field, not a weightless cable: blank, never `0 kg`. */
export function technicalRows(model: ModelDetail): DetailRow[] {
  const specs = Object.entries((model.specifications as Record<string, string> | null) ?? {});
  return [
    { label: "Weight", value: Number(model.weight) > 0 ? `${Number(model.weight)} kg` : null, mono: true },
    { label: "Power draw", value: Number(model.powerDraw) > 0 ? `${model.powerDraw} W` : null, mono: true },
    ...specs.map(([k, v]) => ({ label: k, value: v })),
  ];
}

/** No `Edit model` here: Value's link (and the header's ⋯ and `E`) already open the one edit sheet. */
export function complianceRows(model: ModelDetail): DetailRow[] {
  return [
    { label: "Test & tag", value: model.requiresTestAndTag ? "Required" : "Not required" },
    { label: "Preventative service", value: <Link href="/maintenance/due" className={linkBtn}>Schedules ›</Link> },
  ];
}

/** A rail block over the same rows the Overview's cards print; a blank value reads as a dash here. */
function RowsBlock({ title, rows }: { title: string; rows: DetailRow[] }) {
  return (
    <Block title={title}>
      <dl className="space-y-0.5">
        {rows.map((r) => <Kv key={r.label} label={r.label}>{r.value ? (r.mono ? <Mono>{r.value}</Mono> : r.value) : dash}</Kv>)}
      </dl>
    </Block>
  );
}

export const ModelBlock = ({ model }: { model: ModelDetail }) => <RowsBlock title="Model" rows={modelRows(model)} />;
export const TechnicalBlock = ({ model }: { model: ModelDetail }) => <RowsBlock title="Technical" rows={technicalRows(model)} />;

/** The accessories every unit of this model brings, read-only; the editors open in a dialog (`Edit accessories`). */
export function AccessoriesBlock({ model, onChanged, card = false }: { model: ModelDetail; onChanged: () => void; card?: boolean }) {
  const [editing, setEditing] = useState(false);
  const bulk = model.bulkAccessories ?? [];
  const custom = model.customAccessories ?? [];
  const count = bulk.length + custom.length;
  // On Overview a kit card (record cards, 2026-12-11), in the rail an overline block.
  const Shell = card ? AccessoriesCardShell : AccessoriesRailShell;
  return (
    <Shell count={count}>
      {count === 0 ? (
        <p className="text-table-cell text-muted">None yet</p>
      ) : (
        // Capped width: on the full-width Overview a `default` word at the far edge reads as a different column.
        <ul className="w-full max-w-md space-y-1 text-table-cell">
          {bulk.map((c) => (
            <li key={c.id} className="flex gap-2"><span className="t-mono text-muted">{c.quantity}×</span><span className="min-w-0 flex-1 truncate">{c.bulkAsset?.model?.name ?? c.bulkAsset?.assetTag}</span><span className="text-muted">{c.inclusion === "OPTIONAL" ? "optional" : "default"}</span></li>
          ))}
          {custom.map((c) => (
            <li key={c.id} className="flex gap-2"><span className="t-mono text-muted">{c.quantity}×</span><span className="min-w-0 flex-1 truncate">{c.name}</span><span className="text-muted">{c.inclusion === "OPTIONAL" ? "optional" : "default"}</span></li>
          ))}
        </ul>
      )}
      <CanDo resource="model" action="update">
        <button type="button" className={cn(linkBtn, "mt-1")} onClick={() => setEditing(true)}>
          {count === 0 ? "Add accessories" : "Edit accessories"}
        </button>
        {/* Both editors are Radix (ComboboxPicker, Select), so they are safe inside this modal Dialog. */}
        <Dialog open={editing} onOpenChange={setEditing}>
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Accessories for {model.name}</DialogTitle>
              <DialogDescription>Every asset of this model brings these. Optional ones are picked when the job is built.</DialogDescription>
            </DialogHeader>
            <div className="space-y-5">
              <ModelAccessoriesManager heading="From stock" owner={{ kind: "model", id: model.id }} accessories={bulk.map((c) => ({ id: c.id, quantity: c.quantity, inclusion: c.inclusion, label: c.bulkAsset?.model?.name ?? c.bulkAsset?.assetTag ?? "" }))} onChanged={onChanged} />
              <ModelCustomAccessoriesManager modelId={model.id} customAccessories={custom} onChanged={onChanged} />
            </div>
          </DialogContent>
        </Dialog>
      </CanDo>
    </Shell>
  );
}

function AccessoriesCardShell({ count, children }: { count: number; children: React.ReactNode }) {
  return (
    <RecordCard aria-label="Accessories" className="flex flex-col items-start gap-2">
      <CardTitle>Accessories <span className="font-normal text-muted tabular-nums">{count}</span></CardTitle>
      {children}
    </RecordCard>
  );
}

function AccessoriesRailShell({ count, children }: { count: number; children: React.ReactNode }) {
  return (
    <section aria-label="Accessories">
      <Overline>Accessories <span className="ml-1 font-normal normal-case tracking-normal">{count}</span></Overline>
      {children}
    </section>
  );
}

/** The model's Recent: the one record `RecentBlock` (muted lines). A model has no History tab, so no link. */
export function RecentBlock({ modelId, limit = 4, card = false }: { modelId: string; limit?: number; card?: boolean }) {
  return <RecordRecent entityType="model" entityId={modelId} limit={limit} card={card} />;
}
