"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useFormatters } from "@/components/providers/format-provider";
import { EquipmentAddBar } from "@/components/projects/equipment-add-bar";
import { UnifiedAddDialog, type UnifiedAddKind } from "@/components/projects/unified-add-dialog";
import { SubHireOrderDialog } from "@/components/projects/sub-hire-order-dialog";
import { EQUIPMENT_COLUMNS, equipmentRowModel } from "@/lib/equipment-row-model";
import { InlineEditablePrice, InlineEditableQuantity } from "@/components/projects/line-item-inline-cells";
import { BulkBar } from "@/components/ui/bulk-bar";
import { BulkDeleteDialog } from "@/components/ui/bulk-delete-dialog";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { useNativeEquipmentTab } from "@/hooks/use-native-equipment-tab";
import { updateLineItemFromPayload, useLineItemWrites } from "@/hooks/use-line-item-writes";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { computeInlineLineItemPayload, type InlineLineItemPatch } from "@/lib/line-item-edit-payload";
import { buildGearLineActions } from "@/lib/row-actions/gear-line";
import { buildBulkEquipmentActions } from "@/lib/row-actions/bulk-equipment";
import type { CategoryData, LineItemData } from "@/components/projects/equipment-rows";
import type { OverbookedInfo } from "@/lib/overbooking-core";
import type { LineRowData } from "@/lib/primitives/types";

/**
 * Wizard step 2, What: the Equipment tab's search-first add (the SAME
 * `EquipmentAddBar`) pointed at the draft, and the draft's lines as the Equipment
 * tab's own rows: `equipmentRowModel` for the title, flags and facts (so `short n`
 * and `unpriced` read the same), `buildGearLineActions` for the row ⋯ (a handler a
 * draft does not have is absent, never dead), the same inline qty/price cells and
 * the same write (`updateLineItemFromPayload`), `BulkBar` + `buildBulkEquipmentActions`
 * for the ticks. Sub-hire, custom and sale add in place through the Equipment tab's own `UnifiedAddDialog` / `SubHireOrderDialog` (the same writes, pointed at the draft).
 */
export interface WizardLines {
  lines: LineItemData[];
  overbooked: Record<string, OverbookedInfo>;
  total: number;
  isLoading: boolean;
  categories: CategoryData[];
}

/** The draft's top-level gear lines, shared by the What and Review steps. */
export function useWizardLines(draftId: string | undefined, orgId: string | undefined): WizardLines {
  const tab = useNativeEquipmentTab(draftId, orgId);
  const lines = [...tab.uncategorizedItems, ...tab.categories.flatMap((c) => c.lineItems ?? [])].filter((l) => !l.isKitChild);
  const total = lines.reduce((sum, l) => sum + (Number(l.lineTotal) || 0), 0);
  return { lines, overbooked: tab.overbookedMap, total, isLoading: tab.isLoading, categories: tab.categories as CategoryData[] };
}

// A draft has no stage, availability-by-asset or discount columns: the Equipment tab's own qty, unit and total.
const COLUMNS = EQUIPMENT_COLUMNS.filter((c) => c.id === "qty" || c.id === "unit" || c.id === "total");
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

type LinePatch = Exclude<InlineLineItemPatch, { field: "discountPercent" }>;

/** One inline edit; an out-of-stock refusal is the quantity cell's own prompt, so only other errors toast. */
function editLine(writes: ReturnType<typeof useLineItemWrites>, item: LineItemData, patch: LinePatch) {
  const allowOverbook = patch.field === "quantity" ? patch.allowOverbook : false;
  return updateLineItemFromPayload(writes, item.id, computeInlineLineItemPayload(item, patch) as unknown as Record<string, unknown>, allowOverbook).catch((e: Error) => {
    if (!/INSUFFICIENT_STOCK/.test(e.message)) toast.error(e.message);
    throw e;
  });
}

/** Remove lines through the one bulk write; one toast names what was removed and skipped, an error toasts instead. */
async function removeLines(writes: ReturnType<typeof useLineItemWrites>, ids: string[], onDone: () => void) {
  try {
    const r = await writes.removeMany(ids);
    onDone();
    toast.success(`Removed ${r.removed} line${r.removed === 1 ? "" : "s"}${r.skipped ? `, ${r.skipped} skipped` : ""}`);
  } catch (e) {
    toast.error((e as Error).message);
  }
}

