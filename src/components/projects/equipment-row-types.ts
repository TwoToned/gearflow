/**
 * Pure (React-free) data shapes for the project equipment tree. Split out of
 * `equipment-rows.tsx` so consumers that only need the types (row descriptors,
 * card primitives, forms, dialogs, the reconstruct/hook layer) don't create an
 * import edge into the row-rendering component — that edge is what caused the
 * `equipment-cards.tsx` / `equipment-row-descriptors.ts` / `equipment-rows.tsx`
 * circular-dependency cluster (POLICY.md R-3.5).
 */

import type { CategoryPricingDisplay } from "@/lib/category-pricing-display";
import type { InternalSource } from "../../../convex/lib/internalLine";

export interface LineItemData {
  id: string;
  modelId?: string | null;
  /** Widened for the "Edit accessories" menu entry's eligibility check
   *  (src/lib/accessory-plan-eligibility.ts) — already present on the runtime
   *  object (MappedLineItem carries both; equipment-tab-reconstruct's attach
   *  helpers spread the full row), just not previously declared here. */
  assetId?: string | null;
  bulkAssetId?: string | null;
  checkedOutQuantity?: number;
  description: string | null;
  quantity: number;
  unitPrice: unknown;
  lineTotal: unknown;
  pricingType?: string;
  duration?: number;
  discount?: unknown;
  /** #1012 — how `discount` was entered ("$" | "%"). Absent = "$". */
  discountMode?: string | null;
  /** T3 (#1091) — per-line tax rate override; see docs/designs/tax-model.md §3. */
  taxRate?: unknown;
  /** Category price rollup, per-item reveal — this row prints its own price on
   *  client-facing documents even though its category rolled up. Meaningless
   *  (and never offered) outside a `pricingDisplay: "ROLLUP"` category.
   *  See src/lib/category-pricing-display.ts. */
  revealPriceInRollup?: boolean;
  /** Group child disclosure — this member of a Project Group is listed under
   *  the group's collapsed row on client-facing documents (description +
   *  quantity, never a price). See src/lib/group-child-disclosure.ts. */
  showInGroupOnDocs?: boolean;
  /** BK-E4 — "Charge as extra": billed beside its group's bundle (convex/lib/groupExtra.ts). */
  chargeAsExtra?: boolean;
  /** #1249 — the operator has excluded this line from revenue allocation, so it
   *  takes no share of its group/kit bundle price and never counts toward model
   *  ROI. Internal only: nothing on a client-facing document changes.
   *  See convex/lib/allocation.ts. */
  excludeFromRoi?: boolean;
  /** DERIVED Internal verdict (`buildInternalIndex`, convex/lib/internalLine.ts): this line is gear the client is never
   *  quoted or billed for, by its own flag or an inherited one. Never the stored flag; renderers read only this. */
  internal?: boolean;
  /** Where the verdict comes from (`line` = its own flag, the only one this row can switch off); null when not internal. */
  internalSource?: InternalSource | null;
  notes?: string | null;
  isOptional?: boolean;
  /** `EQUIPMENT` / `SUBHIRE` / `SALE` / … or `TEXT` (a text line: words only, no money or stock; test it with
   *  `isTextLine`, convex/lib/textLine.ts, never `type === "TEXT"`). */
  type?: string;
  /** Set only when `type === "SALE"` — which stock pool the sale drew from.
   *  Drives the Sale badge's sub-label (equipment-row-descriptors.ts). */
  saleMode?: string | null;
  /** A new-stock sale the packer has picked (prep progress): its stock source can no longer change. */
  salePickedAt?: number | null;
  priceBreakdown?: string | null;
  priceOverridden?: boolean;
  /** True when `unitPrice`/`discount` were forced to $0/unset by the server's
   *  `defaultToZero` (added or reset while the project was locked, no unlock session
   *  open) — the actual cause `<UnpricedBadge>` reads, instead of inferring it from
   *  "currently locked + currently $0" (which false-positives on a row that's been
   *  $0 since before any lock ever existed). */
  pricedUnderLock?: boolean;
  // `isSubhire` removed (Wave 2). Use `subHireId != null` to detect sub-hire items.
  isCustomItem?: boolean;
  /** Units sourced outside the fleet ("prep as custom item", FEATUREDOCS/12): same
   *  price and document row, no stock held. Absent = 0. */
  offInventoryQuantity?: number;
  /** A container row (road case, trolley). `isNonGear` in the allocator, so it
   *  takes no share of any pool — see canExcludeFromRoi (src/lib/roi.ts). */
  isContainerLineItem?: boolean;
  /** #1296 — this whole line has been packed (or planned to pack) into a
   *  container. `plannedContainerId` is the PM's Packing-tab intent (phase 4);
   *  `containerId` is set only on units in the reconstructed read, never here —
   *  a line-level chip shows planned OR any-unit-packed, read-only on this tab
   *  (edited on Packing). */
  plannedContainerId?: string | null;
  isKitChild?: boolean;
  subHireId?: string | null;
  /** Client-document sub-hire visibility toggle ("Show as sub-hired").
   *  Gates the "via {supplier}" text on both client-facing PDFs and this
   *  internal project view; the Subhire badge itself stays unconditional
   *  here since staff always need to see which items are sub-hired. */
  showSubhireOnDocs?: boolean | null;
  /** Sub-hire group this synthetic line item belongs to. Used by the
   *  flat-list filter to suppress sub-hire group parent rows now that
   *  SubHireGroupRow renders the group itself (Phase 5c). */
  subHireGroupId?: string | null;
  /** The source `subHireItems` row this generated line was derived from
   *  (only set on sub-hire-sourced lines). Inline edits on a sub-hire GROUP
   *  CHILD row (`subHireGroupId != null`) key off this to route through
   *  `subHiresWrites.updateSubHireItemNative` instead of `patchNative` — a
   *  direct `patchNative` edit would be silently discarded the next time
   *  anything in that sub-hire order changes (`regenerateSubHireLines`
   *  deletes and recreates every derived line). See `line-item-edit-payload.ts`. */
  subHireItemId?: string | null;
  kitId?: string | null;
  /** Child discriminator: KIT (kit member) vs ACCESSORY (permanently attached
   *  to a parent asset). Drives the "Accessory" badge on child rows. */
  childKind?: string | null;
  /** On an accessory CHILD line: the tier stamped at creation (`DEFAULT` / `OPTIONAL`). */
  accessoryInclusion?: string | null;
  /** On an accessory CHILD line that is free text (no asset): its plan key. */
  customAccessoryKey?: string | null;
  /** On the PARENT line: the durable accessory selection (what was removed, and why, what was added). */
  accessoryPlan?: {
    excluded: string[];
    added: { bulkAssetId: string; quantityPerParent?: number }[];
    excludedReasons?: { bulkAssetId: string; reason: string }[];
    custom?: { key: string; name: string; quantityPerParent: number }[];
  } | null;
  /** On the PARENT line: the catalog defaults taken off it, named, with the reason each carries (derived from the plan on read). */
  removedAccessories?: Array<{ key: string; name: string; reason: string }>;
  /** On the PARENT line: OPTIONAL catalog accessories of its model it has not taken up (derived on read; absent = none). */
  optionalNotAdded?: number;
  /** Legacy sub-hire order number typed on the line. */
  subhireOrderNumber?: string | null;
  pricingMode?: string | null;
  status?: string;
  prepStatus?: string | null;
  supplier?: { name: string } | null;
  model?: { name: string; assetType?: string | null; dailyRate?: unknown; weeklyRate?: unknown; monthlyRate?: unknown } | null;
  asset?: { assetTag?: string | null } | null;
  /** Post-cutover per-unit assignments. Source of truth for which
   *  physical assets a multi-quantity line is using. `status` /
   *  `returnCondition` drive the per-unit fulfillment badge (Deployed /
   *  Returned) — RETURNED units are retained as the "what went out" history. */
  units?: Array<{
    id: string;
    ordinal: number;
    quantity?: number | null;
    status?: string | null;
    returnCondition?: string | null;
    asset?: { id: string; assetTag: string } | null;
    bulkAsset?: { id: string; assetTag: string } | null;
    /** #1296 — the container this unit is physically packed inside, if any. */
    containerId?: string | null;
  }>;
  kit?: { name?: string } | null;
  childLineItems?: LineItemData[];
  /** Per-line Xero coding override (WS1 #940 cascade) — first non-null level
   *  wins over model/kit/category/org defaults. See convex/lib/xeroAccountCascade.ts. */
  xeroAccountCode?: string | null;
  xeroTaxType?: string | null;
  /** Optimistic-concurrency baseline — Prisma `updatedAt` (serialised). Sent
   *  back on save so the server can reject stale writes (collaboration). */
  updatedAt?: string | Date | number | null;
}

