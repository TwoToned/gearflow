/**
 * Job > Equipment row model (UX unification phase 2a/2b, spec §7.1): maps the
 * reconstructed `LineItemData` to the shared `LineRowData`. Pure and
 * React-free so every fact, flag, sub-line and the stage word is unit-testable.
 *
 * Nothing here is stored or re-summed (CLAUDE.md money rules): money facts
 * carry the row's OWN stored `unitPrice` / `lineTotal`, and a missing price is
 * `null` (a BLANK, never $0). The discount AMOUNT is stored; this module never
 * derives or writes a percentage. Rollup-hidden state is the DERIVED
 * `isLinePriceHidden` decision, not a stored flag. Every state is a WORD (a
 * dot-word flag, D91), never an icon-only glyph.
 */
import type { LineItemData } from "@/components/projects/equipment-row-types";
import { describeRow } from "@/components/projects/equipment-row-descriptors";
import type { OverbookedInfo, StockPosition } from "@/lib/overbooking-core";
import type { Fact, FactColumn, RowFlag, RowKind, RowKindTag } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";
import { subHireStatusLabels } from "@/lib/status-labels";
import { GEAR_STAGE_LABELS, INTERNAL_LABEL, internalSourceLabel, type GearStageKey } from "@/lib/vocabulary";
import { isTextLine } from "../../convex/lib/textLine";

/**
 * The desktop columns the Equipment list shows, in order (spec §7.1): select · Item · Availability · Qty · Unit ·
 * Total · ⋯. No Stage column (the stage is a word in the Item cell) and no Disc. column (the discount sits under
 * Unit). `equipmentColumns(showCost)` in the sections module adds Cost · Margin.
 */
export const EQUIPMENT_COLUMNS: FactColumn[] = [
  { id: "availability", header: "Availability", nowrap: true },
  { id: "qty", header: "Qty", align: "end", nowrap: true },
  { id: "unit", header: "Unit", align: "end", nowrap: true },
  { id: "total", header: "Total", align: "end", nowrap: true },
];

/** What the row needs from its surroundings; everything is optional. */
export interface EquipmentRowCtx {
  overbooked?: OverbookedInfo | null;
  /** `free of total` usable units for the window (the same sweep as `overbooked`). */
  stockFree?: StockPosition | null;
  /** Category is a combined-price (ROLLUP) category. */
  inRollupCategory?: boolean;
  inProjectGroup?: boolean;
  /** The sub-hire order backing this line is still a draft. */
  draftOrder?: boolean;
  /** The status of the sub-hire order backing this line (a DRAFT is `draftOrder`'s word). */
  orderStatus?: string | null;
  /** The kind of open review marker on this line. */
  marker?: "needs_review" | "follow_up" | null;
  /** An open marker exists, kind unknown (callers that only know "open"). */
  hasOpenMarker?: boolean;
  /** Name of the planned case. */
  plannedCaseLabel?: string;
}

function numOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function rowKind(item: LineItemData): RowKind {
  if (isTextLine(item)) return "text";
  const d = describeRow(item);
  if (d.source === "container") return "container";
  if (d.isKit) return "kit";
  if (d.source === "subhire") return "subhire";
  if (d.source === "custom") return "custom";
  if (d.source === "sale") return "sale";
  return "gear";
}

/** Each kind's tag (prototype `.tag-kit` / `.tag-sub` / `.tag`); a Project Group's `Group · n` is on its own head. */
const KIND_TAG: Partial<Record<RowKind, RowKindTag>> = {
  kit: { label: "Kit", tone: "amber" },
  subhire: { label: "Sub-hire", tone: "purple" },
  custom: { label: "Custom", tone: "neutral" },
  sale: { label: "Sale", tone: "neutral" },
  container: { label: "Container", tone: "neutral" },
};

/** The kind tag after the title: `Kit`, `Sub-hire`, `Custom`, `Sale · new stock` / `Sale · from fleet` (fleet gear is amber, as in the prototype). */
function kindTagFor(item: LineItemData, kind: RowKind): RowKindTag | undefined {
  const base = KIND_TAG[kind];
  if (!base || kind !== "sale") return base;
  if (item.saleMode === "FROM_RENTAL_STOCK") return { label: `${base.label} · from fleet`, tone: "amber" };
  if (item.saleMode === "NEW_STOCK") return { label: `${base.label} · new stock`, tone: "neutral" };
  return base;
}

/** Serial tags assigned to the line, e.g. `["LX-01", "LX-02"]`. */
function serialTags(item: LineItemData): string[] {
  const tags = (item.units ?? [])
    .map((u) => u.asset?.assetTag ?? u.bulkAsset?.assetTag)
    .filter((t): t is string => !!t);
  if (tags.length === 0 && item.asset?.assetTag) tags.push(item.asset.assetTag);
  return tags;
}

