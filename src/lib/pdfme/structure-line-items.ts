/**
 * Pure helper that restructures a project's raw line items into the ordered
 * array passed to PDF templates. Extracted from build-document-data.ts so
 * the structuring logic is testable in isolation.
 *
 * Two modes, selected by `expandProjectGroups`:
 *
 * - `false` (default for quote / invoice — client-facing): each Project
 *   Group collapses into a single virtual line item row with
 *   `isGroupRow: true`. The group's child line items are dropped because
 *   the client sees "Lighting Package x1 @ $5000", not 50 itemized rows.
 *
 * - `true` (warehouse-facing docs — packing list, return sheet, delivery
 *   docket): each Project Group emits a synthetic parent row with
 *   `isGroupRow: true` AND `childLineItems: [...]` carrying its non-kit
 *   members. The table plugin renders the parent bold (kit-style) and
 *   its members indented underneath. The group lives in its category's
 *   bucket so the warehouse sees "Band → Drum Kit Mic Set → e602 ii"
 *   rather than the group breaking out as its own top-level section.
 *
 * Bucket-key strategy: the downstream table plugin buckets rows by
 * `groupName` and uses it as the visible section-header text.
 *   - Category-bucket rows use `groupName = cat.name`.
 *   - Kit parents (warehouse mode only) break out to
 *     `groupName = "[Kit] <kit.name>"` — kit boundary wins over Project
 *     Group placement so a kit nested inside a group still surfaces as
 *     its own labelled section.
 *
 * Kit children inside a group: a kit parent that lives inside a Project
 * Group is hoisted out of the group's `childLineItems` and emitted at
 * the top level under its own `[Kit] <name>` bucket. This preserves the
 * existing kit-boundary contract.
 *
 * Groups in the equipment tab's "Uncategorized" zone (`ProjectGroup.categoryId:
 * null` — a first-class, fully-supported state, not an error) are folded into
 * a synthetic pseudo-category by `buildDocumentLineItemData`
 * (project-line-item-read.ts) before reaching this function, so they collapse
 * into one row (client-facing) or expand with their members (warehouse docs)
 * exactly like a categorized group — a group is never split into its flat
 * members just because the office hasn't filed it under a category yet.
 * Member matching keys off `groupId` (the FK), not `groupTitle`+`categoryName`
 * string matching — a member's own `categoryId` can be null even when its
 * `groupId` is set, since only the GROUP is guaranteed to carry a resolvable
 * category (via the pseudo-category), not each individual member row.
 *
 * Text lines (`type: "TEXT"`, `isTextLine` in convex/lib/textLine.ts) — words the
 * operator wrote between the gear. Collapse mode keeps each one IN PLACE: loose in
 * its category bucket among the ungrouped lines (stored order), in the
 * "Uncategorized" bucket, or — inside a Project Group — as a child of the group's
 * collapsed row (always listed, never priced; `disclosedGroupChildren`). Expand and
 * byContainer modes DROP them: warehouse docs re-order rows into packer-walk / case
 * order, so a note positioned between two lines on the quote would land beside the
 * wrong gear there.
 *
 * Category subtitles — collapse mode stamps the category's `subtitle` onto every
 * row of its bucket as `sectionSubtitle` (the same way `rollupCategory` marks a
 * rolled-up section), so the table model can read it per bucket.
 */
import type { DocumentLineItem } from "./types";
import {
  type CategoryPricingDisplay,
  isLinePriceHidden,
  isRollupCategory,
} from "@/lib/category-pricing-display";
import { disclosedGroupChildren } from "@/lib/group-child-disclosure";
import { isChargeAsExtraFlag } from "../../../convex/lib/groupExtra";
import { isTextLine } from "../../../convex/lib/textLine";
import { structureLineItemsByContainer, type ContainerForStructuring } from "./structure-line-items-by-container";

export type { ContainerForStructuring } from "./structure-line-items-by-container";

