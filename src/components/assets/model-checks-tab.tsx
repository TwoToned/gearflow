"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { BulkBar } from "@/components/ui/bulk-bar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { Skeleton } from "@/components/ui/skeleton";
import { useCheckItemWrites } from "@/hooks/use-check-item-writes";
import { useModelCheckItems } from "@/hooks/use-check-item-assignments";
import { useCheckItems } from "@/hooks/use-check-items";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { LineRowData } from "@/lib/primitives/types";
import { buildModelCheckActions, buildModelCheckBulkActions } from "@/lib/row-actions/model-tabs";
import { showError } from "@/lib/show-error";
import { plural } from "@/lib/list-write-toast";
import { cn, disabledState, focusRing } from "@/lib/utils";
import { linkBtn } from "@/components/assets/model-record/model-facts";
import { useModelFailures, useReportSelection } from "@/components/assets/model-record/use-model-record";

const TYPE_LABELS: Record<string, string> = { PASS_FAIL: "Pass / Fail", NOTES: "Notes", MEASUREMENT: "Measurement", DROPDOWN: "Dropdown" };
const typeLabel = (t: unknown) => TYPE_LABELS[t as string] ?? String(t ?? "");

interface CheckLike {
  id: string;
  label: string;
  description?: string | null;
  type?: string;
  category?: string | null;
}

/**
 * The model's Checks (§9e): the checklist as rows (number, label, description, type word, ⋯ with
 * Move up / Move down / Remove…, select-all and a bulk Remove), `+ Add check` opening a picker that
 * stays open, and `Failure rates` as thin bars with a `high` flag from 25%. Remove leaves past
 * responses alone and has no Undo (it only unassigns; confirmed).
 */