/** A few serials are listed; more than two collapse to a count (`4 serials assigned`). */
function serialsText(item: LineItemData): string | undefined {
  const tags = serialTags(item);
  if (tags.length === 0) return undefined;
  return tags.length > 2 ? `${tags.length} serials assigned` : tags.join(", ");
}

/** The sub-hire line's lead: the order number typed on the line, then `via Supplier`. */
function subHireText(item: LineItemData): string[] {
  const out: string[] = [];
  if (item.subhireOrderNumber) out.push(item.subhireOrderNumber);
  if (item.supplier?.name && (item.showSubhireOnDocs || out.length > 0)) out.push(`via ${item.supplier.name}`);
  return out;
}

/** What a kit's / sub-hire's members count as in its sub-line. */
function membersText(item: LineItemData, kind: RowKind): string | undefined {
  const kids = (item.childLineItems ?? []).filter((k) => k.childKind !== "ACCESSORY");
  if (kids.length === 0) return undefined;
  const count = `${kids.length} item${kids.length === 1 ? "" : "s"}`;
  if (kind === "kit") return `${count} · ${item.pricingMode === "KIT_PRICE" ? "kit price" : "itemised"}`;
  if (kind === "subhire") return count;
  return undefined;
}

/** `accessories n` counts the accessory children the line carries. */
function accessoriesText(item: LineItemData): string | undefined {
  const n = (item.childLineItems ?? []).filter((k) => k.childKind === "ACCESSORY").length;
  return n > 0 ? `accessories ${n}` : undefined;
}

/**
 * The row's sub-line (spec §7.1): kit `n items · kit price`, sub-hire `SH-0012 · via X · n items`, serials, the planned
 * case, `accessories n`, the note and `price set by hand`. Every part is derived from the row; nothing is stored.
 */
function subtitleOf(item: LineItemData, ctx: EquipmentRowCtx = {}, kind: RowKind = rowKind(item)): string | undefined {
  const parts = [
    ...(kind === "subhire" ? subHireText(item) : []),
    membersText(item, kind),
    serialsText(item),
    ctx.plannedCaseLabel && `→ ${ctx.plannedCaseLabel}`,
    accessoriesText(item),
    item.notes,
    item.priceOverridden && "price set by hand",
  ].filter((p): p is string => typeof p === "string" && p !== "");
  return parts.length ? parts.join(" · ") : undefined;
}

/** Pencilled-only overage (or one inherited from a parent) is softer than a hard conflict (OverbookedBadge's rule). */
export function softShort(info: OverbookedInfo): boolean {
  return !!info.inherited || (info.hardOverBy ?? info.overBy) === 0;
}

/** The phone's word: on desktop the Availability column already says `Short n` in the same colour. */
function shortFlag(info: OverbookedInfo): RowFlag {
  return { label: `Short ${info.overBy}`, tone: softShort(info) ? "warning" : "error", phoneOnly: true };
}

function numOrNullPrice(item: LineItemData): number | null {
  return numOrNull(item.unitPrice);
}

/**
 * A blank price is a missing price, not a $0 one: both a locked-add and a null
 * read as Unpriced. The ONE definition: the row flag, the category head, the
 * footer count and the `Unpriced` filter all read it. A text line has no price to
 * miss (it is words, convex/lib/textLine.ts), so it is never Unpriced.
 */
export function isUnpricedLine(item: LineItemData): boolean {
  if (isTextLine(item)) return false;
  // An Internal line is never billed, so a missing price is not a miss (it says `Internal` where a price would be).
  if (item.internal) return false;
  return !!item.pricedUnderLock || (!item.isKitChild && numOrNullPrice(item) == null && !item.isContainerLineItem);
}

/** Gear stage for the row's stage word; `undefined` while nothing has happened. */
export function stageOf(item: LineItemData): GearStageKey | undefined {
  if (item.status === "CHECKED_OUT") return "deployed";
  if (item.status === "RETURNED") return "returned";
  if (item.prepStatus === "PACKED" || item.status === "PREPPED") return "prepped";
  return undefined;
}

/** The one billing word a row carries: Internal (with its source), added after the lock, or unpriced. */
function billingFlag(item: LineItemData): RowFlag | null {
  if (item.internal) return { label: internalSourceLabel(item.internalSource ?? "line"), tone: "neutral" };
  if (item.pricedUnderLock) return { label: "Added after lock", tone: "warning" };
  return isUnpricedLine(item) ? { label: "Unpriced", tone: "warning" } : null;
}

