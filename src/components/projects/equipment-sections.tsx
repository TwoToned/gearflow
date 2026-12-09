import * as React from "react";
import { PackageOpen, Undo2 } from "lucide-react";

import type { LineRowListSection } from "@/components/ui/line-row";
import { canEditAccessoryPlan } from "@/lib/accessory-plan-eligibility";
import { accessoryKeyOf, accessoryTierOf, perParentQuantity, removalNeedsReason } from "@/lib/accessory-plan-row";
import { EQUIPMENT_COLUMNS, equipmentRowModel, orderFlags, type EquipmentRowCtx } from "@/lib/equipment-row-model";
import { formatCurrency } from "@/lib/formatters";
import { canExcludeFromRoi } from "@/lib/roi";
import type { InlineLineItemPatch } from "@/lib/line-item-edit-payload";
import { isFilterActive, lineMatches, type EquipmentFilterState } from "@/lib/equipment-filter";
import { canConvertBackToInventory, canConvertToCustomUnit } from "@/lib/off-inventory";
import type { OverbookedInfo, StockPosition } from "@/lib/overbooking-core";
import { ROLLUP_SUBTOTAL_LABEL } from "@/lib/category-pricing-display";
import type { ActionItem, ActionMenuSpec, FactColumn, LineRowData, LineRowSectionData, RowFlag, RowSelection } from "@/lib/primitives/types";
import { buildCategoryActions } from "@/lib/row-actions/category";
import { buildAccessoryRowActions } from "@/lib/row-actions/accessory";
import { buildKitMemberActions, kitMemberHasQuantity } from "@/lib/row-actions/kit-member";
import { buildGearLineActions, type GearLineActionCtx } from "@/lib/row-actions/gear-line";
import { buildGroupActions } from "@/lib/row-actions/group";
import { INTERNAL_LABEL, internalSourceLabel } from "@/lib/vocabulary";
import { buildSubHireActions } from "@/lib/row-actions/subhire";
import { buildTextLineActions } from "@/lib/row-actions/text-line";
import { isTextLine } from "../../../convex/lib/textLine";
import type { CustomUnitContextValue } from "./custom-unit-context";
import { toCustomUnitLine } from "./equipment-row-descriptors";
import type { CategoryData, GroupData, LineItemData, MixedGroupSlot, SubHireGroupData } from "./equipment-row-types";
import type { GroupInlinePricePatch } from "./equipment-rows";
import { isHiddenFromList } from "./equipment-rows";
import type { SortableMeta } from "./equipment-list-dnd";
import type { EquipmentRowEditorTarget } from "./equipment-row-editor";
import { lineGrossAmount } from "@/lib/discount-mode";
import { AccessoryIncludedToggle, CellFigure, CommentButton, GroupDisclosureEye, StageCell, type CommentTarget } from "./equipment-row-extras";
import { canSubHireShortfall } from "./equipment-bulk";
import { groupAmount, marginPercent, summarizeCategory } from "./equipment-summary";
import { InlineEditableDiscount, InlineEditablePercent, InlineEditablePrice, InlineEditableQuantity, InlineEditableText } from "./line-item-inline-cells";
import { TEXT_LINE_MAX } from "../../../convex/lib/textLine";
import { canDiscloseGroupChild } from "@/lib/group-child-disclosure";

/**
 * Turns the reconstructed Equipment data into `LineRowList` sections (spec
 * §7.1). Pure apart from the JSX in `cells`: every handler is the tab's own
 * closure, so nothing here writes anything.
 *
 * Shape: one section per category, its Project Groups / sub-hire groups as
 * depth-1 sections, and an Uncategorised section. A category's loose lines and
 * groups interleave in the user's stored order, so loose lines that follow a
 * group become a HEADLESS section (rows, no head) rather than being reordered.
 */

const COST_COLUMN: FactColumn = { id: "cost", header: "Cost", align: "end", nowrap: true };
const MARGIN_COLUMN: FactColumn = { id: "margin", header: "Margin", align: "end", nowrap: true };

/**
 * The list's columns (spec §7.1): Availability · Qty · Unit · [Cost · Margin when `Show cost & margin`] · Total.
 * The discount is not a column: it sits under Unit (`+ Discount` on hover, `−10%` once set); the stage is a word
 * in the Item cell.
 */
export function equipmentColumns(showCost: boolean): FactColumn[] {
  return EQUIPMENT_COLUMNS.flatMap((c) => (c.id === "total" && showCost ? [COST_COLUMN, MARGIN_COLUMN, c] : [c]));
}

/** A margin under 15% reads as a warning (the prototype's rule). */
const LOW_MARGIN_PERCENT = 15;

// Cents when the figure has them (`$37.50`), never rounded next to the tab's to-the-cent unit prices.
const money = (n: number) => formatCurrency(n, undefined, { cents: "whenNeeded" });

interface Placement {
  categoryId?: string;
  groupId?: string;
}