export interface GroupData {
  id: string;
  title: string;
  description: string | null;
  quantity: number;
  price: unknown;
  discount: unknown;
  /** #1012 — how `discount` was entered ("$" | "%"). Absent = "$". */
  discountMode?: string | null;
  /** Category price rollup, per-item reveal — this row prints its own price on
   *  client-facing documents even though its category rolled up. Meaningless
   *  (and never offered) outside a `pricingDisplay: "ROLLUP"` category.
   *  See src/lib/category-pricing-display.ts. */
  revealPriceInRollup?: boolean;
  suggestedPrice: unknown;
  sortOrder: number;
  /** DERIVED Internal verdict (see `LineItemData.internal`): own flag or its category's. */
  internal?: boolean;
  /** `group` = its own flag (the one its head menu can switch off), `category` = inherited. */
  internalSource?: InternalSource | null;
  /** Mirrors `LineItemData.pricedUnderLock` — see that field's comment. */
  pricedUnderLock?: boolean;
  lineItems?: LineItemData[];
  /** Per-group Xero coding override (WS1 #940 cascade) — a priced group
   *  bills as its own invoice line (financeSnapshot.ts). See
   *  convex/xeroPush.ts resolveGroupLineCode. */
  xeroAccountCode?: string | null;
  xeroTaxType?: string | null;
}