/** Category metadata as already loaded by build-document-data's project include. */
export interface CategoryForStructuring {
  id: string;
  name: string;
  sortOrder: number;
  /**
   * Category price rollup — `"ROLLUP"` blanks the money cells on every row in
   * this category and hands the section header ONE derived subtotal instead.
   * Optional so the many existing fixtures/callers that predate the feature
   * stay valid; absent reads as `"ITEMISED"` (the legacy behaviour).
   * See `src/lib/category-pricing-display.ts`.
   */
  pricingDisplay?: CategoryPricingDisplay | null;
  /**
   * The muted line under the category heading (`projectCategories.subtitle`).
   * Collapse mode stamps it onto every row of the bucket as `sectionSubtitle`.
   * Optional so fixtures/callers that predate it stay valid; absent = none.
   */
  subtitle?: string | null;
  /**
   * The DERIVED Internal verdict (`buildInternalIndex`), never the stored flag. Only read when
   * `StructureOptions.omitInternal` is on. Absent = not internal.
   */
  internal?: boolean;
  groups: Array<{
    id: string;
    title: string;
    /** DERIVED Internal verdict for the group (own flag or its category's). */
    internal?: boolean;
    description: string | null;
    quantity: number;
    price: number | null;
    discount: number | null;
    /** #1012 — how `discount` was entered; carried onto the synthetic group row
     *  so the Discount column can print "10%" instead of "-$120.00". */
    discountMode?: "$" | "%" | null;
    /** Category price rollup, per-item reveal — prints this collapsed group
     *  row's own bundle price even inside a rolled-up category. */
    revealPriceInRollup?: boolean | null;
    sortOrder: number;
  }>;
}

/**
 * SubHireGroup metadata flattened across all SubHires on the project,
 * with the supplier name pre-resolved for the section header.
 */
export interface SubHireGroupForStructuring {
  id: string;
  title: string;
  sortOrder: number;
  supplierName: string | null;
}

export interface StructureOptions {
  /**
   * When true, emit each Project Group as a header row + child line items
   * underneath. When false, collapse each group into a single synthetic
   * row and drop the children. Defaults to false (client-facing legacy
   * behaviour).
   */
  expandProjectGroups?: boolean;
  /**
   * When true, sort line items within each bucket (group children,
   * ungrouped-in-category items) in packer-walk order: location, then
   * category, then model name. Designed for warehouse docs where the
   * pick order matters. When false, preserves the user-defined
   * sortOrder from the project. Defaults to false. Wrapped behind
   * `getPackerSortOrder` so a future per-org config (P3) is a small
   * change.
   */
  packerSort?: boolean;
  /**
   * #1296 — bucket by container FIRST (see structure-line-items-by-container.ts
   * for the full algorithm), category/kit second, "Loose" last. Requires
   * `containers`; every other option is ignored when this is on (containers
   * are a distinct, simpler structuring mode — sub-hire/rollup/group-child-
   * disclosure are quote/invoice-only concerns that don't apply to a
   * warehouse/manifest doc). Manifest, delivery-docket and return-sheet pass
   * this; quote/invoice never do.
   */
  byContainer?: boolean;
  containers?: ContainerForStructuring[];
  /**
   * Quote / invoice / Client view: drop every Internal row first (a line, its text lines, an Internal
   * Project Group with its members, an Internal category with its head). It reads the DERIVED `internal`
   * verdict stamped by `buildDocumentLineItemData`, never a stored flag. Warehouse docs leave it off:
   * they still list Internal gear. A category left with no rows is skipped by the loop below.
   */
  omitInternal?: boolean;
}

/**
 * Returns the comparator used to sort line items in packer-walk order.
 * Currently a hard-coded [location → category → model name] sequence.
 * Per-org override is a P3 follow-up — wrap any future config in this
 * helper so callers don't need to change.
 */
export function getPackerSortOrder(): (
  a: import("./types").DocumentLineItem,
  b: import("./types").DocumentLineItem,
) => number {
  return (a, b) => {
    // null/undefined location sorts AFTER any named location so
    // unassigned bulk and custom items collect at the bottom.
    const locA = a.locationName ?? "￿";
    const locB = b.locationName ?? "￿";
    if (locA !== locB) return locA.localeCompare(locB);

    const catA = a.categoryName ?? "";
    const catB = b.categoryName ?? "";
    if (catA !== catB) return catA.localeCompare(catB);

    const nameA = a.model?.name ?? a.description ?? "";
    const nameB = b.model?.name ?? b.description ?? "";
    return nameA.localeCompare(nameB);
  };
}