export interface EquipmentHandlers {
  editLine: (item: LineItemData, placement: Placement) => void;
  /** Phone only: a row tap opens the row editor sheet (absent = the tap opens the edit dialog). */
  openRowEditor?: (target: EquipmentRowEditorTarget) => void;
  moveLineToCategory: (id: string, initialCategoryId?: string) => void;
  moveLineToGroup: (id: string, initialGroupId?: string) => void;
  editAccessories: (item: LineItemData) => void;
  /** Opens the shortfall → sub-hire sheet for a line that is `short` units over stock. */
  /** Absent when the member cannot create sub-hire orders: the row then has no shortfall action. */
  subHireShortfall?: (item: LineItemData, short: number) => void;
  removeLine: (id: string) => void;
  /** `Mark optional` / `Make it count`: absent when the member cannot edit lines. */
  toggleLineOptional?: (item: LineItemData) => void;
  /** A from-fleet sale's `Un-sell`: absent without `asset:update` + line edit. */
  unsellLine?: (item: LineItemData) => void;
  /** A new-stock sale's `Sell from the rental fleet…` (before it is prepped): absent without `asset:update` + line edit. */
  sellFromFleet?: (item: LineItemData) => void;
  /** A kit member on THIS job (`kitMemberWrites`, exact Undo): a bulk member's quantity, and taking a member off. Absent without `manage_line_items`. */
  setKitMemberQuantity?: (member: LineItemData, quantity: number) => Promise<unknown>;
  removeKitMember?: (member: LineItemData) => void;
  /** `Duplicate` and a kit line's `Sync members from the kit` (BK-E writes); absent without `manage_line_items`. */
  duplicateLine?: (item: LineItemData) => void;
  /** A group member's `Charge as extra` / `Include in bundle` (the dedicated write, exact Undo); absent when the caller cannot edit lines or the job's pricing is locked. */
  setChargeAsExtra?: (item: LineItemData, extra: boolean) => void;
  syncKit?: (item: LineItemData) => void;
  /** A kit line's `Price by members` / `Price as one kit price` (the dedicated write, exact Undo). */
  setKitPricing?: (item: LineItemData, to: "ITEMIZED" | "KIT_PRICE") => void;
  /** `Comment` (opens the line's thread) and `Rename` (a custom line or a group member); absent = no menu entry. */
  commentOn?: (item: LineItemData) => void;
  renameLine?: (item: LineItemData) => void;
  /** Accessory rows (spec §7.2), all through the parent's ONE accessory plan write; absent = the member cannot edit the plan. */
  takeOffAccessory?: (parent: LineItemData, child: LineItemData) => void;
  /** `Packs into…` on an accessory row: the packing tab's one `planInto` for that one line; absent = no entry. */
  planAccessory?: (child: LineItemData, target: { id: string; label: string } | null) => void;
  putBackAccessory?: (parent: LineItemData, key: string) => void;
  inlineUpdate: (item: LineItemData, patch: InlineLineItemPatch) => Promise<unknown>;
  toggleLinePriceReveal: (item: LineItemData) => void;
  toggleLineDisclosure: (item: LineItemData) => void;
  toggleLineRoi: (item: LineItemData) => void;
  /** `Mark internal` / `Make it billable` on a line, a Project Group or a category (`setInternalNative`, exact Undo); absent when the member cannot edit lines. */
  toggleLineInternal?: (item: LineItemData) => void;
  toggleGroupInternal?: (group: GroupData) => void;
  toggleCategoryInternal?: (cat: CategoryData) => void;
  /** Absent when the member cannot link tasks: the row then has no `Attach to a task…` action. */
  attachToTask?: (item: LineItemData) => void;
  setMarker: (id: string, status: "needs_review" | "follow_up" | "resolved") => void;
  reportIssue: (item: LineItemData) => void;
  editInOrder: (subHireId: string) => void;
  /** Sub-hire row verbs, each over an existing sub-hire write; absent = the member cannot do it. */
  confirmOrder?: (subHireId: string) => void;
  toggleSubHireShowOnQuote?: (group: SubHireGroupData) => void;
  toggleSubHireShowOnDocs?: (group: SubHireGroupData) => void;
  duplicateOrder?: (subHireId: string) => void;
  removeSubHireItem?: (item: LineItemData) => void;
  // categories
  setCategoryCollapsed: (id: string, collapsed: boolean) => void;
  renameCategory: (cat: CategoryData) => void;
  removeCategory: (cat: CategoryData) => void;
  setPricingDisplay: (cat: CategoryData, next: "ITEMISED" | "ROLLUP") => void;
  /** Absent when the member cannot reorder; the head then has no Move up / Move down. */
  moveCategory?: (cat: CategoryData, direction: "up" | "down") => void;
  addToTarget: (target: { categoryId?: string; groupId?: string; label: string }, kind: "own-stock" | "kit" | "custom") => void;
  // project groups
  toggleGroup: (id: string) => void;
  editGroup: (group: GroupData) => void;
  editGroupPrice: (group: GroupData) => void;
  removeGroup: (group: GroupData, itemCount: number) => void;
  saveGroupAsTemplate: (group: GroupData) => void;
  moveGroup: (group: GroupData) => void;
  toggleGroupPriceReveal: (group: GroupData) => void;
  inlineGroupPrice: (group: GroupData, patch: GroupInlinePricePatch) => Promise<unknown>;
  // sub-hire groups
  editSubHirePrice: (group: SubHireGroupData) => void;
  moveSubHireGroup: (group: SubHireGroupData) => void;
  inlineSubHirePrice: (group: SubHireGroupData, patch: { cost?: number | null; charge?: number | null }) => Promise<unknown>;
  // text lines + category subtitles (FEATUREDOCS/10); each absent = the member cannot edit lines = no verb.
  /** The desktop inline editor's save (`editTextLineNative`, exact Undo); blank is refused, never saved. */
  editTextInline?: (item: LineItemData, text: string) => Promise<unknown>;
  /** `Edit text…` and the phone row tap: the edit dialog. */
  openTextLine?: (item: LineItemData) => void;
  removeTextLine?: (item: LineItemData) => void;
  /** `Add a text line…` on a category or group head: the add dialog aimed there. */
  addTextLine?: (target: { categoryId?: string; groupId?: string; label: string }) => void;
  /** `Add a subtitle…` / `Edit subtitle…` on a category head. */
  editCategorySubtitle?: (cat: CategoryData) => void;
}

export interface EquipmentSectionsInput {
  categories: CategoryData[];
  uncategorizedItems: LineItemData[];
  orphanProjectGroups: GroupData[];
  orphanSubHireGroups: SubHireGroupData[];
  collapsedCategories: ReadonlySet<string>;
  expandedGroups: ReadonlySet<string>;
  pendingRemovalIds: ReadonlySet<string>;
  overbookedMap: Record<string, OverbookedInfo>;
  /** `free of total` per line from the same sweep (the Availability cell's `2 of 10 free`). */
  stockMap?: Record<string, StockPosition>;
  /** Packing-case labels by case id, for the planned-case chip. */
  caseLabels?: ReadonlyMap<string, string>;
  /** The job's cases (label + sealed), for an accessory's `Packs into…`. */
  caseRefs?: ReadonlyArray<{ id: string; label: string; sealed?: boolean }>;
  markerByTarget?: Map<string, { status: string; reason?: string }>;
  draftSubHireIds: ReadonlySet<string>;
  moneyLocked: boolean;
  canDrag: boolean;
  showCost: boolean;
  customUnit?: CustomUnitContextValue | null;
  /** Discussion badges (per line and per Project Group); absent = none rendered. */
  comments?: CommentTarget;
  /** Find + Filter (`?q=` / `?filter=`); absent or inactive = every line shows. */
  filter?: EquipmentFilterState;
  /** Kits on this job that have at least one extra: a kit line offers `Edit accessories` only then. */
  kitsWithAccessories?: ReadonlySet<string>;
  handlers: EquipmentHandlers;
}

export interface EquipmentSections {
  sections: LineRowListSection[];
  /** Sortable metadata by LINE id (`row.id`) and by SECTION id, read by `wrapRow` / `wrapSection`. */
  rowMeta: Map<string, SortableMeta>;
  sectionMeta: Map<string, SortableMeta>;
}

type Ctx = EquipmentSectionsInput & {
  rowMeta: Map<string, SortableMeta>;
  sectionMeta: Map<string, SortableMeta>;
};

/** The ONE eligibility predicate, fed the kit's extras fact known here (a row alone cannot tell). */
const canEditPlan = (c: Ctx, item: LineItemData) =>
  canEditAccessoryPlan({ ...item, kitHasAccessories: !!item.kitId && !!c.kitsWithAccessories?.has(item.kitId) });
const liId = (id: string) => `li-${id}`;
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));
const isVisible = (c: Ctx, i: LineItemData) => !isHiddenFromList(i) && !c.pendingRemovalIds.has(i.id);

/** Find + Filter for one line; `inRollup` is its own category's combined-price state. */
function passesFilter(c: Ctx, i: LineItemData, inRollup: boolean): boolean {
  if (!c.filter || !isFilterActive(c.filter)) return true;
  const marker = c.markerByTarget?.get(i.id);
  return lineMatches(i, c.filter, {
    over: i.subHireId != null ? undefined : c.overbookedMap[i.id],
    inRollup,
    hasOpenMarker: !!marker && marker.status !== "resolved",
  });
}

/** A sub-hire group answers Find by its words, and every filter but `Sub-hire` with no. */
function subHireGroupPasses(c: Ctx, g: SubHireGroupData): boolean {
  const f = c.filter;
  if (!f || !isFilterActive(f)) return true;
  if (f.filter !== "all" && f.filter !== "subhire") return false;
  const q = f.q.trim().toLowerCase();
  return !q || [g.title, g.subHire.supplier?.name, g.subHire.orderNumber].some((t) => !!t && t.toLowerCase().includes(q));
}

// ─── gear lines ────────────────────────────────────────────────────────────

