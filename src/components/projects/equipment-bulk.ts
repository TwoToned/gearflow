/**
 * The Equipment tab's selection, turned into what the bulk bar needs (spec
 * §7.5). Pure: the tab hands in its trees and the selected row ids; this
 * returns the builder's rows and the lines the shortfall queue walks.
 */
import type { BulkEquipmentRow } from "@/lib/row-actions/bulk-equipment";
import type { OverbookedMap, EquipmentSummaryInput } from "./equipment-summary";
import type { LineItemData } from "./equipment-row-types";
import { isHiddenFromList } from "./equipment-rows";
import { isTextLine } from "../../../convex/lib/textLine";

export interface IndexedLine {
  item: LineItemData;
  /** A member of a Project Group. */
  inGroup: boolean;
}

/** Every selectable top-level line by id (loose lines and Project Group members); a text line is never selectable. */
export function indexSelectableLines(input: Omit<EquipmentSummaryInput, "overbookedMap">): Map<string, IndexedLine> {
  const out = new Map<string, IndexedLine>();
  const add = (items: LineItemData[] | undefined, inGroup: boolean) => {
    for (const item of items ?? []) if (!isHiddenFromList(item) && !isTextLine(item)) out.set(item.id, { item, inGroup });
  };
  for (const cat of input.categories) {
    add(cat.lineItems, false);
    for (const g of cat.groups) add(g.lineItems, true);
  }
  add(input.uncategorizedItems, false);
  for (const g of input.orphanProjectGroups) add(g.lineItems, true);
  return out;
}

/** A top-level model-backed line that is short of stock and not itself a sub-hire/child. */
export function canSubHireShortfall(
  item: LineItemData,
  over?: { overBy: number; inherited?: boolean } | null,
): boolean {
  return !!over && over.overBy > 0 && !over.inherited && !!item.modelId && !item.isKitChild && item.subHireId == null;
}

export interface SelectedBulk {
  rows: BulkEquipmentRow[];
  /** Selected lines that can be sub-hired for their shortfall, with the units short. */
  shortfalls: Array<{ item: LineItemData; short: number }>;
}

export function selectedBulk(
  ids: string[],
  index: Map<string, IndexedLine>,
  overbookedMap: OverbookedMap,
  canSubHire: boolean,
): SelectedBulk {
  const rows: BulkEquipmentRow[] = [];
  const shortfalls: SelectedBulk["shortfalls"] = [];
  for (const id of ids) {
    const entry = index.get(id);
    if (!entry) continue;
    const { item, inGroup } = entry;
    const over = item.subHireId != null ? undefined : overbookedMap[id];
    const eligible = canSubHire && canSubHireShortfall(item, over);
    if (eligible) shortfalls.push({ item, short: over!.overBy });
    rows.push({
      type: item.type,
      modelId: item.modelId,
      isKitChild: item.isKitChild,
      excludeFromRoi: item.excludeFromRoi,
      isCustomItem: item.isCustomItem,
      isContainerLineItem: item.isContainerLineItem,
      subHireId: item.subHireId,
      shortUnits: eligible ? over!.overBy : 0,
      inGroup,
    });
  }
  return { rows, shortfalls };
}
