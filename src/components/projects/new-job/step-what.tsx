"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useFormatters } from "@/components/providers/format-provider";
import { EquipmentAddBar } from "@/components/projects/equipment-add-bar";
import { UnifiedAddDialog, type UnifiedAddKind } from "@/components/projects/unified-add-dialog";
import { SubHireOrderDialog } from "@/components/projects/sub-hire-order-dialog";
import { SubHireShortDialog } from "@/components/schedule/sub-hire-short-dialog";
import { EQUIPMENT_COLUMNS, equipmentRowModel } from "@/lib/equipment-row-model";
import { InlineEditablePrice, InlineEditableQuantity } from "@/components/projects/line-item-inline-cells";
import { BulkBar } from "@/components/ui/bulk-bar";
import { BulkDeleteDialog } from "@/components/ui/bulk-delete-dialog";
import { LineRowList, visibleRowIds, type LineRowListSection } from "@/components/ui/line-row";
import { useNativeEquipmentTab } from "@/hooks/use-native-equipment-tab";
import { updateLineItemFromPayload, useLineItemWrites } from "@/hooks/use-line-item-writes";
import { useProjectGroupWrites } from "@/hooks/use-project-groups-writes";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { useCanDo } from "@/lib/use-permissions";
import { computeInlineLineItemPayload, type InlineLineItemPatch } from "@/lib/line-item-edit-payload";
import { buildGearLineActions } from "@/lib/row-actions/gear-line";
import { buildGroupActions } from "@/lib/row-actions/group";
import { buildBulkEquipmentActions } from "@/lib/row-actions/bulk-equipment";
import type { CategoryData, GroupData, LineItemData } from "@/components/projects/equipment-row-types";
import type { OverbookedInfo } from "@/lib/overbooking-core";
import type { LineRowData } from "@/lib/primitives/types";
import { sectionLines, shortModels, wizardSections, type WizardSection } from "./wizard-sections";
import { useWizardGroups } from "./use-wizard-groups";

/**
 * Wizard step 2, What: the Equipment tab's search-first add (the SAME
 * `EquipmentAddBar`, plus the `Groups` kind) pointed at the draft, and the draft's lines as the Equipment
 * tab's own rows under their category heads: `equipmentRowModel` for the title, flags and facts (so `short n`
 * and `unpriced` read the same), `buildGearLineActions` for the row ⋯ (a handler a draft does not have is
 * absent, never dead), the same inline qty/price cells and the same write (`updateLineItemFromPayload`),
 * `BulkBar` + `buildBulkEquipmentActions` for the ticks (`Sub-hire n short` opens the Schedule's one batch
 * cover dialog on the draft). Sub-hire, custom and sale add in place through the Equipment tab's own
 * `UnifiedAddDialog` / `SubHireOrderDialog` (the same writes, pointed at the draft).
 */
export interface WizardLines {
  lines: LineItemData[];
  sections: WizardSection[];
  overbooked: Record<string, OverbookedInfo>;
  total: number;
  isLoading: boolean;
  categories: CategoryData[];
}

/** The draft's top-level gear lines (loose and in groups), shared by the What and Review steps. */
export function useWizardLines(draftId: string | undefined, orgId: string | undefined): WizardLines {
  const tab = useNativeEquipmentTab(draftId, orgId);
  const sections = wizardSections(tab.categories as CategoryData[], tab.uncategorizedItems, tab.uncategorizedProjectGroups);
  const lines = sectionLines(sections);
  const total = lines.reduce((sum, l) => sum + (Number(l.lineTotal) || 0), 0);
  return { lines, sections, overbooked: tab.overbookedMap, total, isLoading: tab.isLoading, categories: tab.categories as CategoryData[] };
}

// A draft has no stage, availability-by-asset or discount columns: the Equipment tab's own qty, unit and total.
const COLUMNS = EQUIPMENT_COLUMNS.filter((c) => c.id === "qty" || c.id === "unit" || c.id === "total");
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

type LinePatch = Exclude<InlineLineItemPatch, { field: "discountPercent" }>;
type LineWrites = ReturnType<typeof useLineItemWrites>;
type GroupWrites = ReturnType<typeof useProjectGroupWrites>;

/** One inline edit; an out-of-stock refusal is the quantity cell's own prompt, so only other errors toast. */
function editLine(writes: LineWrites, item: LineItemData, patch: LinePatch) {
  const allowOverbook = patch.field === "quantity" ? patch.allowOverbook : false;
  return updateLineItemFromPayload(writes, item.id, computeInlineLineItemPayload(item, patch) as unknown as Record<string, unknown>, allowOverbook).catch((e: Error) => {
    if (!/INSUFFICIENT_STOCK/.test(e.message)) toast.error(e.message);
    throw e;
  });
}