function customUnitItems(item: LineItemData, c: Ctx, over?: OverbookedInfo | null): ActionItem[] {
  const cu = c.customUnit;
  if (!cu || cu.pendingLineIds.has(item.id)) return [];
  const line = toCustomUnitLine(item);
  const out: ActionItem[] = [];
  if (canConvertToCustomUnit(line, over)) {
    out.push({ key: "to-custom", label: "Convert 1 to custom item", group: "edit", icon: PackageOpen, onSelect: () => cu.convert(item.id) });
  }
  if (canConvertBackToInventory(line)) {
    out.push({ key: "to-inventory", label: "Convert 1 back to inventory", group: "edit", icon: Undo2, onSelect: () => cu.convertBack(item.id) });
  }
  return out;
}

/** `Internal`, muted, where an Internal row or group would print a price. */
const INTERNAL_WORD = <span className="text-table-cell text-muted">{INTERNAL_LABEL}</span>;

/** The unit cell: the price, with the discount under it (`+ Discount` on hover, `−10%` once set). */
function unitCell(item: LineItemData, c: Ctx, extra?: React.ReactNode): React.ReactNode {
  return (
    <div className="flex flex-col items-end gap-0.5">
      <InlineEditablePrice
        value={num(item.unitPrice)}
        disabled={c.moneyLocked}
        onSave={(next) => c.handlers.inlineUpdate(item, { field: "unitPrice", value: next })}
      />
      <InlineEditableDiscount
        discount={item.discount != null && Number(item.discount) > 0 ? Number(item.discount) : null}
        discountMode={item.discountMode}
        gross={lineGrossAmount({ unitPrice: num(item.unitPrice), quantity: item.quantity, duration: item.duration })}
        disabled={c.moneyLocked}
        onSave={(amount, mode) => c.handlers.inlineUpdate(item, { field: "discount", value: amount, discountMode: mode })}
      />
      {extra}
    </div>
  );
}

function lineCells(item: LineItemData, c: Ctx, model: ReturnType<typeof equipmentRowModel>): Record<string, React.ReactNode> {
  const editable = model.kind !== "container" && item.subHireGroupId == null;
  if (!editable) return {};
  return {
    qty: (
      <InlineEditableQuantity
        value={item.quantity}
        onSave={(next, allowOverbook) => c.handlers.inlineUpdate(item, { field: "quantity", value: next, allowOverbook })}
      />
    ),
    // An Internal line has no price to edit: the word stands where the price would be (Total prints the same word from its fact).
    unit: item.internal ? INTERNAL_WORD : unitCell(item, c),
  };
}

/** The serial indicator and the discussion badge, after the title (the phone's row sheet carries both). */
function titleExtras(item: LineItemData, c: Ctx, opts: { kitMember?: boolean; accessory?: boolean } = {}): React.ReactNode {
  return <StageCell item={item} comments={opts.kitMember || opts.accessory ? undefined : c.comments} kitMember={opts.kitMember} disableReassign={opts.accessory} />;
}

const caseLabelOf = (c: Ctx, item: LineItemData): string | undefined => {
  const id = item.plannedContainerId ?? (item.units ?? []).find((u) => u.containerId)?.containerId ?? null;
  return id ? c.caseLabels?.get(id) : undefined;
};

/** A kit-priced kit's member prints `in kit` where a price would be (prototype); an itemised kit's member keeps its own. */
const IN_KIT = <span className="text-table-cell text-muted">in kit</span>;

/**
 * A kit member (`↳`, under its kit): its serial, `in kit` in the money columns of a kit-priced kit, and (per job only,
 * owner decision 2026-12-01) an inline quantity for a bulk member and a `Remove from this kit on this job` ⋯, both
 * absent once the member has started in the warehouse.
 */
function kitChildRow(parent: LineItemData, k: LineItemData, c: Ctx): LineRowData {
  const inKit = !!parent.kitId;
  const m = equipmentRowModel(k);
  const h = inKit ? c.handlers : ({} as Partial<EquipmentHandlers>);
  const editQty = h.setKitMemberQuantity && kitMemberHasQuantity({ ...k, title: m.title });
  const remove = h.removeKitMember ? () => h.removeKitMember?.(k) : undefined;
  const cells: Record<string, React.ReactNode> = {
    ...(editQty ? { qty: <InlineEditableQuantity value={k.quantity} onSave={(next) => h.setKitMemberQuantity!(k, next)} /> } : {}),
    ...(inKit && parent.pricingMode === "KIT_PRICE" ? { unit: IN_KIT, total: IN_KIT } : {}),
  };
  return {
    cells: Object.keys(cells).length > 0 ? cells : undefined,
    menu: buildKitMemberActions({ ...k, title: m.title }, { onRemove: remove }),
    id: k.id,
    kind: "gear",
    // Equipment bulk verbs act on lines, never on a kit/accessory child.
    selectable: false,
    title: m.title,
    subtitle: m.subtitle,
    facts: { qty: m.facts.qty, unit: m.facts.unit, total: m.facts.total },
    titleExtras: titleExtras(k, c, { kitMember: true }),
  };
}

/** The accessory's circle label: what a click does. */
function circleLabel(title: string, tier: "DEFAULT" | "OPTIONAL", needsReason: boolean): string {
  if (tier === "OPTIONAL") return `Take ${title} off`;
  return needsReason ? `Remove ${title} (with a reason)` : `Remove ${title}`;
}

/** `×2 per unit`, then the planned case when there is one. */
function accessorySubtitle(parent: LineItemData, k: LineItemData, c: Ctx): string {
  const caseLabel = caseLabelOf(c, k);
  const per = `×${perParentQuantity(k, parent)} per ${parent.kitId ? "kit" : "unit"}`;
  return caseLabel ? `${per} · → ${caseLabel}` : per;
}

/** `Included` (a default) or `Added` (an optional someone opted into). */
function accessoryStateFlag(tier: "DEFAULT" | "OPTIONAL"): RowFlag {
  return tier === "OPTIONAL" ? { label: "Added", tone: "info" } : { label: "Included", tone: "neutral" };
}

/** One accessory row (spec §7.2) under its parent: included circle, tier tag, `×n per unit`, `no charge`, state word, ⋯. */
function accessoryRow(parent: LineItemData, k: LineItemData, c: Ctx): LineRowData {
  const m = equipmentRowModel(k);
  const tier = accessoryTierOf(k);
  const key = accessoryKeyOf(k);
  const needsReason = removalNeedsReason(parent.accessoryPlan, k);
  const planDriven = key != null;
  const canEdit = !!c.handlers.takeOffAccessory && canEditPlan(c, parent);
  const takeOff = canEdit && planDriven ? () => c.handlers.takeOffAccessory?.(parent, k) : undefined;
  const charged = num(k.lineTotal) != null && Number(k.lineTotal) > 0;
  return {
    id: k.id,
    kind: "accessory",
    selectable: false,
    title: m.title,
    subtitle: accessorySubtitle(parent, k, c),
    tags: [tier],
    flags: [accessoryStateFlag(tier)],
    facts: { qty: m.facts.qty, ...(charged ? { unit: m.facts.unit, total: m.facts.total } : {}) },
    cells: charged ? undefined : { total: <CellFigure>no charge</CellFigure> },
    lead: <AccessoryIncludedToggle included label={circleLabel(m.title, tier, needsReason)} onToggle={takeOff} />,
    titleExtras: titleExtras(k, c, { accessory: true }),
    menu: buildAccessoryRowActions(
      { title: m.title, tier, planDriven, needsReason },
      {
        onTakeOff: takeOff,
        onEditAccessories: canEdit ? () => c.handlers.editAccessories(parent) : undefined,
        // Per-accessory case planning: the packing tab's ONE `planInto` (the tab hands it down), never a write of its own.
        cases: c.caseRefs,
        plannedCaseId: k.plannedContainerId ?? null,
        onPlanInto: c.handlers.planAccessory ? (target) => c.handlers.planAccessory?.(k, target) : undefined,
      },
    ),
  };
}