function pricingFlags(item: LineItemData, ctx: EquipmentRowCtx): RowFlag[] {
  const out: RowFlag[] = [];
  const billing = billingFlag(item);
  if (billing) out.push(billing);
  if (item.isOptional) out.push({ label: "Optional", tone: "warning" });
  if (!item.isContainerLineItem && ctx.inRollupCategory) {
    out.push(item.revealPriceInRollup ? { label: "Price shown", tone: "info" } : { label: "Price hidden", tone: "neutral" });
  }
  // Inside a priced group the bundle is the charge; an extra bills its own price BESIDE it (a word, never a colour alone).
  if (item.chargeAsExtra && ctx.inProjectGroup) out.push({ label: "Charged as extra", tone: "info" });
  if (item.excludeFromRoi) out.push({ label: "ROI excluded", tone: "neutral" });
  return out;
}

export function orderFlags(ctx: Pick<EquipmentRowCtx, "draftOrder" | "orderStatus">): RowFlag[] {
  if (ctx.draftOrder) return [{ label: "Draft order", tone: "warning" }];
  if (!ctx.orderStatus || ctx.orderStatus === "DRAFT") return [];
  return [{ label: subHireStatusLabels[ctx.orderStatus] ?? ctx.orderStatus, tone: ctx.orderStatus === "CANCELLED" ? "error" : "info" }];
}

function markerFlags(ctx: EquipmentRowCtx): RowFlag[] {
  if (ctx.marker) return [{ label: ctx.marker === "follow_up" ? "Follow up" : "Needs review", tone: "warning" }];
  return ctx.hasOpenMarker ? [{ label: "Needs review", tone: "warning" }] : [];
}

/** Problems are an error word, "needs you" items a warning word (vocabulary §4); facts are neutral/info words. */
function flagsFor(item: LineItemData, ctx: EquipmentRowCtx): RowFlag[] {
  const out: RowFlag[] = [];
  if (ctx.overbooked && ctx.overbooked.overBy > 0) out.push(shortFlag(ctx.overbooked));
  out.push(...pricingFlags(item, ctx), ...orderFlags(ctx), ...markerFlags(ctx));
  const stage = stageOf(item);
  if (stage) out.push({ label: GEAR_STAGE_LABELS[stage], tone: getStatusIntent("gearStage", stage) });
  return out;
}

/** `2 of 10 free` · `Short 2` · `External · Supplier` · `30 to sell` · `Free` (container). */
function availabilityFact(item: LineItemData, ctx: EquipmentRowCtx): Fact {
  const d = describeRow(item);
  if (d.isSubhire) return { kind: "text", label: item.supplier?.name ? `External · ${item.supplier.name}` : "External" };
  if (d.isSale) return { kind: "text", label: `${item.quantity} to sell` };
  if (d.source === "container") return { kind: "text", label: "Free" };
  if (ctx.overbooked && ctx.overbooked.overBy > 0) {
    return { kind: "availability", state: "short", short: ctx.overbooked.overBy, ...(softShort(ctx.overbooked) ? { soft: true } : {}) };
  }
  if (ctx.stockFree) return { kind: "availability", state: "ok", free: ctx.stockFree.free, of: ctx.stockFree.total };
  return { kind: "availability", state: "ok" };
}

export interface EquipmentRowModel {
  kind: RowKind;
  title: string;
  subtitle?: string;
  /** The kind, as a tinted tag right after the title (`Kit`, `Sub-hire`, `Sale · from fleet`). */
  kindTag?: RowKindTag;
  flags: RowFlag[];
  facts: Record<string, Fact>;
  /** The phone card: the total bold on the right with `×qty` under it (spec §7.1, phone). */
  phone: { right: Fact; under: string; hide: string[] };
  stage?: GearStageKey;
}

/** Everything `LineRowData` needs from a line, minus menu/cells/handlers (the caller adds those). */
export function equipmentRowModel(item: LineItemData, ctx: EquipmentRowCtx = {}): EquipmentRowModel {
  const kind = rowKind(item);
  // An Internal line prints the word where a price would be (never a figure, never `Unpriced`).
  const internalWord: Fact = { kind: "text", label: INTERNAL_LABEL };
  const facts: Record<string, Fact> = {
    qty: { kind: "qty", value: item.quantity },
    // Exact: the tab prints unit prices and discounts to the cent, so a total never rounds to a figure its own row contradicts.
    unit: item.internal ? internalWord : { kind: "money", amount: numOrNull(item.unitPrice), exact: true },
    total: item.internal ? internalWord : { kind: "money", amount: numOrNull(item.lineTotal), exact: true },
    availability: availabilityFact(item, ctx),
  };
  return {
    kind,
    title: item.description || item.model?.name || "Item",
    subtitle: subtitleOf(item, ctx, kind),
    kindTag: kindTagFor(item, kind),
    flags: flagsFor(item, ctx),
    facts,
    // A short line's flag already says `Short n` on the phone: its folded availability would repeat it.
    phone: { right: facts.total, under: `×${item.quantity}`, hide: ["qty", "unit", "total", ...(ctx.overbooked && ctx.overbooked.overBy > 0 ? ["availability"] : [])] },
    stage: stageOf(item),
  };
}
