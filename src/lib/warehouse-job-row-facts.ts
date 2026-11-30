/**
 * Pure, derived facts for one warehouse job row (spec §9.2, prototype `tagCell` / `statusChips` / `.sub` /
 * `childRows`): the tag cell, the red status chips, the sub-line and the unit chips. Nothing here is
 * stored; every figure is read off the line's own units and children.
 */
import {
  accessoryChildrenOf, isBulkItem, resolveItemContainerId, type LineItem,
} from "@/components/warehouse/warehouse-types";
import type { ActionMenuSpec, RowChip, RowFlag } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";
import type { WarehouseStageKey } from "@/components/warehouse/warehouse-stages";
import type { RowFacts } from "@/lib/warehouse-row-facts-view";

type Unit = NonNullable<LineItem["units"]>[number];

/** Where ONE unit is in the flow (the line's own stage rule, applied per unit). */
export function unitStage(u: Pick<Unit, "status" | "prepStatus">): WarehouseStageKey {
  if (u.status === "RETURNED") return u.prepStatus === "PACKED" ? "returned" : "deprepped";
  if (u.status === "CHECKED_OUT" || u.status === "ON_SITE") return "deployed";
  return u.prepStatus === "PACKED" ? "prepped" : "to_prep";
}

const unitTag = (u: Unit) => u.asset?.assetTag ?? u.bulkAsset?.assetTag ?? null;
export const lineTag = (li: LineItem) => li.asset?.assetTag ?? li.bulkAsset?.assetTag ?? null;

/** `SK-0012 … SK-0017` for three or more, `a · b` for two, the line's own tag, else `—`. */
export function tagsText(li: LineItem): string {
  const tags = (li.units ?? []).map(unitTag).filter((t): t is string => !!t);
  if (tags.length > 2) return `${tags[0]} … ${tags[tags.length - 1]}`;
  if (tags.length) return tags.join(" · ");
  return [lineTag(li), li.kit?.assetTag].filter((t): t is string => !!t).join(" · ") || "—";
}

/** The case names of the packed units, once each, in order. */
export function casesText(li: LineItem, labelById: ReadonlyMap<string, string>): string | undefined {
  const names = new Set<string>();
  for (const u of li.units ?? []) {
    if (u.containerId && unitStage(u) !== "to_prep") names.add(labelById.get(u.containerId) ?? "Case");
  }
  return names.size ? [...names].join(", ") : undefined;
}

const count = (n: number, word: string): RowFlag[] => (n > 0 ? [{ label: `${n} ${word}`, tone: "error" }] : []);

/**
 * The red chips that replace the stage word: Short n (To pick only), damaged and missing. `failed check`
 * has no input on this page (check results are not loaded), so it is not built.
 */
export function statusFlagsFor(li: LineItem, opts: { short?: number; pick?: boolean; facts?: RowFacts }): RowFlag[] {
  const own = li.units ?? [];
  const damaged = own.filter((u) => u.returnCondition === "DAMAGED").length;
  const missing = accessoryChildrenOf(li).reduce((n, a) => n + (a.units ?? []).filter((u) => u.returnCondition === "MISSING").length, 0);
  const short = opts.pick && (opts.short ?? 0) > 0 ? [{ label: `Short ${opts.short}`, tone: "error" as const }] : [];
  // A failed check is the unit's LATEST run (`warehouseDetail.rowFacts`); a unit never checked adds nothing.
  return [...short, ...count(opts.facts?.failedUnits(li) ?? 0, "failed check"), ...count(missing, "missing"), ...count(damaged, "damaged")];
}

/** A multi-quantity serialised line has no line-level asset, so `isBulkItem` is true for it: units carry the truth. */
const isSerialised = (li: LineItem) => (li.units ?? []).some((u) => !!u.asset) || (!!li.assetId && !isBulkItem(li));

const isLive =(c: LineItem) => c.status !== "CANCELLED";

/** The accessories part of the sub-line: `accessories 4 of 6 packed · Batt in BATT-01`. */
function accessoriesText(li: LineItem, labelById: ReadonlyMap<string, string>): string | null {
  const live = accessoryChildrenOf(li).filter(isLive);
  if (!live.length) return null;
  const packed = live.filter((a) => a.prepStatus === "PACKED" || a.status === "CHECKED_OUT" || a.status === "RETURNED").length;
  const parentCase = resolveItemContainerId(li);
  const elsewhere = live.flatMap((a) => {
    const id = resolveItemContainerId(a);
    const label = id && id !== parentCase ? labelById.get(id) : undefined;
    return label ? [`${(a.model?.name ?? a.description ?? "Accessory").split(" ")[0]} in ${label}`] : [];
  });
  return [`accessories ${packed} of ${live.length} packed`, ...elsewhere].join(" · ");
}