/** A removed default: struck through, `Removed · reason`, its circle empty (click puts it back). */
function removedAccessoryRow(parent: LineItemData, r: { key: string; name: string; reason: string }, c: Ctx): LineRowData {
  const canEdit = !!c.handlers.putBackAccessory && canEditPlan(c, parent);
  const putBack = canEdit ? () => c.handlers.putBackAccessory?.(parent, r.key) : undefined;
  return {
    id: `removed-${parent.id}-${r.key}`,
    kind: "accessory",
    selectable: false,
    struck: true,
    title: r.name,
    tags: ["DEFAULT"],
    flags: [{ label: r.reason ? `Removed · ${r.reason}` : "Removed", tone: "warning" }],
    facts: {},
    lead: <AccessoryIncludedToggle included={false} label={`Put ${r.name} back`} onToggle={putBack} />,
    menu: buildAccessoryRowActions({ title: r.name, tier: "DEFAULT", planDriven: true, needsReason: false }, { onPutBack: putBack }),
  };
}

function childRows(item: LineItemData, c: Ctx): LineRowData[] | undefined {
  const kids = (item.childLineItems ?? []) as LineItemData[];
  const rows = [
    ...kids.map((k) => (k.childKind === "ACCESSORY" ? accessoryRow(item, k, c) : kitChildRow(item, k, c))),
    ...(item.removedAccessories ?? []).map((r) => removedAccessoryRow(item, r, c)),
  ];
  const footer = accessoriesFooter(item, kids, c);
  if (footer) rows.push(footer);
  return rows.length > 0 ? rows : undefined;
}

/** The words of the accessories footer: `Edit accessories`, plus `· n optional not added` when the catalog has more. */
export function accessoriesFooterLabel(optionalNotAdded: number | undefined): string {
  return optionalNotAdded && optionalNotAdded > 0 ? `Edit accessories · ${optionalNotAdded} optional not added` : "Edit accessories";
}

/**
 * The row under a line's accessories (spec §7.2): one link into the ONE accessory editor, naming how many optional
 * catalogue accessories are not on the line yet. Present when the line has accessories or optional ones to add, and
 * only for a caller who can edit the plan.
 */
function accessoriesFooter(item: LineItemData, kids: LineItemData[], c: Ctx): LineRowData | null {
  if (!c.handlers.takeOffAccessory || !canEditPlan(c, item)) return null;
  const hasAccessories = kids.some((k) => k.childKind === "ACCESSORY") || (item.removedAccessories?.length ?? 0) > 0;
  if (!hasAccessories && !(item.optionalNotAdded && item.optionalNotAdded > 0)) return null;
  return {
    id: `acc-link-${item.id}`,
    kind: "accessory",
    selectable: false,
    title: "Edit accessories",
    facts: {},
    link: { label: accessoriesFooterLabel(item.optionalNotAdded), onSelect: () => c.handlers.editAccessories(item) },
  };
}

interface LineWhere {
  catId?: string;
  groupId?: string;
  inRollup: boolean;
  inGroup: boolean;
  container?: string;
}

/** `Duplicate` and `Sync members from the kit`: each absent unless the caller can edit lines. */
function copyVerbs(h: EquipmentHandlers, item: LineItemData): Pick<GearLineActionCtx, "onDuplicate" | "onSyncKit" | "onSetKitPricing" | "onToggleChargeAsExtra"> {
  return {
    onToggleChargeAsExtra: h.setChargeAsExtra ? () => h.setChargeAsExtra?.(item, !item.chargeAsExtra) : undefined,
    onDuplicate: h.duplicateLine ? () => h.duplicateLine?.(item) : undefined,
    onSyncKit: h.syncKit ? () => h.syncKit?.(item) : undefined,
    onSetKitPricing: h.setKitPricing ? (to) => h.setKitPricing?.(item, to) : undefined,
  };
}

/** A custom line or a Project Group member can be renamed (a catalogue line keeps its model's name). */
export function canRenameLine(item: LineItemData, inGroup: boolean): boolean {
  if (item.isContainerLineItem || item.subHireGroupId != null || item.isKitChild) return false;
  return !!item.isCustomItem || inGroup;
}

/** A custom line's name edits in place (Enter or blur saves; blank is refused, never saved). */
function customNameNode(item: LineItemData, title: string, c: Ctx): React.ReactNode {
  return (
    <InlineEditableText
      value={title}
      placeholder="Name this item"
      maxLength={200}
      ariaLabel={`Name of ${title}`}
      onSave={async (next) => {
        if (next) await c.handlers.inlineUpdate(item, { field: "description", value: next });
      }}
      className="text-ui-text font-medium text-ink"
    />
  );
}

/** `Comment` and `Rename`: the verbs that only open a surface (each absent unless the tab wired it for this row). */
function openVerbs(h: EquipmentHandlers, item: LineItemData, inGroup: boolean): Pick<GearLineActionCtx, "onComment" | "onRename"> {
  return {
    onComment: h.commentOn ? () => h.commentOn?.(item) : undefined,
    onRename: h.renameLine && canRenameLine(item, inGroup) ? () => h.renameLine?.(item) : undefined,
  };
}

/** The verbs a row offers only when the tab wired the handler: task link, optional, sell / unsell, Internal. */
function optionalVerbs(
  h: EquipmentHandlers,
  item: LineItemData,
): Pick<GearLineActionCtx, "onAttachToTask" | "onToggleOptional" | "onUnsell" | "onSellFromFleet" | "onToggleInternal"> {
  return {
    onAttachToTask: h.attachToTask ? () => h.attachToTask?.(item) : undefined,
    onToggleOptional: h.toggleLineOptional ? () => h.toggleLineOptional?.(item) : undefined,
    onUnsell: h.unsellLine ? () => h.unsellLine?.(item) : undefined,
    onSellFromFleet: h.sellFromFleet ? () => h.sellFromFleet?.(item) : undefined,
    onToggleInternal: h.toggleLineInternal ? () => h.toggleLineInternal?.(item) : undefined,
  };
}

function gearMenu(item: LineItemData, c: Ctx, where: LineWhere, model: ReturnType<typeof equipmentRowModel>, over: OverbookedInfo | null | undefined, hasOpenMarker: boolean): ActionMenuSpec {
  const h = c.handlers;
  const place: Placement = { categoryId: where.catId, groupId: where.groupId };
  return buildGearLineActions(
    { ...item, title: model.title, hasOpenMarker },
    {
      inRollupCategory: where.inRollup,
      inProjectGroup: where.inGroup,
      isSubHireGroupChild: item.subHireGroupId != null,
      onEdit: () => h.editLine(item, place),
      onMoveToCategory: () => h.moveLineToCategory(item.id, where.catId),
      onMoveToGroup: () => h.moveLineToGroup(item.id, where.groupId),
      onEditAccessories: canEditPlan(c, item) ? () => h.editAccessories(item) : undefined,
      onSubHireShortfall: h.subHireShortfall && canSubHireShortfall(item, over) ? () => h.subHireShortfall?.(item, over!.overBy) : undefined,
      shortBy: over?.overBy,
      ...copyVerbs(h, item),
      ...openVerbs(h, item, where.inGroup),
      ...optionalVerbs(h, item),
      onMarker: (s) => h.setMarker(item.id, s),
      onReportIssue: item.status === "CHECKED_OUT" ? () => h.reportIssue(item) : undefined,
      onTogglePriceReveal: () => h.toggleLinePriceReveal(item),
      onToggleGroupDisclosure: () => h.toggleLineDisclosure(item),
      onToggleRoiExclusion: () => h.toggleLineRoi(item),
      onRemove: () => h.removeLine(item.id),
      extraItems: customUnitItems(item, c, over),
    },
  );
}

