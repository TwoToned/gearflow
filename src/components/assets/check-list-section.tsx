"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";

import { BulkBar } from "@/components/ui/bulk-bar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { Skeleton } from "@/components/ui/skeleton";
import { useCheckItems } from "@/hooks/use-check-items";
import { useActiveOrganization } from "@/lib/auth-client";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { LineRowData } from "@/lib/primitives/types";
import { buildModelCheckActions, buildModelCheckBulkActions, type CheckOwner } from "@/lib/row-actions/model-tabs";
import { showError } from "@/lib/show-error";
import { plural } from "@/lib/list-write-toast";
import { cn, disabledState, focusRing } from "@/lib/utils";
import { linkBtn } from "@/components/assets/model-record/model-facts";
import { useReportSelection } from "@/components/assets/model-record/use-model-record";

const TYPE_LABELS: Record<string, string> = { PASS_FAIL: "Pass / fail", NOTES: "Notes", MEASUREMENT: "Measurement", DROPDOWN: "Dropdown" };
const typeLabel = (t: unknown) => TYPE_LABELS[t as string] ?? String(t ?? "");

export interface CheckLike {
  id: string;
  label: string;
  description?: string | null;
  type?: string;
  category?: string | null;
}

/** The three checklist writes for one owner (a model's or a kit's), from `useCheckItemWrites`. */
export interface CheckListOps {
  add: (checkItemId: string) => Promise<unknown>;
  remove: (checkItemId: string) => Promise<unknown>;
  reorder: (orderedCheckItemIds: string[]) => Promise<unknown>;
}

/**
 * ONE checklist for a model's and a kit's Checks tab: the checks as rows (number, label, description, type word,
 * ⋯ with Move up / Move down / Remove…, select-all and a bulk Remove), a quiet `+ Add check` opening a library
 * picker that stays open. Remove only unassigns (past responses stay) and has no Undo, so it is confirmed.
 */
export function CheckListSection({ owner, items, canEdit, ops }: { owner: CheckOwner; items: CheckLike[] | undefined; canEdit: boolean; ops: CheckListOps }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const list = items ?? [];

  async function guard(fn: () => Promise<unknown>, title: string) {
    try { await fn(); } catch (e) { showError(e, { fallbackTitle: title }); }
  }
  const removeMany = (ids: string[]) =>
    guard(async () => {
      for (const id of ids) await ops.remove(id);
      toast.success(`Removed ${plural(ids.length, "check")}`);
    }, "Couldn't remove the check");
  const move = (i: number, by: -1 | 1) => {
    const ids = list.map((c) => c.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    return guard(() => ops.reorder(ids), "Couldn't reorder");
  };

  const rows: LineRowData[] = list.map((c, i) => ({
    id: c.id,
    kind: "custom",
    title: c.label,
    subtitle: c.description || undefined,
    facts: { type: { kind: "text", label: typeLabel(c.type) } },
    menu: buildModelCheckActions({
      label: c.label, owner, isFirst: i === 0, isLast: i === list.length - 1,
      onMoveUp: canEdit ? () => void move(i, -1) : undefined,
      onMoveDown: canEdit ? () => void move(i, 1) : undefined,
      onRemove: canEdit ? () => void removeMany([c.id]) : undefined,
    }),
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "checks", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);
  const numbered = new Map(list.map((c, i) => [c.id, i + 1]));

  if (items === undefined) return <Skeleton className="h-40 w-full" />;

  return (
    <section aria-label="Checks">
      <div className="mb-1 flex items-baseline gap-3 border-b border-line pb-1">
        <h3 className="text-card-title font-bold text-ink">Checks</h3>
        <span className="text-muted tabular-nums">{list.length}</span>
        <span className="flex-1" />
        {canEdit ? <button type="button" className={linkBtn} onClick={() => setPickerOpen(true)}>+ Add check</button> : null}
      </div>
      <p className="mb-2 text-caption text-muted">These appear during warehouse prep and return, in this order.</p>
      {rows.length === 0 ? (
        <p className="py-4 text-table-cell text-muted">
          No checks assigned. Add check items from the <Link href="/settings/check-items" className={cn("text-link hover:underline", focusRing)}>library</Link> to run quality checks on this {owner} during prep and return.
        </p>
      ) : (
        <LineRowList
          rows={rows}
          columns={[{ id: "type", header: "Type", nowrap: true }]}
          selection={selection}
          itemHeader="Check"
          leading={(r) => <span className="t-mono mr-2 inline-block min-w-5 text-muted">{numbered.get(r.id)}</span>}
        />
      )}
      {selection.count > 0 ? <BulkBar selection={selection} actions={buildModelCheckBulkActions(canEdit ? () => void removeMany([...selection.selected]).then(selection.clear) : undefined, owner)} noun="check" /> : null}
      <CheckItemPicker open={pickerOpen} onOpenChange={setPickerOpen} existingIds={list.map((c) => c.id)} onAdd={ops.add} />
    </section>
  );
}

/** The library picker. It stays open after each add so several checks go in at once. */
function CheckItemPicker({ open, onOpenChange, existingIds, onAdd }: { open: boolean; onOpenChange: (o: boolean) => void; existingIds: string[]; onAdd: (id: string) => Promise<unknown> }) {
  const { data: org } = useActiveOrganization();
  const library = useCheckItems(org?.id);
  const [busy, setBusy] = useState(false);
  const all = (library ?? []) as unknown as CheckLike[];
  const available = all.filter((i) => !existingIds.includes(i.id));

  async function add(id: string) {
    setBusy(true);
    try { await onAdd(id); toast.success("Check added"); } catch (e) { showError(e, { fallbackTitle: "Couldn't add the check" }); } finally { setBusy(false); }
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