export function ModelChecksTab({ modelId }: { modelId: string }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const canEdit = useCanDo("checkItem", "update");
  const [pickerOpen, setPickerOpen] = useState(false);
  const assigned = useModelCheckItems(orgId, modelId);
  const writes = useCheckItemWrites();

  const items = (assigned ?? []).map((a) => a.checkItem as CheckLike | null).filter((c): c is CheckLike => !!c);

  async function guard(fn: () => Promise<unknown>, title: string) {
    try { await fn(); } catch (e) { showError(e, { fallbackTitle: title }); }
  }
  const removeMany = (ids: string[]) =>
    guard(async () => {
      for (const id of ids) await writes.removeCheckItemFromModel(modelId, id);
      toast.success(`Removed ${plural(ids.length, "check")}`);
    }, "Couldn't remove the check");
  const move = (i: number, by: -1 | 1) => {
    const ids = items.map((c) => c.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    return guard(() => writes.reorderModelCheckItems(modelId, ids), "Couldn't reorder");
  };

  const rows: LineRowData[] = items.map((c, i) => ({
    id: c.id,
    kind: "custom",
    title: c.label,
    subtitle: c.description || undefined,
    facts: { type: { kind: "text", label: typeLabel(c.type) } },
    menu: buildModelCheckActions({
      label: c.label, isFirst: i === 0, isLast: i === items.length - 1,
      onMoveUp: canEdit ? () => void move(i, -1) : undefined,
      onMoveDown: canEdit ? () => void move(i, 1) : undefined,
      onRemove: canEdit ? () => void removeMany([c.id]) : undefined,
    }),
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "checks", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);
  const numbered = new Map(items.map((c, i) => [c.id, i + 1]));

  if (assigned === undefined) return <Skeleton className="h-40 w-full" />;

  return (
    <div className="space-y-8">
      <section aria-label="Checks">
        <div className="mb-1 flex items-baseline gap-3 border-b border-line pb-1">
          <h3 className="text-card-title font-bold text-ink">Checks</h3>
          <span className="text-muted tabular-nums">{items.length}</span>
          <span className="flex-1" />
          {canEdit ? <button type="button" className={linkBtn} onClick={() => setPickerOpen(true)}>+ Add check</button> : null}
        </div>
        <p className="mb-2 text-caption text-muted">These appear during warehouse prep and return, in this order.</p>
        {rows.length === 0 ? (
          <p className="py-4 text-table-cell text-muted">
            No checks assigned. Add check items from the <Link href="/settings/check-items" className={cn("text-link hover:underline", focusRing)}>library</Link> to run quality checks on this model during prep and return.
          </p>
        ) : (
          <LineRowList
            rows={rows}
            columns={[{ id: "type", header: "Type" }]}
            selection={selection}
            itemHeader="Check"
            leading={(r) => <span className="t-mono mr-2 inline-block min-w-5 text-muted">{numbered.get(r.id)}</span>}
          />
        )}
        {selection.count > 0 ? <BulkBar selection={selection} actions={buildModelCheckBulkActions(canEdit ? () => void removeMany([...selection.selected]).then(selection.clear) : undefined)} noun="check" /> : null}
      </section>

      <FailureRates orgId={orgId} modelId={modelId} />

      <CheckItemPicker open={pickerOpen} onOpenChange={setPickerOpen} modelId={modelId} existingIds={items.map((c) => c.id)} />
    </div>
  );
}

/** `Failure rates`: a thin bar per check with a `high` flag from 25%. */
function FailureRates({ orgId, modelId }: { orgId: string | undefined; modelId: string }) {
  const { failures, isLoading } = useModelFailures(orgId, modelId);
  return (
    <section aria-label="Failure rates">
      <div className="mb-1 flex items-baseline gap-3 border-b border-line pb-1">
        <h3 className="text-card-title font-bold text-ink">Failure rates</h3>
        {failures.length ? <span className="text-muted">{plural(failures.length, "check")} with data</span> : null}
      </div>
      {isLoading ? <Skeleton className="mt-2 h-16 w-full" /> : <FailureList failures={failures} />}
    </section>
  );
}

function FailureList({ failures }: { failures: ReturnType<typeof useModelFailures>["failures"] }) {
  if (failures.length === 0) return <p className="py-4 text-table-cell text-muted">No check data yet. Failure rates appear after checks are run on units of this model.</p>;
  return (
    <ul>
      {failures.map((f) => (
        <li key={f.id} className="py-2.5">
          <div className="flex items-baseline gap-3">
            <span className="min-w-0 flex-1 truncate text-table-cell font-medium text-ink">{f.label}</span>
            {f.pct >= 25 ? <span className="text-caption text-t-out">● high</span> : null}
            <span className="t-mono text-caption text-muted">{f.pct}% · {f.failed} of {f.of}</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line-2" aria-hidden="true">
            <div className={cn("h-full rounded-full", f.pct >= 25 ? "bg-red" : "bg-ink-2")} style={{ width: `${Math.max(f.pct, 2)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The library picker. It stays open after each add so several checks go in at once. */
function CheckItemPicker({ open, onOpenChange, modelId, existingIds }: { open: boolean; onOpenChange: (o: boolean) => void; modelId: string; existingIds: string[] }) {
  const { data: org } = useActiveOrganization();
  const library = useCheckItems(org?.id);
  const writes = useCheckItemWrites();
  const [busy, setBusy] = useState(false);
  const all = (library ?? []) as unknown as CheckLike[];
  const available = all.filter((i) => !existingIds.includes(i.id));

  async function add(id: string) {
    setBusy(true);
    try { await writes.addCheckItemToModel(modelId, id); toast.success("Check added"); } catch (e) { showError(e, { fallbackTitle: "Couldn't add the check" }); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[70vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Add checks</DialogTitle></DialogHeader>
        {library === undefined ? <Skeleton className="h-24 w-full" /> : available.length === 0 ? (
          <p className="py-6 text-center text-table-cell text-ink-2">
            {all.length === 0 ? <>No check items in the library yet. <Link href="/settings/check-items" className="text-link hover:underline">Create some in Settings</Link>.</> : "Every check in the library is already assigned."}
          </p>
        ) : (
          <div className="space-y-1">
            {available.map((item) => (
              <button key={item.id} type="button" disabled={busy} onClick={() => void add(item.id)} className={cn("flex w-full items-center gap-3 rounded-[var(--r)] px-3 py-2.5 text-left hover:bg-paper-2", focusRing, disabledState)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-table-cell font-medium text-ink">{item.label}</span>
                  {item.category ? <span className="block text-caption text-muted">{item.category}</span> : null}
                </span>
                <span className="shrink-0 text-caption text-muted">{typeLabel(item.type)}</span>
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