/** The title furniture: a custom line's inline name, and (after the stage/serial/comment badge) a group member's eye. */
function titleParts(item: LineItemData, c: Ctx, inGroup: boolean, title: string): Pick<LineRowData, "titleNode" | "titleExtras"> {
  const custom = item.isCustomItem && !item.isContainerLineItem && item.subHireGroupId == null;
  const eye = inGroup && canDiscloseGroupChild(item);
  return {
    titleNode: custom ? customNameNode(item, title, c) : undefined,
    titleExtras: (
      <>
        {titleExtras(item, c)}
        {eye && <GroupDisclosureEye shown={!!item.showInGroupOnDocs} title={title} onToggle={() => c.handlers.toggleLineDisclosure(item)} />}
      </>
    ),
  };
}

/** A text line's words, edited in place on desktop (Enter or blur saves; blank is refused by the handler). */
function textNode(item: LineItemData, text: string, save: (item: LineItemData, text: string) => Promise<unknown>): React.ReactNode {
  return (
    <InlineEditableText
      value={text}
      placeholder="Write the text line"
      maxLength={TEXT_LINE_MAX}
      truncate={false}
      ariaLabel={`Text line: ${text}`}
      onSave={(next) => save(item, next)}
      className="text-ui-text text-ink-2"
    />
  );
}

/**
 * A text line (`isTextLine`, convex/lib/textLine.ts): a quiet `kind: "text"` row in its place, never a record. No
 * select box (never a bulk target), no availability, stage, qty or money cells, no kind tag, and a ⋯ of words verbs only
 * (`buildTextLineActions`). Sortable like any line (the caller registers it).
 */
function textRow(item: LineItemData, c: Ctx, where: LineWhere): LineRowData {
  const h = c.handlers;
  const text = item.description ?? "";
  const open = h.openTextLine ? () => h.openTextLine?.(item) : undefined;
  // The text verbs come as one set (the member can edit lines); the moves are the ordinary line moves.
  const canEdit = !!open;
  return {
    id: item.id,
    kind: "text",
    title: text,
    selectable: false,
    facts: {},
    titleNode: h.editTextInline ? textNode(item, text, h.editTextInline) : undefined,
    onOpen: open,
    menu: buildTextLineActions(
      { text },
      {
        onEditText: open,
        onMoveToCategory: canEdit ? () => h.moveLineToCategory(item.id, where.catId) : undefined,
        onMoveToGroup: canEdit ? () => h.moveLineToGroup(item.id, where.groupId) : undefined,
        onRemove: h.removeTextLine ? () => h.removeTextLine?.(item) : undefined,
      },
    ),
  };
}

/** The line's open review marker (a resolved one is no marker). */
function openMarkerKind(item: LineItemData, c: Ctx): "needs_review" | "follow_up" | null {
  const marker = c.markerByTarget?.get(item.id);
  return marker && marker.status !== "resolved" ? (marker.status as "needs_review" | "follow_up") : null;
}

function lineRow(item: LineItemData, c: Ctx, where: LineWhere): LineRowData {
  if (isTextLine(item)) return textRow(item, c, where);
  const over = item.subHireId != null ? undefined : c.overbookedMap[item.id];
  const markerKind = openMarkerKind(item, c);
  const ctx: EquipmentRowCtx = {
    overbooked: over,
    stockFree: c.stockMap?.[item.id],
    inRollupCategory: where.inRollup,
    inProjectGroup: where.inGroup,
    draftOrder: !!item.subHireId && c.draftSubHireIds.has(item.subHireId),
    marker: markerKind,
    plannedCaseLabel: caseLabelOf(c, item),
  };
  const model = equipmentRowModel(item, ctx);
  const h = c.handlers;
  const place: Placement = { categoryId: where.catId, groupId: where.groupId };
  const menu = gearMenu(item, c, where, model, over, markerKind != null);
  // Phone: a row tap opens the RowEditorSheet (the tab wires `openRowEditor` only there).
  const phoneEditable = model.kind !== "container" && item.subHireGroupId == null && !!h.openRowEditor;
  return {
    id: item.id,
    kind: model.kind,
    title: model.title,
    subtitle: model.subtitle,
    kindTag: model.kindTag,
    flags: model.flags,
    facts: model.facts,
    phone: model.phone,
    ...titleParts(item, c, where.inGroup, model.title),
    cells: lineCells(item, c, model),
    children: childRows(item, c),
    onOpen: phoneEditable ? () => h.openRowEditor?.({ item, menu, over }) : () => h.editLine(item, place),
    menu,
  };
}

/** The source `subHireItems` row behind a derived sub-hire line (its cost lives there). */
function subHireSource(shGroup: SubHireGroupData, item: LineItemData) {
  return item.subHireItemId ? (shGroup.items ?? []).find((i) => i.id === item.subHireItemId) : undefined;
}

/** The Cost and Margin cells (only under `Show cost & margin`); a margin under 15% reads as a warning. */
function costCells(showCost: boolean, cost: number | null, margin: number | null): Record<string, React.ReactNode> {
  if (!showCost) return {};
  return {
    cost: cost != null ? <CellFigure>{money(cost)}</CellFigure> : undefined,
    margin: margin != null ? <CellFigure tone={margin < LOW_MARGIN_PERCENT ? "warn" : undefined}>{margin}%</CellFigure> : undefined,
  };
}

/** A line the sub-hire order owns: no select box, its menu opens the order. Cost sits under the charge, margin in its column. */
function subHireChildRow(item: LineItemData, shGroup: SubHireGroupData, c: Ctx): LineRowData {
  const status = shGroup.subHire.status;
  const model = equipmentRowModel(item, { orderStatus: status, draftOrder: status === "DRAFT" });
  const h = c.handlers;
  const open = () => h.editInOrder(shGroup.subHire.id);
  const source = subHireSource(shGroup, item);
  const cost = c.showCost ? num(source?.unitCost) : null;
  const margin = marginPercent(num(item.unitPrice), cost);
  return {
    id: item.id,
    kind: model.kind,
    title: model.title,
    // No kind tag: the order's head already says `Sub-hire`.
    subtitle: model.subtitle,
    flags: model.flags,
    facts: model.facts,
    phone: model.phone,
    selectable: false,
    // These route through updateSubHireItemNative (not lock-gated); discount is a plain 0-100%.
    cells: {
      qty: (
        <InlineEditableQuantity
          value={item.quantity}
          onSave={(next, allowOverbook) => h.inlineUpdate(item, { field: "quantity", value: next, allowOverbook })}
        />
      ),
      unit: (
        <div className="flex flex-col items-end gap-0.5">
          <InlineEditablePrice value={num(item.unitPrice)} onSave={(next) => h.inlineUpdate(item, { field: "unitPrice", value: next })} />
          {cost != null && <span className="text-micro text-muted">cost {money(cost)}</span>}
          <InlineEditablePercent value={num(item.discount)} onSave={(next) => h.inlineUpdate(item, { field: "discountPercent", value: next })} />
        </div>
      ),
      ...costCells(c.showCost, cost, margin),
    },
    children: childRows(item, c),
    onOpen: open,
    menu: buildSubHireActions(
      { title: model.title, status, showOnQuote: true, excludeFromRoi: item.excludeFromRoi },
      {
        onEditInOrder: open,
        onConfirmOrder: h.confirmOrder ? () => h.confirmOrder?.(shGroup.subHire.id) : undefined,
        onToggleRoiExclusion: canExcludeFromRoi(item) ? () => h.toggleLineRoi(item) : undefined,
        onRemoveFromOrder: h.removeSubHireItem ? () => h.removeSubHireItem?.(item) : undefined,
      },
    ),
  };
}