export function StepWhat({ draftId, orgId, data }: { draftId: string | undefined; orgId: string | undefined; data: WizardLines }) {
  const writes = useLineItemWrites();
  const { formatCurrency } = useFormatters();
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  // Sub-hire / Custom / Sale add in place through the Equipment tab's own dialogs, pointed at the draft.
  const [addKind, setAddKind] = useState<UnifiedAddKind | null>(null);
  const [subHireId, setSubHireId] = useState<string | null>(null);
  const { lines, overbooked } = data;

  const edit = (item: LineItemData, patch: LinePatch) => editLine(writes, item, patch);

  const rows: LineRowData[] = lines.map((item) => {
    const model = equipmentRowModel(item, { overbooked: overbooked[item.id] });
    return {
      id: item.id, kind: model.kind, title: model.title, subtitle: model.subtitle, tags: model.tags,
      glyphs: model.glyphs, flags: model.flags, facts: model.facts,
      cells: {
        qty: <InlineEditableQuantity value={item.quantity} onSave={(next, allowOverbook) => edit(item, { field: "quantity", value: next, allowOverbook })} />,
        unit: <InlineEditablePrice value={num(item.unitPrice)} onSave={(next) => edit(item, { field: "unitPrice", value: next })} />,
      },
      menu: buildGearLineActions({ ...item, title: model.title }, { onRemove: () => setConfirmIds([item.id]) }),
    };
  });
  const selection = useRowSelection(visibleRowIds([{ section: { id: "lines", title: "Lines" }, rows, headless: true }]));

  if (!draftId) {
    return <p className="text-ui-text text-muted">Name the job on the first step and its draft starts, then add gear here.</p>;
  }
  const remove = async (ids: string[]) => {
    setRemoving(true);
    try {
      await removeLines(writes, ids, selection.clear);
    } finally {
      setRemoving(false);
      setConfirmIds(null);
    }
  };

  return (
    <div className="space-y-4">
      <EquipmentAddBar
        projectId={draftId}
        orgId={orgId}
        invalidate={() => {}}
        onOpenDialog={(kind) => setAddKind(kind)}
      />
      <UnifiedAddDialog
        open={addKind != null}
        onOpenChange={(o) => !o && setAddKind(null)}
        kind={addKind ?? "own-stock"}
        onKindChange={setAddKind}
        projectId={draftId}
        categories={data.categories}
        onInvalidate={() => {}}
        onSubHireCreated={(id) => {
          setAddKind(null);
          setTimeout(() => setSubHireId(id), 0);
        }}
      />
      <SubHireOrderDialog projectId={draftId} open={subHireId != null} onOpenChange={(o) => !o && setSubHireId(null)} subHireId={subHireId} />
      {rows.length === 0 ? (
        <p className="text-ui-text text-muted">No gear yet. Search a model or kit above and press Enter to add it.</p>
      ) : (
        <>
          <LineRowList rows={rows} columns={COLUMNS} selection={selection} />
          <p className="font-mono text-caption text-muted">
            {rows.length} line{rows.length === 1 ? "" : "s"} · Totals {formatCurrency(data.total, { cents: false })}
          </p>
        </>
      )}
      <BulkBar
        noun="line"
        selection={selection}
        actions={buildBulkEquipmentActions([], { onDelete: () => setConfirmIds([...selection.selected]) })}
      />
      <BulkDeleteDialog
        open={confirmIds != null}
        onOpenChange={(o) => !o && setConfirmIds(null)}
        title="Remove from this job"
        description="The selected lines come off the draft job. Kit and accessory members go with their parent."
        count={confirmIds?.length ?? 0}
        itemLabel="line"
        confirmLabel={`Remove ${confirmIds?.length ?? 0} line${confirmIds?.length === 1 ? "" : "s"}`}
        pending={removing}
        onConfirm={() => void remove(confirmIds ?? [])}
      />
    </div>
  );
}