/** An accessory row's `×n per unit`, its tag cell and whether it sits apart from its parent's case. */
export function accessoryFacts(parent: LineItem, a: LineItem, caseLabel: string | null) {
  const accCase = resolveItemContainerId(a);
  const apart = !!accCase && accCase !== resolveItemContainerId(parent);
  const per = parent.quantity > 0 && a.quantity % parent.quantity === 0 ? a.quantity / parent.quantity : null;
  return {
    apart,
    subtitle: per ? `×${per} per ${parent.kitId ? "kit" : "unit"}` : undefined,
    tagsCell: { tags: lineTag(a) ?? "—", cases: caseLabel ? `${caseLabel}${apart ? " · not with parent" : ""}` : undefined },
  };
}

const hasCheck = (li: LineItem) => (li.model?._count?.modelCheckItems ?? 0) > 0 || (li.kit?._count?.kitCheckItems ?? 0) > 0;

/**
 * The row sub-line, each part only when its data exists. Not built (no source on the page): shelf,
 * `PO-n due …`, `n skipped`.
 */
export function subLineFor(
  li: LineItem,
  opts: { pick: boolean; short?: number; labelById: ReadonlyMap<string, string>; facts?: RowFacts; formatDay?: (ms: number) => string },
): string | undefined {
  const shelf = opts.facts?.shelfOf(li);
  const skipped = opts.facts?.skippedOf(li).length ?? 0;
  const parts = [
    li.kitId ? "kit" : `${li.quantity} ${isSerialised(li) ? "serialised" : "bulk"}`,
    shelf ? `shelf ${shelf}` : null,
    ...pickParts(li, opts),
    accessoriesText(li, opts.labelById),
    skipped > 0 ? `${skipped} skipped` : null,
  ].filter((p): p is string => !!p);
  return parts.join(" · ");
}

/** To pick only: `check on prep`, `2 short` and, while short, the PO behind the shortfall (`PO-118 due 14 Nov`). */
function pickParts(li: LineItem, opts: { pick: boolean; short?: number; facts?: RowFacts; formatDay?: (ms: number) => string }): Array<string | null> {
  if (!opts.pick) return [];
  const po = opts.short ? opts.facts?.poOf(li) : undefined;
  const due = po?.dueAt != null && opts.formatDay ? ` due ${opts.formatDay(po.dueAt)}` : "";
  return [hasCheck(li) ? "check on prep" : null, opts.short ? `${opts.short} short` : null, po ? `${po.number}${due}` : null];
}

/** One chip per serialised unit: tag, its case once packed, tinted by the unit's own stage. */
export function unitChipsFor(
  li: LineItem,
  labelById: ReadonlyMap<string, string>,
  onScan?: (tag: string) => void,
  extra?: { facts?: RowFacts; menu?: (u: Unit) => ActionMenuSpec | undefined },
): RowChip[] | undefined {
  if (li.kitId || !isSerialised(li)) return undefined;
  const chips = (li.units ?? []).flatMap((u): RowChip[] => (u.asset ? [unitChip(li, u, labelById, onScan, extra)] : []));
  return chips.length ? chips : undefined;
}

function unitChip(
  li: LineItem, u: Unit, labelById: ReadonlyMap<string, string>, onScan: ((tag: string) => void) | undefined,
  extra?: { facts?: RowFacts; menu?: (u: Unit) => ActionMenuSpec | undefined },
): RowChip {
  const tag = u.asset!.assetTag;
  const stage = unitStage(u);
  const check = extra?.facts?.unitCheck(li, u.assetId);
  return {
    id: u.id, label: tag,
    note: u.containerId && stage !== "to_prep" ? labelById.get(u.containerId) ?? "Case" : undefined,
    intent: getStatusIntent("gearStage", stage),
    glyph: checkGlyph(check, hasCheck(li)),
    title: failedCheckTitle(check),
    onSelect: onScan ? () => onScan(tag) : undefined,
    menu: extra?.menu?.(u),
  };
}

const failedCheckTitle = (check: { failed: number; labels: string[] } | undefined): string | undefined =>
  check?.failed ? `${check.failed} check${check.failed === 1 ? "" : "s"} failed: ${check.labels.join(", ")}` : undefined;

/** `✕` the latest run failed, `✓` it passed, `…` a check is due and none has run; none when the model has no check. */
function checkGlyph(check: { failed: number } | undefined, due: boolean): string | undefined {
  if (check) return check.failed > 0 ? "✕" : "✓";
  return due ? "…" : undefined;
}