function register(c: Ctx, row: LineRowData, container: string, ids: string[], disabled: boolean) {
  c.rowMeta.set(row.id, { sortableId: liId(row.id), containerId: container, items: ids, disabled });
}

function lineRows(items: LineItemData[], c: Ctx, where: LineWhere, container: string, containerIds: string[]): LineRowData[] {
  return items.map((it) => {
    const row = lineRow(it, c, where);
    register(c, row, container, containerIds, !c.canDrag);
    return row;
  });
}

// ─── sections ──────────────────────────────────────────────────────────────

function sectionMetaFor(c: Ctx, id: string, container: string, items: string[], disabled: boolean) {
  c.sectionMeta.set(id, { sortableId: id, containerId: container, items, disabled });
}

/**
 * A group's visible members, or `null` when an active Find/Filter drops the group
 * (no matching member, unless Find names the group itself).
 */
function groupItems(c: Ctx, group: GroupData, inRollup: boolean): LineItemData[] | null {
  const items = (group.lineItems ?? []).filter((i) => isVisible(c, i) && passesFilter(c, i, inRollup));
  if (c.filter && isFilterActive(c.filter) && items.length === 0) {
    const q = c.filter.q.trim().toLowerCase();
    if (c.filter.filter !== "all" || !q || !group.title.toLowerCase().includes(q)) return null;
  }
  return items;
}

/** A group's members as it counts them: its gear lines, never a text line (words, not a member). */
const gearMembers = (members: LineItemData[]) => members.filter((m) => !isTextLine(m));

/**
 * The group's sub-line: `n shown on docs` on desktop, `$bundle less $disc · n shown on docs` on a phone (each part derived
 * from the group's own rows). The money is the desktop's Unit cell, so only the phone, which has no columns, prints it.
 * The member count is the kind tag's (`Group · 6`), never repeated here; `less` because a `−` between two amounts reads
 * as a range.
 */
function groupSubtitles(group: GroupData, all: LineItemData[]): { subtitle?: string; phoneSubtitle?: string } {
  const price = num(group.price);
  const discount = num(group.discount);
  const amount =
    price == null ? undefined : discount != null && discount > 0 ? `${money(price * group.quantity)} less ${money(discount)}` : money(price * group.quantity);
  const shownCount = gearMembers(all).filter((m) => m.showInGroupOnDocs).length;
  const shown = shownCount > 0 ? `${shownCount} shown on docs` : undefined;
  return { subtitle: shown, phoneSubtitle: [amount, shown].filter(Boolean).join(" · ") || undefined };
}

/** `All free` while every member holds its stock; `Short n` (units) when any is over. */
function groupAvailability(members: LineItemData[], c: Ctx): React.ReactNode {
  const short = members.reduce((n, m) => n + (m.subHireId != null ? 0 : (c.overbookedMap[m.id]?.overBy ?? 0)), 0);
  return short > 0 ? <span className="text-table-cell text-t-out">{`Short ${short}`}</span> : <span className="text-table-cell text-ink-2">All free</span>;
}

function groupMenu(group: GroupData, cat: CategoryData | null, itemCount: number, label: string, c: Ctx): ActionMenuSpec {
  const h = c.handlers;
  const where = cat?.id ?? undefined;
  return buildGroupActions(
    { title: group.title, revealPriceInRollup: group.revealPriceInRollup, internal: group.internal, internalSource: group.internalSource as "group" | "category" | null | undefined },
    {
      inRollupCategory: cat?.pricingDisplay === "ROLLUP",
      onEdit: () => h.editGroup(group),
      onEditPrice: () => h.editGroupPrice(group),
      onAddEquipment: () => h.addToTarget({ categoryId: where, groupId: group.id, label }, "own-stock"),
      onAddKit: () => h.addToTarget({ categoryId: where, groupId: group.id, label }, "kit"),
      onAddText: h.addTextLine ? () => h.addTextLine?.({ categoryId: where, groupId: group.id, label }) : undefined,
      onSaveAsTemplate: cat ? () => h.saveGroupAsTemplate(group) : undefined,
      onMoveToCategory: () => h.moveGroup(group),
      onTogglePriceReveal: () => h.toggleGroupPriceReveal(group),
      onToggleInternal: h.toggleGroupInternal ? () => h.toggleGroupInternal?.(group) : undefined,
      onRemove: () => h.removeGroup(group, itemCount),
    },
  );
}

function groupCells(group: GroupData, items: LineItemData[], c: Ctx): Record<string, React.ReactNode> {
  const h = c.handlers;
  const bundle = groupAmount(group);
  return {
    availability: groupAvailability(items, c),
    qty: <span className="text-table-cell text-ink-2">{group.quantity}</span>,
    unit: group.internal ? INTERNAL_WORD : (
      <div className="flex flex-col items-end gap-0.5">
        <InlineEditablePrice
          value={num(group.price)}
          disabled={c.moneyLocked}
          onSave={(next) => h.inlineGroupPrice(group, { field: "price", value: next })}
        />
        <InlineEditableDiscount
          discount={group.discount != null && Number(group.discount) > 0 ? Number(group.discount) : null}
          discountMode={group.discountMode}
          gross={lineGrossAmount({ unitPrice: num(group.price), quantity: group.quantity, duration: 1 })}
          disabled={c.moneyLocked}
          onSave={(amount, mode) => h.inlineGroupPrice(group, { field: "discount", value: amount, discountMode: mode })}
        />
      </div>
    ),
    // The bundle's derived charge (the group bills as ONE line); blank when nothing in it is priced.
    total: group.internal ? INTERNAL_WORD : <CellFigure>{bundle != null ? money(bundle) : "—"}</CellFigure>,
  };
}

/** `+ Add to <group>` closes the members: only while nothing filters the list, and for a caller who can add. */
const showAddToGroup = (c: Ctx): boolean => c.canDrag && !(c.filter && isFilterActive(c.filter));

function addToGroupRow(group: GroupData, target: { categoryId?: string; label: string }, c: Ctx): LineRowData {
  return {
    id: `add-to-${group.id}`,
    kind: "gear",
    selectable: false,
    title: `Add to ${group.title}`,
    facts: {},
    link: { label: `+ Add to ${group.title}`, onSelect: () => c.handlers.addToTarget({ ...target, groupId: group.id }, "own-stock") },
  };
}