/**
 * Restructure raw line items into the ordered array PDF templates consume.
 * See file header for the two modes.
 *
 * Returns the line items unchanged when no categories exist (minus any text
 * lines, on a warehouse doc) — legacy projects without any category structure
 * fall through this path.
 *
 * When `expandProjectGroups` is true AND `subHireGroups` are passed in,
 * items belonging to any sub-hire group get pulled out of their target
 * category and rendered in dedicated "Sub-Hire: <supplier> — <group>"
 * sections at the end. This lets warehouse staff see what's hired-in
 * vs owned at a glance, and lets the client at the loading bay see
 * the same separation on the delivery docket.
 */
export function structureLineItems(
  allLineItems: DocumentLineItem[],
  allCategories: CategoryForStructuring[] | undefined,
  options: StructureOptions = {},
  subHireGroups: SubHireGroupForStructuring[] = [],
): DocumentLineItem[] {
  const inputLineItems = options.omitInternal ? allLineItems.filter((li) => li.internal !== true) : allLineItems;
  const categories = options.omitInternal ? withoutInternalSections(allCategories) : allCategories;
  // Warehouse docs (expand / byContainer) never print a text line: they re-order
  // rows into packer-walk / case order, so a positional note would land beside
  // the wrong gear. See the file header.
  if (options.byContainer) {
    return structureLineItemsByContainer(withoutTextLines(inputLineItems), options.containers ?? []);
  }
  const expand = options.expandProjectGroups ?? false;
  const rawLineItems = expand ? withoutTextLines(inputLineItems) : inputLineItems;
  if (!categories || categories.length === 0) {
    return rawLineItems;
  }

  const packerSort = options.packerSort ?? false;
  const packerCompare = packerSort ? getPackerSortOrder() : null;

  /** Sort a slice in place when packerSort is on; no-op otherwise. */
  const maybeSort = (items: DocumentLineItem[]): DocumentLineItem[] => {
    if (!packerCompare) return items;
    return [...items].sort(packerCompare);
  };

  // Sub-hire extraction is only active in expand mode (warehouse docs).
  // Client-facing quote / invoice keep sub-hire items inside their target
  // category so the line totals roll up against the category subtotals.
  const subHireGroupIds = new Set(
    expand ? subHireGroups.map(g => g.id) : [],
  );

  /** True if the item should be pulled into a sub-hire section. */
  const isInSubHireSection = (li: DocumentLineItem): boolean => {
    if (!expand) return false;
    if (!li.subHireGroupId) return false;
    return subHireGroupIds.has(li.subHireGroupId);
  };

  /**
   * Resolve the bucket label for an item — `[Kit] <name>` for kit
   * parents (warehouse mode only), otherwise the provided category /
   * group label. Kit boundary wins over Project Group placement so a
   * kit parent that ALSO sits inside a Project Group renders under
   * its own kit section, not under the group.
   *
   * Only active in expand mode — quote / invoice keep kits inside
   * their category so subtotals roll up correctly.
   */
  const kitBucketLabel = (li: DocumentLineItem, fallback: string): string => {
    if (!expand) return fallback;
    const isKitParent = !!li.kitId && !li.isKitChild;
    if (!isKitParent) return fallback;
    const kitName = li.kit?.name ?? li.description ?? "Kit";
    return `[Kit] ${kitName}`;
  };

  // Build set of groupIds so we can filter out their child line items
  const groupIds = new Set<string>();
  for (const cat of categories) {
    for (const g of cat.groups) {
      groupIds.add(g.id);
    }
  }

  /**
   * Is `li` a member of `group`? `groupId` (the FK) is authoritative and
   * checked first — it's the only field guaranteed to hold regardless of
   * whether the member's own `categoryId` happens to be set (see the
   * "Uncategorized zone" note in the file header). The `groupTitle`+
   * `categoryName` string match is a fallback for callers that only ever
   * set the resolved display strings without the id (in practice: this
   * file's own test fixtures — real data from `buildDocumentLineItemData`
   * always sets `groupId` whenever `groupTitle` is resolved from it).
   */
  const isGroupMember = (li: DocumentLineItem, group: { id: string; title: string }, catName: string): boolean =>
    li.groupId ? li.groupId === group.id : li.groupTitle === group.title && li.categoryName === catName;

  const structured: DocumentLineItem[] = [];

  for (const cat of categories) {
    // Category price rollup — only ever active in collapse (client-facing)
    // mode. A warehouse doc expands its groups and prints no money at all, and
    // summing a bucket that holds BOTH a group's own bundle total and that
    // group's member rows would double-count, so the marker is never stamped
    // there. See src/lib/category-pricing-display.ts.
    const rollup = !expand && isRollupCategory(cat.pricingDisplay);
    // The category subtitle prints under the section heading on client-facing
    // docs only (collapse mode), like the rollup price.
    const subtitle = !expand ? cat.subtitle?.trim() || null : null;
    /** Stamp a row with its section state: `rollupCategory` marks a rolled-up
     *  section (every row, revealed ones included — they still count toward the
     *  subtotal), `priceHidden` marks THIS row's money cells as blank, and
     *  `sectionSubtitle` carries the category's subtitle on every row. */
    const withRollup = <T extends DocumentLineItem>(li: T, reveal?: boolean | null): T => {
      const stamped = subtitle ? { ...li, sectionSubtitle: subtitle } : li;
      return rollup
        ? {
            ...stamped,
            rollupCategory: true,
            priceHidden: isLinePriceHidden({
              pricingDisplay: cat.pricingDisplay,
              revealPriceInRollup: reveal ?? li.revealPriceInRollup ?? false,
            }),
          }
        : stamped;
    };

    // Ungrouped items in this category (have categoryId but no groupId).
    // Sub-hire items are excluded — they get their own section below.
    const ungroupedInCat = rawLineItems.filter(
      li =>
        li.categoryName === cat.name &&
        !li.groupTitle &&
        !li.isKitChild &&
        !li.isContainerLineItem &&
        !isInSubHireSection(li),
    );

    // Skip categories with no content. In collapse mode that means no
    // groups and no ungrouped items. In expand mode we want to surface
    // a category that has any group content (sub-hire items are
    // excluded from the count — they render in their own section).
    const hasGroupContent = expand
      ? cat.groups.some(g =>
          rawLineItems.some(
            li =>
              isGroupMember(li, g, cat.name) &&
              !li.isKitChild &&
              !li.isContainerLineItem &&
              !isInSubHireSection(li),
          ),
        )
      : cat.groups.length > 0;
    if (!hasGroupContent && ungroupedInCat.length === 0) continue;

    // Emit each group
    for (const group of cat.groups) {
      const price = group.price ?? 0;
      const discount = group.discount ?? 0;
      // #943: a group's `price` is now always a flat BUNDLE total (never a
      // per-day/per-week rate needing a duration multiplier — the group-level
      // rentalPeriod/rentalQuantity fields that used to imply one are retired).
      // Matches convex/lib/recalc.ts's groupRevenue exactly (bundlePrice × qty −
      // discount, clamped at 0, no duration term) — this fixes a latent mismatch
      // where the PDF used to multiply by `rentalQuantity` and recalc.ts didn't.
      const total = Math.max(0, group.quantity * price - discount);

      // Both modes bucket group rows under the category. In expand mode
      // the group renders as a bold parent row (kit-style) followed by
      // its members indented; the category bucket gives the warehouse
      // doc its outer section header.
      const bucketLabel = cat.name;

      // Both modes need the group's members now: expand mode renders all of
      // them, collapse mode renders only the ones deliberately disclosed
      // (src/lib/group-child-disclosure.ts).
      const groupChildren = rawLineItems.filter(
        li =>
          isGroupMember(li, group, cat.name) &&
          !li.isKitChild &&
          !li.isContainerLineItem &&
          !isInSubHireSection(li),
      );

      // Kit parents inside the group break out to their own `[Kit] X`
      // section at the top level. Non-kit members render indented under
      // the synthetic group parent via childLineItems.
      const groupKitParents = expand
        ? groupChildren.filter(c => !!c.kitId && !c.isKitChild)
        : [];
      const groupInlineMembers = expand
        ? groupChildren.filter(c => !(!!c.kitId && !c.isKitChild))
        : [];

      // Skip empty groups in expand mode — no header for nothing.
      // In collapse mode we still emit the synthetic row (legacy).
      if (expand && groupChildren.length === 0) continue;

      structured.push(withRollup({
        id: `group-${group.id}`,
        description: group.description || null,
        quantity: group.quantity,
        checkedOutQuantity: 0,
        unitPrice: price,
        // FLAT — a group bundle price, not a per-day/per-week rate (#943).
        pricingType: "FLAT",
        duration: 1,
        discount: discount > 0 ? discount : null,
        discountMode: discount > 0 ? group.discountMode ?? null : null,
        lineTotal: total,
        groupName: bucketLabel,
        categoryName: cat.name,
        groupTitle: group.title,
        isGroupRow: true,
        isOptional: false,
        notes: group.description || null,
        status: "CONFIRMED",
        model: { name: group.title },
        asset: null,
        bulkAsset: null,
        // Expand mode (warehouse): every non-kit member, indented under the
        // group parent. Collapse mode (client-facing): ONLY the members the
        // operator disclosed — `undefined` when none are, which is the exact
        // shape this row had before the feature existed.
        childLineItems: expand ? maybeSort(groupInlineMembers) : disclosedGroupChildren(groupChildren),
      }, group.revealPriceInRollup));

      // "Charge as extra" members bill BESIDE the bundle (convex/lib/groupExtra.ts), so a client-facing
      // document prints each as its own priced row right under the group's row. Warehouse docs (expand) already
      // list every member under the group and print no money.
      if (!expand) {
        for (const extra of maybeSort(groupChildren.filter(c => isChargeAsExtraFlag(c.chargeAsExtra)))) {
          structured.push(withRollup({ ...extra, groupName: bucketLabel }));
        }
      }

      // Kit parents that lived inside this group still get their own
      // `[Kit] <name>` section per the kit-boundary contract.
      if (expand) {
        for (const child of groupKitParents) {
          structured.push({ ...child, groupName: kitBucketLabel(child, bucketLabel) });
        }
      }
    }

    // Ungrouped items in this category render under the category bucket,
    // sorted in packer-walk order when the option is on. Kit parents
    // get promoted to a `[Kit] <name>` section instead.
    for (const li of maybeSort(ungroupedInCat)) {
      structured.push(withRollup({ ...li, groupName: kitBucketLabel(li, cat.name) }));
    }
  }

  // Items not in any category and not inside a group — render under their
  // own "Uncategorized" section (2026-07-28) so they're visibly separated
  // from whatever category prints above them, sorted in packer-walk order
  // when the option is on. Sub-hire items are excluded so they don't
  // double-appear (they render below).
  const uncategorized = rawLineItems.filter(li => {
    if (li.isKitChild || li.isContainerLineItem) return false;
    if (li.categoryName || li.groupTitle) return false;
    if (isInSubHireSection(li)) return false;
    if (li.groupId && groupIds.has(li.groupId)) return false;
    return true;
  });
  for (const li of maybeSort(uncategorized)) {
    structured.push({ ...li, groupName: kitBucketLabel(li, "Uncategorized") });
  }

  // Sub-hire sections — one per SubHireGroup that has actual items.
  // Sections render AFTER all categories so the org's owned gear comes
  // first on the doc and hired-in gear is clearly separated below.
  if (expand && subHireGroups.length > 0) {
    for (const shg of subHireGroups) {
      const items = rawLineItems.filter(
        li =>
          li.subHireGroupId === shg.id &&
          !li.isKitChild &&
          !li.isContainerLineItem,
      );
      if (items.length === 0) continue;

      const supplierPart = shg.supplierName ? `${shg.supplierName} — ` : "";
      const bucketLabel = `Sub-Hire: ${supplierPart}${shg.title}`;

      for (const li of maybeSort(items)) {
        structured.push({ ...li, groupName: bucketLabel });
      }
    }
  }

  return structured;
}

/** Drop text lines (warehouse docs never print them — see the file header). */
function withoutTextLines(items: DocumentLineItem[]): DocumentLineItem[] {
  return items.some(isTextLine) ? items.filter((li) => !isTextLine(li)) : items;
}

/** Drop Internal categories and Internal groups (omit mode). Their members are dropped by the line verdict. */
function withoutInternalSections(categories: CategoryForStructuring[] | undefined): CategoryForStructuring[] | undefined {
  return categories
    ?.filter((c) => c.internal !== true)
    .map((c) => (c.groups.some((g) => g.internal === true) ? { ...c, groups: c.groups.filter((g) => g.internal !== true) } : c));
}