/** Remove lines through the one bulk write; one toast names what was removed and skipped, an error toasts instead. */
async function removeLines(writes: LineWrites, ids: string[], onDone: () => void) {
  try {
    const r = await writes.removeMany(ids);
    onDone();
    toast.success(`Removed ${r.removed} line${r.removed === 1 ? "" : "s"}${r.skipped ? `, ${r.skipped} skipped` : ""}`);
  } catch (e) {
    toast.error((e as Error).message);
  }
}

/** The sections as `LineRowList` sections: a category head with its count, each group a nested head over its members. */
function whatSections(writes: LineWrites, data: WizardLines, onRemoveLine: (id: string) => void, onRemoveGroup: (g: GroupData) => void): LineRowListSection[] {
  const rowOf = (item: LineItemData): LineRowData => {
    const model = equipmentRowModel(item, { overbooked: data.overbooked[item.id] });
    const edit = (patch: LinePatch) => editLine(writes, item, patch);
    return {
      id: item.id, kind: model.kind, title: model.title, subtitle: model.subtitle, kindTag: model.kindTag,
      // No Availability column here, so a flag the Equipment tab keeps for the phone (`Short n`) shows everywhere.
      flags: model.flags.map((f) => ({ ...f, phoneOnly: undefined })), facts: model.facts,
      cells: {
        qty: <InlineEditableQuantity value={item.quantity} onSave={(next, allowOverbook) => edit({ field: "quantity", value: next, allowOverbook })} />,
        unit: <InlineEditablePrice value={num(item.unitPrice)} onSave={(next) => edit({ field: "unitPrice", value: next })} />,
      },
      menu: buildGearLineActions({ ...item, title: model.title }, { onRemove: () => onRemoveLine(item.id) }),
    };
  };
  return data.sections.flatMap((s): LineRowListSection[] => [
    { section: { id: s.id, title: s.title, count: s.lines.length + s.groups.reduce((n, g) => n + (g.lineItems?.length ?? 0), 0) }, rows: s.lines.map(rowOf) },
    ...s.groups.map((g): LineRowListSection => {
      const members = (g.lineItems ?? []).filter((l) => !l.isKitChild);
      return {
        section: {
          id: `grp-${g.id}`, title: g.title, kindTag: { label: `Group · ${members.length}`, tone: "blue" }, depth: 1,
          amount: num(g.price),
          menu: buildGroupActions({ title: g.title }, { onRemove: () => onRemoveGroup(g) }),
        },
        rows: members.map(rowOf),
      };
    }),
  ]);
}

/** What the `Sub-hire n short` batch cover needs: the ticked short lines per model. Absent when the caller cannot create sub-hires. */
function useShortCover(data: WizardLines, selected: ReadonlySet<string>, draft: { id: string; name: string; number: string }) {
  const canSubHire = useCanDo("subHire", "create");
  const models = shortModels(data.lines.filter((l) => selected.has(l.id)), data.overbooked, draft);
  return { canSubHire, models, units: models.reduce((n, m) => n + m.qty, 0) };
}

/** The two removals a draft offers and their confirms: lines through the one bulk write, a group through its own delete (its lines stay). */
function useRemovals(writes: LineWrites, groupWrites: GroupWrites) {
  const [lineIds, setLineIds] = useState<string[] | null>(null);
  const [group, setGroup] = useState<GroupData | null>(null);
  const [removing, setRemoving] = useState(false);
  const run = async (task: () => Promise<unknown>, done: () => void) => {
    setRemoving(true);
    try {
      await task();
    } finally {
      setRemoving(false);
      done();
    }
  };
  const deleteGroup = (g: GroupData) =>
    groupWrites.remove(g.id).then(
      () => void toast.success(`Deleted group ${g.title} · its lines stay on the job`),
      (e: Error) => void toast.error(e.message),
    );
  return {
    lineIds, group, removing,
    askLines: setLineIds, askGroup: setGroup,
    removeLines: (ids: string[], onDone: () => void) => run(() => removeLines(writes, ids, onDone), () => setLineIds(null)),
    removeGroup: (g: GroupData) => run(() => deleteGroup(g), () => setGroup(null)),
  };
}

/** The confirms for `Remove n lines` and `Delete group`. */
function RemoveDialogs({ r, onRemoved }: { r: ReturnType<typeof useRemovals>; onRemoved: () => void }) {
  const n = r.lineIds?.length ?? 0;
  return (
    <>
      <BulkDeleteDialog
        open={r.lineIds != null}
        onOpenChange={(o) => !o && r.askLines(null)}
        title="Remove from this job"
        description="The selected lines come off the draft job. Kit and accessory members go with their parent."
        count={n}
        itemLabel="line"
        confirmLabel={`Remove ${n} line${n === 1 ? "" : "s"}`}
        pending={r.removing}
        onConfirm={() => void r.removeLines(r.lineIds ?? [], onRemoved)}
      />
      <BulkDeleteDialog
        open={r.group != null}
        onOpenChange={(o) => !o && r.askGroup(null)}
        title="Delete this group"
        description="The group goes; its lines stay on the job, ungrouped, with their own prices."
        count={1}
        itemLabel="group"
        confirmLabel="Delete group"
        pending={r.removing}
        onConfirm={() => r.group && void r.removeGroup(r.group)}
      />
    </>
  );
}