function projectGroupSection(group: GroupData, cat: CategoryData | null, container: string, containerIds: string[], c: Ctx): LineRowListSection | null {
  const h = c.handlers;
  const id = `grp-${group.id}`;
  const inRollup = cat?.pricingDisplay === "ROLLUP";
  const items = groupItems(c, group, inRollup);
  if (!items) return null;
  const label = `${cat?.name ?? "Uncategorized"} > ${group.title}`;
  const section: LineRowSectionData = {
    id,
    title: group.title,
    // A Project Group is a line in its category: its kind tag says `Group · n` (prototype `.tag-grp`).
    kindTag: { label: `Group · ${gearMembers(items).length}`, tone: "blue" },
    depth: 1,
    ...groupSubtitles(group, items),
    flags: group.internal ? [{ label: internalSourceLabel(group.internalSource ?? "group"), tone: "neutral" }] : undefined,
    extras: c.comments ? <CommentButton target={c.comments} lineId={group.id} targetType="group" /> : undefined,
    menu: groupMenu(group, cat, gearMembers(items).length, label, c),
    cells: groupCells(group, items, c),
  };
  sectionMetaFor(c, id, container, containerIds, !c.canDrag || !cat);
  const collapsed = !c.expandedGroups.has(group.id);
  const memberIds = items.map((i) => liId(i.id));
  const rows = collapsed
    ? []
    : lineRows(items, c, { catId: cat?.id, groupId: group.id, inRollup, inGroup: true }, `items:${group.id}`, memberIds);
  if (!collapsed && showAddToGroup(c)) rows.push(addToGroupRow(group, { categoryId: cat?.id, label }, c));
  return {
    section,
    rows,
    collapsed,
    onCollapsedChange: () => h.toggleGroup(group.id),
  };
}

/** `SH-0012 · via Supplier · n items · 23% margin · shown as sub-hired · not on quote` (margin only when the cost came). */
function subHireSubtitle(group: SubHireGroupData, count: number, margin: number | null): string {
  const parts = [group.subHire.orderNumber];
  if (group.subHire.supplier?.name) parts.push(`via ${group.subHire.supplier.name}`);
  parts.push(`${count} item${count === 1 ? "" : "s"}`);
  if (margin != null) parts.push(`${margin}% margin`);
  if (group.showOnDocs) parts.push("shown as sub-hired");
  if (group.showOnQuote === false) parts.push("not on quote");
  return parts.join(" · ");
}

function subHireGroupMenu(group: SubHireGroupData, c: Ctx): ActionMenuSpec {
  const h = c.handlers;
  return buildSubHireActions(
    { title: group.title, status: group.subHire.status, showOnQuote: group.showOnQuote, showOnDocs: group.showOnDocs },
    {
      onEditInOrder: () => h.editInOrder(group.subHire.id),
      onEditPrice: () => h.editSubHirePrice(group),
      onConfirmOrder: h.confirmOrder ? () => h.confirmOrder?.(group.subHire.id) : undefined,
      onMoveToCategory: () => h.moveSubHireGroup(group),
      onDuplicateOrder: h.duplicateOrder ? () => h.duplicateOrder?.(group.subHire.id) : undefined,
      onToggleShowOnQuote: h.toggleSubHireShowOnQuote ? () => h.toggleSubHireShowOnQuote?.(group) : undefined,
      onToggleShowOnDocs: h.toggleSubHireShowOnDocs ? () => h.toggleSubHireShowOnDocs?.(group) : undefined,
    },
  );
}

function subHireGroupCells(group: SubHireGroupData, margin: number | null, c: Ctx): Record<string, React.ReactNode> {
  const h = c.handlers;
  const supplier = group.subHire.supplier?.name;
  return {
    availability: <span className="text-table-cell text-ink-2">{supplier ? `External · ${supplier}` : "External"}</span>,
    qty: <span className="text-table-cell text-ink-2">{group.quantity}</span>,
    cost: <InlineEditablePrice value={num(group.cost)} onSave={(next) => h.inlineSubHirePrice(group, { cost: next ?? null })} />,
    margin: margin != null ? <CellFigure tone={margin < LOW_MARGIN_PERCENT ? "warn" : undefined}>{margin}%</CellFigure> : undefined,
    total: <InlineEditablePrice value={num(group.charge)} onSave={(next) => h.inlineSubHirePrice(group, { charge: next ?? null })} />,
  };
}

function subHireGroupSection(group: SubHireGroupData, cat: CategoryData | null, container: string, containerIds: string[], c: Ctx): LineRowListSection {
  const h = c.handlers;
  const id = `shg-${group.id}`;
  const parent = (group.lineItems ?? [])[0];
  const kids = ((parent?.childLineItems ?? []) as LineItemData[]).filter((i) => isVisible(c, i));
  const status = group.subHire.status;
  const cost = c.showCost ? num(group.cost) : null;
  const margin = marginPercent(num(group.charge), cost);
  const section: LineRowSectionData = {
    id,
    title: group.title,
    kindTag: { label: "Sub-hire", tone: "purple" },
    depth: 1,
    subtitle: subHireSubtitle(group, kids.length, margin),
    flags: orderFlags({ draftOrder: c.draftSubHireIds.has(group.subHire.id), orderStatus: status }),
    menu: subHireGroupMenu(group, c),
    cells: subHireGroupCells(group, margin, c),
  };
  sectionMetaFor(c, id, container, containerIds, !c.canDrag || !cat);
  const collapsed = !c.expandedGroups.has(group.id);
  return {
    section,
    rows: collapsed ? [] : kids.map((k) => subHireChildRow(k, group, c)),
    collapsed,
    onCollapsedChange: () => h.toggleGroup(group.id),
  };
}

function slotIds(slots: MixedGroupSlot[]): string[] {
  return slots.map((s) => (s.kind === "project" ? `grp-${s.projectGroupId}` : s.kind === "subHire" ? `shg-${s.subHireGroupId}` : liId(s.lineItemId)));
}

function categorySlots(cat: CategoryData): MixedGroupSlot[] {
  return cat.mixedGroups ?? cat.groups.map<MixedGroupSlot>((g) => ({ kind: "project", sortOrder: g.sortOrder, projectGroupId: g.id }));
}

/** The head's words: `n short` (error), `n unpriced` (warning), `Combined price` (a fact, not a problem). */
function categoryFlags(summary: { shortUnits: number; shortHard: boolean; unpriced: number }, rolledUp: boolean, internal?: boolean): RowFlag[] {
  const out: RowFlag[] = [];
  if (internal) out.push({ label: INTERNAL_LABEL, tone: "neutral" });
  // The same colour as its lines: red for a hard conflict, orange when only pencilled work makes it short.
  if (summary.shortUnits > 0) out.push({ label: `${summary.shortUnits} short`, tone: summary.shortHard ? "error" : "warning" });
  if (summary.unpriced > 0) out.push({ label: `${summary.unpriced} unpriced`, tone: "warning" });
  if (rolledUp) out.push({ label: ROLLUP_SUBTOTAL_LABEL, tone: "info" });
  return out;
}

/**
 * The category as the filter leaves it: the head's subtotal and `n short` / `n unpriced` pills count
 * only what the table still shows (the prototype computes them from the filtered lines).
 */
function filteredCategory(cat: CategoryData, c: Ctx): CategoryData {
  if (!c.filter || !isFilterActive(c.filter)) return cat;
  const inRollup = cat.pricingDisplay === "ROLLUP";
  const groups = cat.groups.flatMap((g) => {
    const items = groupItems(c, g, inRollup);
    return items ? [{ ...g, lineItems: items }] : [];
  });
  return {
    ...cat,
    lineItems: (cat.lineItems ?? []).filter((i) => isVisible(c, i) && passesFilter(c, i, inRollup)),
    groups,
    subHireGroupTargets: (cat.subHireGroupTargets ?? []).filter((g) => subHireGroupPasses(c, g)),
  };
}