export interface SubHireGroupData {
  id: string;
  title: string;
  quantity: number;
  cost: unknown;
  charge: unknown;
  /** The group's stored discount, resent by every group write that rewrites it. */
  discount?: unknown;
  sortOrder: number;
  targetCategoryId: string | null;
  showOnQuote?: boolean;
  showOnDocs?: boolean;
  subHire: {
    id: string;
    orderNumber: string;
    status: string;
    supplier?: { id: string; name: string } | null;
  };
  /** Full per-item detail (not just the display-relevant subset) — the extra
   *  fields (modelId, groupId, pricingType, duration, discount, showOnQuote,
   *  showOnDocs, targetCategoryId, targetGroupId, notes) are what
   *  `computeInlineSubHireItemInput` needs to round-trip
   *  `updateSubHireItemNative`'s full-replace payload from a single changed
   *  inline-edited field. All of these are already present at runtime
   *  (`mapSubHireItem` in `equipment-tab-reconstruct.ts` returns the full
   *  row) — this just widens the type to admit them. */
  items?: Array<{
    id: string;
    modelId?: string | null;
    groupId?: string | null;
    description?: string | null;
    quantity: number;
    unitCost?: unknown;
    unitCharge?: unknown;
    pricingType?: string;
    duration?: number;
    discount?: unknown;
    showOnQuote?: boolean;
    showOnDocs?: boolean;
    targetCategoryId?: string | null;
    targetGroupId?: string | null;
    notes?: string | null;
  }>;
  /** Synthetic parent ProjectLineItem(s) — usually 0 or 1. The parent's
   *  childLineItems are what the row renders when expanded. */
  lineItems?: LineItemData[];
}

/** Discriminated slot used by equipment-tab to iterate the combined
 *  ProjectGroup + SubHireGroup + standalone-LineItem list inside a category,
 *  in CategorySlot order (Phase 5b; `lineItem` added when groups and
 *  standalone line items were unified onto one shared order — see
 *  FEATUREDOCS/47's "Groups and standalone line items share one order"). A
 *  `lineItem` slot's `sortOrder` falls back to a large offset + the item's
 *  own `sortOrder` when it has no real CategorySlot row yet (never explicitly
 *  reordered against a group) — see `reconstructProjectCategories`. */
export type MixedGroupSlot =
  | { kind: "project"; sortOrder: number; projectGroupId: string }
  | { kind: "subHire"; sortOrder: number; subHireGroupId: string }
  | { kind: "lineItem"; sortOrder: number; lineItemId: string };

export interface CategoryData {
  id: string;
  name: string;
  /** Category price rollup — `ROLLUP` prints this category's lines with their
   *  money columns blank and one derived subtotal on the section header of a
   *  quote/invoice. Optional so fixtures predating the feature stay valid;
   *  absent reads as `ITEMISED`. See src/lib/category-pricing-display.ts. */
  pricingDisplay?: CategoryPricingDisplay;
  /** The category's own short muted line under its head (`projectCategories.subtitle`, display only; null / absent
   *  = none). Set from the head's ⋯ (`setCategorySubtitleNative`, exact Undo). See convex/lib/textLine.ts. */
  subtitle?: string | null;
  /** The category's OWN Internal flag (a category has no inherited source): its contents inherit it. */
  internal?: boolean;
  sortOrder: number;
  groups: GroupData[];
  subHireGroupTargets?: SubHireGroupData[];
  mixedGroups?: MixedGroupSlot[];
  lineItems?: LineItemData[];
}

/** "Valid"/"invalid" drop-target ring state — see `DragHandleControls`'s
 *  `dropHighlight` doc comment (equipment-rows.tsx). Lives here (not in
 *  equipment-rows.tsx itself) so equipment-cards.tsx's mobile card
 *  primitives can share the exact same styling without creating an import
 *  edge into the row-rendering component (the same reason this whole file
 *  exists — see the file header). */
export type DropHighlight = "valid" | "invalid";

/** Shared ring classes for a `DropHighlight` — same treatment on every
 *  draggable row kind (desktop `<tr>` and mobile card root alike) so a
 *  category, group, sub-hire group, or line item all read identically as
 *  "you're about to drop here" / "that drop isn't allowed". `ring-inset`
 *  keeps the ring from clipping against neighbouring rows in a table. */
export function dropHighlightClass(dropHighlight: DropHighlight | undefined): string | undefined {
  if (dropHighlight === "valid") return "ring-2 ring-inset ring-ok";
  if (dropHighlight === "invalid") return "ring-2 ring-inset ring-destructive";
  return undefined;
}