/** Sub-hire / Custom / Sale add in place through the Equipment tab's own dialogs, pointed at the draft. */
function AddDialogs({ draftId, categories, kind, onKind }: { draftId: string; categories: CategoryData[]; kind: UnifiedAddKind | null; onKind: (k: UnifiedAddKind | null) => void }) {
  const [subHireId, setSubHireId] = useState<string | null>(null);
  return (
    <>
      <UnifiedAddDialog
        open={kind != null}
        onOpenChange={(o) => !o && onKind(null)}
        kind={kind ?? "own-stock"}
        onKindChange={onKind}
        projectId={draftId}
        categories={categories}
        onInvalidate={() => {}}
        onSubHireCreated={(id) => {
          onKind(null);
          setTimeout(() => setSubHireId(id), 0);
        }}
      />
      <SubHireOrderDialog projectId={draftId} open={subHireId != null} onOpenChange={(o) => !o && setSubHireId(null)} subHireId={subHireId} />
    </>
  );
}

interface StepWhatProps {
  draftId: string | undefined;
  orgId: string | undefined;
  data: WizardLines;
  /** The draft's name and number, for the sub-hire cover dialog. */
  draftName?: string;
  draftNumber?: string;
  /** Rental days the lines are priced for (the footer's `priced for n days`); null = no dates. */
  days?: number | null;
  /** The server's own subtotal for the draft (groups and all); the lines' own sum when absent. */
  hireTotal?: number;
}

export function StepWhat(props: StepWhatProps) {
  if (!props.draftId) {
    return <p className="text-ui-text text-muted">Name the job on the first step and its draft starts, then add gear here.</p>;
  }
  return <WhatBody {...props} draftId={props.draftId} />;
}

function WhatBody({ draftId, orgId, data, draftName = "", draftNumber = "", days = null, hireTotal }: StepWhatProps & { draftId: string }) {
  const writes = useLineItemWrites();
  const groups = useWizardGroups(draftId, orgId);
  const removals = useRemovals(writes, useProjectGroupWrites());
  const [addKind, setAddKind] = useState<UnifiedAddKind | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  const sections = whatSections(writes, data, (id) => removals.askLines([id]), removals.askGroup);
  const selection = useRowSelection(visibleRowIds(sections));
  const cover = useShortCover(data, selection.selected, { id: draftId, name: draftName, number: draftNumber });

  return (
    <div className="space-y-4">
      <EquipmentAddBar projectId={draftId} orgId={orgId} invalidate={() => {}} onOpenDialog={setAddKind} groups={groups} />
      <AddDialogs draftId={draftId} categories={data.categories} kind={addKind} onKind={setAddKind} />
      <WhatList data={data} sections={sections} selection={selection} days={days} hireTotal={hireTotal} />
      <BulkBar
        noun="line"
        selection={selection}
        actions={buildBulkEquipmentActions([], {
          onSubHireShort: cover.canSubHire ? () => setCoverOpen(true) : undefined,
          subHireShortCount: cover.units,
          onDelete: () => removals.askLines([...selection.selected]),
        })}
      />
      <SubHireShortDialog models={coverOpen ? cover.models : null} onClose={() => setCoverOpen(false)} onDone={selection.clear} />
      <RemoveDialogs r={removals} onRemoved={selection.clear} />
    </div>
  );
}

/** The lines under their category heads, or the calm empty sentence, then the footer line. */
function WhatList({ data, sections, selection, days, hireTotal }: {
  data: WizardLines;
  sections: LineRowListSection[];
  selection: ReturnType<typeof useRowSelection>;
  days: number | null;
  hireTotal: number | undefined;
}) {
  const { formatCurrency } = useFormatters();
  if (sections.length === 0) {
    return <p className="text-ui-text text-muted">No gear yet. Search a model or kit above and press Enter to add it.</p>;
  }
  const n = data.lines.length;
  return (
    <>
      <LineRowList sections={sections} columns={COLUMNS} selection={selection} />
      <p className="font-mono text-caption text-muted">
        {n} line{n === 1 ? "" : "s"} · Totals {formatCurrency(hireTotal ?? data.total, { cents: false })}
        {days ? ` · priced for ${days} day${days === 1 ? "" : "s"}` : ""}
      </p>
    </>
  );
}