function categoryHead(cat: CategoryData, count: number, c: Ctx, index: number, total: number): LineRowSectionData {
  const h = c.handlers;
  const target = (kind: "own-stock" | "kit" | "custom") => () => h.addToTarget({ categoryId: cat.id, label: cat.name }, kind);
  const summary = summarizeCategory(filteredCategory(cat, c), c.overbookedMap);
  const move = h.moveCategory;
  return {
    id: `cat-${cat.id}`,
    title: cat.name,
    // The category's own muted line under its head (display only, set from this ⋯).
    subtitle: cat.subtitle || undefined,
    count,
    // Derived, never stored; blank (not $0) when nothing in the category is priced.
    amount: summary.amount,
    amountExact: true,
    flags: categoryFlags(summary, cat.pricingDisplay === "ROLLUP", cat.internal),
    menu: buildCategoryActions(
      { name: cat.name, pricingDisplay: cat.pricingDisplay, subtitle: cat.subtitle, internal: cat.internal },
      {
        onAddEquipment: target("own-stock"),
        onAddKit: target("kit"),
        onAddCustom: target("custom"),
        onAddText: h.addTextLine ? () => h.addTextLine?.({ categoryId: cat.id, label: cat.name }) : undefined,
        onRename: () => h.renameCategory(cat),
        onEditSubtitle: h.editCategorySubtitle ? () => h.editCategorySubtitle?.(cat) : undefined,
        onMoveUp: move && index > 0 ? () => move(cat, "up") : undefined,
        onMoveDown: move && index < total - 1 ? () => move(cat, "down") : undefined,
        onSetPricingDisplay: (next) => h.setPricingDisplay(cat, next),
        onToggleInternal: h.toggleCategoryInternal ? () => h.toggleCategoryInternal?.(cat) : undefined,
        onRemove: () => h.removeCategory(cat),
      },
    ),
  };
}

/** The nested section for a category slot that is a Project Group or a sub-hire group (`null` when the filter hides it). */
function groupSlotSection(
  slot: ReturnType<typeof categorySlots>[number],
  cat: CategoryData,
  container: string,
  ids: string[],
  c: Ctx,
): LineRowListSection | null {
  if (slot.kind === "project") {
    const g = cat.groups.find((x) => x.id === slot.projectGroupId);
    return g ? projectGroupSection(g, cat, container, ids, c) : null;
  }
  if (slot.kind === "lineItem") return null;
  const sg = (cat.subHireGroupTargets ?? []).find((x) => x.id === slot.subHireGroupId);
  return sg && subHireGroupPasses(c, sg) ? subHireGroupSection(sg, cat, container, ids, c) : null;
}

function categorySections(cat: CategoryData, catIds: string[], c: Ctx): LineRowListSection[] {
  const container = `mixed:${cat.id}`;
  const slots = categorySlots(cat);
  const ids = slotIds(slots);
  const where: LineWhere = { catId: cat.id, inRollup: cat.pricingDisplay === "ROLLUP", inGroup: false };
  const loose = (cat.lineItems ?? []).filter((i) => isVisible(c, i) && passesFilter(c, i, where.inRollup));
  const collapsed = c.collapsedCategories.has(cat.id);
  const index = catIds.indexOf(`cat-${cat.id}`);
  const groupCount = cat.groups.filter((g) => groupItems(c, g, where.inRollup) != null).length;
  const head: LineRowListSection = {
    // `n` counts lines and groups, never a text line (words, not a line).
    section: categoryHead(cat, gearMembers(loose).length + groupCount, c, index, catIds.length),
    rows: [],
    collapsed,
    onCollapsedChange: (next) => c.handlers.setCategoryCollapsed(cat.id, next),
  };
  sectionMetaFor(c, `cat-${cat.id}`, "categories", catIds, !c.canDrag);
  const out: LineRowListSection[] = [head];
  if (collapsed) return out;
  let run: LineItemData[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const rows = lineRows(run, c, where, container, ids);
    if (out.length === 1) head.rows = rows;
    else out.push({ section: { id: `mix-${cat.id}-${out.length}`, title: "" }, headless: true, rows });
    run = [];
  };
  for (const slot of slots) {
    if (slot.kind === "lineItem") {
      const it = loose.find((i) => i.id === slot.lineItemId);
      if (it) run.push(it);
      continue;
    }
    flush();
    const section = groupSlotSection(slot, cat, container, ids, c);
    if (section) out.push(section);
  }
  flush();
  return out;
}

function uncategorisedSections(c: Ctx): LineRowListSection[] {
  const loose = c.uncategorizedItems.filter((i) => isVisible(c, i) && passesFilter(c, i, false));
  const groupIds = [...c.orphanProjectGroups.map((g) => `grp-${g.id}`), ...c.orphanSubHireGroups.map((g) => `shg-${g.id}`)];
  const where: LineWhere = { inRollup: false, inGroup: false };
  const out: LineRowListSection[] = [
    {
      section: { id: "uncat-zone", title: "Uncategorised", count: gearMembers(loose).length },
      rows: lineRows(loose, c, where, "uncategorized-standalone", loose.map((i) => liId(i.id))),
    },
  ];
  for (const g of c.orphanProjectGroups) {
    const section = projectGroupSection(g, null, "uncategorized-groups", groupIds, c);
    if (section) out.push(section);
  }
  for (const sg of c.orphanSubHireGroups) {
    if (subHireGroupPasses(c, sg)) out.push(subHireGroupSection(sg, null, "uncategorized-groups", groupIds, c));
  }
  return out;
}

/**
 * Adds each head's tri-state "tick all" box. A category covers its own rows plus
 * the rows of the groups nested under it; a group covers its own. Derived from
 * the live selection, so it runs AFTER `useRowSelection` (which is fed the
 * visible ids from the un-decorated sections). `selectable: false` rows are
 * never covered.
 */
export function withSectionSelection(sections: LineRowListSection[], selection: RowSelection): LineRowListSection[] {
  const covers: string[][] = sections.map(() => []);
  let owner = -1;
  sections.forEach((s, i) => {
    const ids = s.rows.filter((r) => r.selectable !== false).map((r) => r.id);
    const top = !s.headless && (s.section.depth ?? 0) === 0;
    if (top) owner = i;
    covers[i].push(...ids);
    if (!top && owner >= 0) covers[owner].push(...ids);
  });
  return sections.map((s, i) => {
    const ids = covers[i];
    if (s.headless || ids.length === 0) return s;
    const picked = ids.filter((id) => selection.isSelected(id));
    const selectState = picked.length === 0 ? "none" : picked.length === ids.length ? "all" : "some";
    const onToggleSelect = () => {
      for (const id of selectState === "all" ? ids : ids.filter((x) => !selection.isSelected(x))) selection.toggle(id);
    };
    return { ...s, section: { ...s.section, selectState, onToggleSelect } };
  });
}

export function buildEquipmentSections(input: EquipmentSectionsInput): EquipmentSections {
  const c: Ctx = { ...input, rowMeta: new Map(), sectionMeta: new Map() };
  const catIds = input.categories.map((cat) => `cat-${cat.id}`);
  const sections = input.categories.flatMap((cat) => categorySections(cat, catIds, c));
  if (input.categories.length > 0) sections.push(...uncategorisedSections(c));
  else if (input.uncategorizedItems.length + input.orphanProjectGroups.length + input.orphanSubHireGroups.length > 0) {
    sections.push(...uncategorisedSections(c));
  }
  return { sections, rowMeta: c.rowMeta, sectionMeta: c.sectionMeta };
}
