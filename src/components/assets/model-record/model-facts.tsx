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
import type { ModelDetail } from "./use-model-record";

/**
 * The model page's facts, each defined ONCE (spec §9e): Overview composes Value · Model · Technical ·
 * Compliance into columns and the context rail on every other tab prints the same Value · Model ·
 * Technical blocks, so a fact never shows twice on one screen and the two cannot drift. Cost
 * (`replacementCost`) is simply absent for a `noFinancials` caller: nothing here prints a blank for it.
 */
export function Overline({ children }: { children: React.ReactNode }) {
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

export function ValueBlock({ model, onEdit }: { model: ModelDetail; onEdit?: () => void }) {
  const { formatCurrency } = useFormatters();
  const m = model as ModelDetail & { replacementCost?: number | null };
  return (
    <Block title="Value">
      {m.replacementCost != null ? <dl><Kv label="Replacement"><Mono>{formatCurrency(m.replacementCost)}</Mono></Kv></dl> : null}
      <dl>
        <Kv label="Monthly rate">{model.monthlyRate != null ? <Mono>{formatCurrency(model.monthlyRate)}</Mono> : dash}</Kv>
      </dl>
      {onEdit ? <button type="button" className={linkBtn} onClick={onEdit}>Edit model</button> : null}
    </Block>
  );
}

export function ModelBlock({ model }: { model: ModelDetail }) {
  return (
    <Block title="Model">
      <dl className="space-y-0.5">
        <Kv label="Manufacturer">{model.manufacturer || dash}</Kv>
        <Kv label="Model number">{model.modelNumber ? <Mono>{model.modelNumber}</Mono> : dash}</Kv>
        <Kv label="SKU">{model.sku ? <Mono>{model.sku}</Mono> : dash}</Kv>
        <Kv label="Category">{model.category?.name ?? dash}</Kv>
        <Kv label="Type">{model.assetType === "SERIALIZED" ? "Serialised" : "Bulk"}</Kv>
      </dl>
    </Block>
  );
}

export function TechnicalBlock({ model }: { model: ModelDetail }) {
  const specs = Object.entries((model.specifications as Record<string, string> | null) ?? {});
  return (
    <Block title="Technical">
      <dl className="space-y-0.5">
        {/* A stored 0 is an untouched form field, not a weightless cable: it reads as blank, never `0 kg`. */}
        <Kv label="Weight">{Number(model.weight) > 0 ? <Mono>{Number(model.weight)} kg</Mono> : dash}</Kv>
        <Kv label="Power draw">{Number(model.powerDraw) > 0 ? <Mono>{model.powerDraw} W</Mono> : dash}</Kv>
        {specs.map(([k, v]) => <Kv key={k} label={k}>{v}</Kv>)}
      </dl>
    </Block>
  );
}

/** No `Edit model` here: Value's link (and the header's ⋯ and `E`) already open the one edit sheet. */
export function ComplianceBlock({ model }: { model: ModelDetail }) {
  return (
    <Block title="Compliance">
      <dl className="space-y-0.5">
        <Kv label="Test & tag">{model.requiresTestAndTag ? "Required" : "Not required"}</Kv>
        <Kv label="Preventative service"><Link href="/maintenance/due" className={linkBtn}>Schedules ›</Link></Kv>
      </dl>
    </Block>
  );
}

/** The accessories every unit of this model brings, read-only; the editors open in a dialog (`Edit accessories`). */
export function AccessoriesBlock({ model, onChanged }: { model: ModelDetail; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const bulk = model.bulkAccessories ?? [];
  const custom = model.customAccessories ?? [];
  const count = bulk.length + custom.length;
  return (
    <section aria-label="Accessories">
      <Overline>Accessories <span className="ml-1 font-normal normal-case tracking-normal">{count}</span></Overline>
      {count === 0 ? (
        <p className="text-table-cell text-muted">None yet</p>
      ) : (
        // Capped width: on the full-width Overview a `default` word at the far edge reads as a different column.
        <ul className="max-w-md space-y-1 text-table-cell">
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
    </section>
  );
}

/** The model's Recent: the one record `RecentBlock` (muted lines). A model has no History tab, so no link. */
export function RecentBlock({ modelId, limit = 4 }: { modelId: string; limit?: number }) {
  return <RecordRecent entityType="model" entityId={modelId} limit={limit} />;
}
