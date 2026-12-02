"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useFormatters } from "@/components/providers/format-provider";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import { useSubHireWrites } from "@/hooks/use-sub-hire-writes";
import { useSupplier, useSupplierSearch } from "@/hooks/use-suppliers";
import { useActiveOrganization } from "@/lib/auth-client";
import type { PeakShort } from "@/lib/schedule-gear-short";
import { type ModelCoverDraft, coverPayload, isDraftReady } from "@/lib/schedule-sub-hire-batch";
import { getSupplierRateHistory } from "@/server/sub-hires";
import { cn } from "@/lib/utils";

/**
 * Bulk `Sub-hire n short` (spec §9o.5): every ticked short model with its shortfall and the jobs
 * causing it, a supplier and a unit cost each, and ONE all-or-nothing write
 * (`coverShortfallManyNative`, the shared batch core in `convex/lib/subHireCoverBatch.ts`): each job's
 * draft order for the supplier is appended to or created and the stock line trimmed by what the
 * sub-hire carries. The charge is the stock line's own price (server side). One toast, one exact Undo.
 */

interface RateRow {
  supplierId: string;
  lastUnitCost: number;
  pricingType: ModelCoverDraft["pricingType"];
  supplier?: { name?: string | null } | null;
}

const PRICING_LABEL: Record<ModelCoverDraft["pricingType"], string> = { FLAT: "flat", PER_DAY: "/day", PER_WEEK: "/wk", PER_HOUR: "/hr" };

function ModelRow({ orgId, model, draft, onChange }: { orgId: string | undefined; model: PeakShort; draft: ModelCoverDraft; onChange: (d: ModelCoverDraft) => void }) {
  const { formatCurrency } = useFormatters();
  const { data } = useServerQuery({ queryKey: ["model-rates", model.modelId], queryFn: () => getSupplierRateHistory(model.modelId) });
  const rates = ((data ?? []) as unknown as RateRow[]).filter((r) => r.supplierId);
  const [query, setQuery] = React.useState("");
  const results = useSupplierSearch(orgId, useDebouncedValue(query, 200));
  const picked = useSupplier(draft.supplierId || undefined);
  const jobsShort = model.jobs.reduce((n, j) => n + j.qty, 0);
  return (
    <section className="flex flex-col gap-2" aria-label={model.name}>
      <h3 className="text-ui-text font-medium text-ink">
        {model.name} <span className="font-mono text-t-out">short {model.qty}</span>
        <span className="ml-2 text-caption font-normal text-muted">
          {model.jobs.length} {model.jobs.length === 1 ? "job" : "jobs"} · {jobsShort} to cover
        </span>
      </h3>
      {rates.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={`${model.name}: suppliers with a cached rate`}>
          {rates.map((r) => (
            <button
              key={r.supplierId}
              type="button"
              aria-pressed={r.supplierId === draft.supplierId}
              onClick={() => onChange({ ...draft, supplierId: r.supplierId, unitCost: String(r.lastUnitCost), pricingType: r.pricingType })}
              className={cn("rounded-[var(--r)] border px-2.5 py-1 text-table-cell", r.supplierId === draft.supplierId ? "border-rep bg-elev text-ink" : "border-line text-ink-2 hover:bg-elev/50")}
            >
              {r.supplier?.name ?? "Supplier"} <span className="tabular-nums text-muted">{formatCurrency(r.lastUnitCost)} {PRICING_LABEL[r.pricingType]}</span>
            </button>
          ))}
        </div>
      )}
      <ComboboxPicker
        value={draft.supplierId}
        onChange={(id) => onChange({ ...draft, supplierId: id })}
        options={(results ?? []).filter((s) => s.isActive ?? true).map((s) => ({ value: s.id, label: s.name }))}
        onSearchChange={setQuery}
        loading={results === undefined}
        selectedLabel={picked?.name}
        placeholder="Supplier…"
        searchPlaceholder="Search suppliers…"
        emptyMessage="No suppliers found."
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-caption text-muted">
          Unit cost ({PRICING_LABEL[draft.pricingType]})
          <Input type="number" min={0} step="0.01" value={draft.unitCost} onChange={(e) => onChange({ ...draft, unitCost: e.target.value })} aria-label={`${model.name} unit cost`} />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted">
          Duration
          <Input type="number" min={1} value={draft.duration} onChange={(e) => onChange({ ...draft, duration: e.target.value })} aria-label={`${model.name} duration`} />
        </label>
      </div>
    </section>
  );
}

export function SubHireShortDialog({ models, onClose, onDone }: { models: PeakShort[] | null; onClose: () => void; onDone?: () => void }) {
  const { data: org } = useActiveOrganization();
  const writes = useSubHireWrites();
  const [drafts, setDrafts] = React.useState<Record<string, ModelCoverDraft>>({});
  const open = !!models;
  React.useEffect(() => {
    if (!models) setDrafts({});
  }, [models]);
  const draftOf = (id: string): ModelCoverDraft => drafts[id] ?? { supplierId: "", unitCost: "", pricingType: "FLAT", duration: "1" };
  const ready = !!models && models.length > 0 && models.every((m) => isDraftReady(draftOf(m.modelId), m));

  const write = useServerMutation({
    mutationFn: () => writes.coverShortfallMany(coverPayload(models ?? [], draftOf)),
    onSuccess: (done) => {
      const jobs = done.covers.length;
      toast.success(`Sub-hire requested · ${jobs} ${jobs === 1 ? "job" : "jobs"} covered · still short until it arrives`, {
        action: { label: "Undo", onClick: () => void done.undo().catch((e: Error) => toast.error(e.message)) },
      });
      onDone?.();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-t-out" />
            Sub-hire {models?.length ?? 0} short
          </DialogTitle>
          <DialogDescription>
            Pick a supplier and a cost per model. Each job gets (or joins) a draft order for that supplier and its stock line is reduced by what the sub-hire carries. All or nothing.
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[55vh] flex-col gap-5 overflow-y-auto">
          {models?.map((m) => (
            <ModelRow key={m.modelId} orgId={org?.id} model={m} draft={draftOf(m.modelId)} onChange={(d) => setDrafts((prev) => ({ ...prev, [m.modelId]: d }))} />
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" loading={write.isPending} disabled={!ready || write.isPending} onClick={() => write.mutate(undefined)}>
            Sub-hire {models?.length ?? 0} short
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
