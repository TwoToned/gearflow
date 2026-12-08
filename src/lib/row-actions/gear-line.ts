import {
  ArrowRightLeft,
  AlertTriangle,
  BookmarkPlus,
  Boxes,
  CircleCheck,
  CircleDashed,
  CirclePlus,
  Copy,
  Eye,
  EyeOff,
  Handshake,
  Layers,
  ListChecks,
  MessageCircle,
  PackageOpen,
  Pencil,
  Puzzle,
  ReceiptText,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
  Truck,
  Wrench,
} from "lucide-react";

import { canRevealPriceInRollup } from "@/lib/category-pricing-display";
import { canDiscloseGroupChild } from "@/lib/group-child-disclosure";
import type { ActionItem, ActionMenuSpec, RowActionBuilder } from "@/lib/primitives/types";
import { canDuplicateLine } from "@/lib/line-duplicate";
import { canExcludeFromRoi } from "@/lib/roi";
import { saleLineHasPrepProgress } from "../../../convex/lib/saleSource";
import { canChargeAsExtra } from "../../../convex/lib/groupExtra";
import { canBeMarkedInternal, type InternalSource } from "../../../convex/lib/internalLine";

/** The facts about a gear line the menu depends on (all already on the row). */
export interface GearLineActionRow {
  title: string;
  status?: string | null;
  modelId?: string | null;
  type?: string | null;
  saleMode?: string | null;
  /** Prep progress: a picked / prepped / out sale cannot change its stock source. */
  salePickedAt?: number | null;
  prepStatus?: string | null;
  checkedOutQuantity?: number | null;
  isOptional?: boolean | null;
  assetId?: string | null;
  kitId?: string | null;
  isKitChild?: boolean | null;
  /** On a kit line: `ITEMIZED` (members priced) or anything else = one kit price. */
  pricingMode?: string | null;
  isCustomItem?: boolean | null;
  isContainerLineItem?: boolean | null;
  subHireId?: string | null;
  subHireItemId?: string | null;
  subHireGroupId?: string | null;
  supplierOrderId?: string | null;
  revealPriceInRollup?: boolean | null;
  showInGroupOnDocs?: boolean | null;
  /** "Charge as extra": a group member billed BESIDE the group's bundle (convex/lib/groupExtra.ts). */
  chargeAsExtra?: boolean | null;
  excludeFromRoi?: boolean | null;
  /** The DERIVED Internal verdict (convex/lib/internalLine.ts), inherited sources included; never the stored flag. */
  internal?: boolean | null;
  /** `line` = this row's own flag (the only one its menu can switch off); anything else is inherited. */
  internalSource?: InternalSource | null;
  /** Feeds `canBeMarkedInternal` (a child follows its parent). */
  parentLineItemId?: string | null;
  /** An open (not resolved) needs-review / follow-up marker exists. */
  hasOpenMarker?: boolean;
}

/**
 * Where the row sits, plus the handlers. A handler that is omitted means the
 * caller cannot do that action, so the item is absent (never disabled).
 */
export interface GearLineActionCtx {
  inRollupCategory?: boolean;
  inProjectGroup?: boolean;
  isSubHireGroupChild?: boolean;
  onEdit?: () => void;
  /** `Move to…` is ONE item: both targets make it a parent with `Category…` / `Group…` under it. */
  onMoveToCategory?: () => void;
  onMoveToGroup?: () => void;
  onEditAccessories?: () => void;
  /** `Attach to a task…` (UX Phase 10 Slice E): present only for a caller who may link tasks. */
  onAttachToTask?: () => void;
  /** Present only on a line that is short of stock (the `Short n` flag): opens the sub-hire sheet. */
  onSubHireShortfall?: () => void;
  /** The units short, for the label `Sub-hire the shortfall · n`. */
  shortBy?: number;
  /** `Mark optional` / `Make it count`: a plain patch of `isOptional`. Absent when the member cannot edit lines. */
  onToggleOptional?: () => void;
  /** A from-fleet sale only: put the stock back (the existing `unsellLineItemNative`). */
  onUnsell?: () => void;
  /** A new-stock sale not yet prepped: `Sell from the rental fleet…` (`saleSourceWrites`, exact Undo). */
  onSellFromFleet?: () => void;
  onMarker?: (status: "needs_review" | "follow_up" | "resolved") => void;
  onReportIssue?: () => void;
  onTogglePriceReveal?: () => void;
  onToggleGroupDisclosure?: () => void;
  /** `Charge as extra` / `Include in bundle` on a group member (`setChargeAsExtraNative`, exact Undo). Absent when the caller cannot edit lines or the job's pricing is locked (the server refuses it too). */
  onToggleChargeAsExtra?: () => void;
  onToggleRoiExclusion?: () => void;
  /** `Mark internal` / `Make it billable` (`setInternalNative`, exact Undo). Absent when the caller cannot edit lines. */
  onToggleInternal?: () => void;
  /** `Duplicate` (`duplicateLineNative`, exact Undo): absent when the member cannot edit lines. */
  onDuplicate?: () => void;
  /** A kit line's pricing mode switch (`kitPricingWrites`, exact Undo); absent when the member cannot edit lines. */
  onSetKitPricing?: (to: "ITEMIZED" | "KIT_PRICE") => void;
  /** `Sync members from the kit` for THIS kit line (`resyncProjectKitsNative` with a `lineItemId`). */
  onSyncKit?: () => void;
  /** `Rename`: a custom line or a group member (the caller decides which rows it fits). */
  onRename?: () => void;
  /** `Comment`: opens the line's discussion thread (the badge is the other way in). */
  onComment?: () => void;
  onRemove?: () => void;
  /** Caller-built items for stateful entries (e.g. the custom-unit conversion). */
  extraItems?: ActionItem[];
}

type Entry = ActionItem | false | undefined | null;

function editItems(ctx: GearLineActionCtx): Entry[] {
  return [
    ctx.onEdit && { key: "edit", label: "Edit", group: "edit", kbd: "E", icon: Pencil, onSelect: ctx.onEdit },
    ctx.onRename && { key: "rename", label: "Rename", group: "edit", icon: Pencil, onSelect: ctx.onRename },
    ctx.onEditAccessories && {
      key: "edit-accessories", label: "Edit accessories", group: "edit", icon: Puzzle, onSelect: ctx.onEditAccessories,
    },
  ];
}

/** `Move to…` is one item, whatever the targets: a parent when there are two, the single target otherwise. */
function moveItem(ctx: GearLineActionCtx): Entry {
  const { onMoveToCategory: cat, onMoveToGroup: grp } = ctx;
  if (cat && grp) {
    return {
      key: "move", label: "Move to…", group: "organise", kbd: "M", icon: ArrowRightLeft, onSelect: cat,
      children: [
        { key: "move-category", label: "Category…", group: "organise", onSelect: cat },
        { key: "move-group", label: "Group…", group: "organise", onSelect: grp },
      ],
    };
  }
  const only = cat ?? grp;
  return (
    only && {
      key: cat ? "move-category" : "move-group", label: cat ? "Move to category…" : "Move to group…", group: "organise", kbd: "M",
      icon: ArrowRightLeft, onSelect: only,
    }
  );
}

function unsellItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  const ok = ctx.onUnsell && row.type === "SALE" && row.saleMode === "FROM_RENTAL_STOCK";
  return (
    ok && {
      key: "unsell", label: "Un-sell (back to the fleet)", group: "edit", icon: PackageOpen, onSelect: ctx.onUnsell!,
      confirm: {
        title: `Put ${row.title} back in the fleet?`,
        body: "The unit(s) return to available stock. The sale line stays on the job, priced; remove it too if the sale is off.",
        confirmLabel: "Put back",
      },
    }
  );
}

/**
 * A new-stock sale only, and only BEFORE the line is prepped (owner decision 2026-12-01; the server refuses it
 * otherwise, `convex/lib/saleSource.ts` is the one predicate): opens the fleet-unit choice.
 */
function sellFromFleetItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  const ok =
    ctx.onSellFromFleet && row.type === "SALE" && row.saleMode === "NEW_STOCK" && !!row.modelId && !saleLineHasPrepProgress(row, []);
  return ok && { key: "sell-from-fleet", label: "Sell from the rental fleet…", group: "edit", icon: Boxes, onSelect: ctx.onSellFromFleet! };
}

/** A kit line only: the one switch between members priced and one kit price (the label names the OTHER mode). */
function kitPricingItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  if (!ctx.onSetKitPricing || !row.kitId || row.isKitChild) return false;
  const itemized = row.pricingMode === "ITEMIZED";
  const to = itemized ? "KIT_PRICE" : "ITEMIZED";
  return {
    key: "kit-pricing",
    label: itemized ? "Price as one kit price" : "Price by members",
    group: "organise",
    icon: Layers,
    onSelect: () => ctx.onSetKitPricing?.(to),
  };
}

function organiseItems(row: GearLineActionRow, ctx: GearLineActionCtx): Entry[] {
  return [
    ctx.onDuplicate && canDuplicateLine(row) && { key: "duplicate", label: "Duplicate", group: "organise", icon: Copy, onSelect: ctx.onDuplicate },
    // A kit's own line only: re-reads the kit's CURRENT members into this job.
    ctx.onSyncKit && !!row.kitId && !row.isKitChild && {
      key: "sync-kit", label: "Sync members from the kit", group: "organise", icon: RefreshCw, onSelect: ctx.onSyncKit,
    },
    kitPricingItem(row, ctx),
    ctx.onSubHireShortfall && {
      key: "sub-hire-shortfall",
      label: ctx.shortBy ? `Sub-hire the shortfall · ${ctx.shortBy}` : "Sub-hire the shortfall",
      group: "organise", icon: Truck, onSelect: ctx.onSubHireShortfall,
    },
    moveItem(ctx),
    ctx.onAttachToTask && { key: "attach-task", label: "Attach to a task…", group: "organise", icon: ListChecks, onSelect: ctx.onAttachToTask },
  ];
}

function revealItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  const ok =
    !row.internal &&
    ctx.inRollupCategory &&
    ctx.onTogglePriceReveal &&
    canRevealPriceInRollup({
      inProjectGroup: ctx.inProjectGroup,
      isSubHireGroupChild: ctx.isSubHireGroupChild,
      isKitChild: row.isKitChild,
    });
  return (
    ok && {
      key: "price-reveal", label: row.revealPriceInRollup ? "Hide this price" : "Show this price", group: "documents",
      icon: row.revealPriceInRollup ? EyeOff : Eye, onSelect: ctx.onTogglePriceReveal!,
    }
  );
}

function discloseItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  const ok = !row.internal && ctx.inProjectGroup && ctx.onToggleGroupDisclosure && canDiscloseGroupChild(row);
  return (
    ok && {
      key: "group-disclosure", label: row.showInGroupOnDocs ? "Hide this item" : "Show this item", group: "documents",
      icon: row.showInGroupOnDocs ? EyeOff : Eye, onSelect: ctx.onToggleGroupDisclosure!,
    }
  );
}

function chargeAsExtraItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  const ok = ctx.inProjectGroup && ctx.onToggleChargeAsExtra && canChargeAsExtra({ ...row, groupId: "in-group" }, { internal: !!row.internal });
  return (
    ok && {
      key: "charge-as-extra", label: row.chargeAsExtra ? "Include in bundle" : "Charge as extra", group: "documents",
      icon: row.chargeAsExtra ? Layers : CirclePlus, onSelect: ctx.onToggleChargeAsExtra!,
    }
  );
}

function optionalItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  // Optional and Internal are mutually exclusive: an Internal row is never offered to the client, so `Mark optional` is absent.
  const ok = ctx.onToggleOptional && !row.isKitChild && !row.isContainerLineItem && (row.isOptional || !row.internal);
  return (
    ok && {
      key: "optional", label: row.isOptional ? "Make it count" : "Mark optional", group: "documents",
      icon: row.isOptional ? CircleCheck : CircleDashed, onSelect: ctx.onToggleOptional!,
    }
  );
}

/**
 * `Make it billable` only on a row whose OWN flag is the source; an inherited verdict (category / group / kit) has no verb
 * here (switch it off where it lives). `Mark internal` is offered exactly when `canBeMarkedInternal` says the line may carry it.
 */
function internalItem(row: GearLineActionRow, ctx: GearLineActionCtx): Entry {
  if (!ctx.onToggleInternal) return false;
  if (row.internal) {
    return row.internalSource === "line" && { key: "internal", label: "Make it billable", group: "documents", icon: ReceiptText, onSelect: ctx.onToggleInternal };
  }
  return canBeMarkedInternal(row).ok && { key: "internal", label: "Mark internal", group: "documents", icon: Wrench, onSelect: ctx.onToggleInternal };
}

function documentItems(row: GearLineActionRow, ctx: GearLineActionCtx): Entry[] {
  return [revealItem(row, ctx), discloseItem(row, ctx), chargeAsExtraItem(row, ctx), optionalItem(row, ctx), internalItem(row, ctx)];
}

function markerItems(row: GearLineActionRow, ctx: GearLineActionCtx): Entry[] {
  const mark = ctx.onMarker;
  return [
    mark && { key: "needs-review", label: "Needs review", group: "reporting", icon: BookmarkPlus, onSelect: () => mark("needs_review") },
    mark && { key: "follow-up", label: "Follow up", group: "reporting", icon: Handshake, onSelect: () => mark("follow_up") },
    mark && row.hasOpenMarker && { key: "resolve-marker", label: "Resolve marker", group: "reporting", icon: RefreshCw, onSelect: () => mark("resolved") },
    ctx.onComment && { key: "comment", label: "Comment", group: "reporting", icon: MessageCircle, onSelect: ctx.onComment },
  ];
}

function reportingItems(row: GearLineActionRow, ctx: GearLineActionCtx): Entry[] {
  return [
    ctx.onToggleRoiExclusion &&
      canExcludeFromRoi(row) && {
        key: "roi", label: row.excludeFromRoi ? "Include in ROI" : "Exclude from ROI", group: "reporting",
        icon: row.excludeFromRoi ? TrendingUp : TrendingDown, onSelect: ctx.onToggleRoiExclusion,
      },
    ...markerItems(row, ctx),
    // Only a deployed line can have an issue reported (GitHub #898).
    ctx.onReportIssue && row.status === "CHECKED_OUT" && {
      key: "report-issue", label: "Report issue", group: "reporting", icon: AlertTriangle, onSelect: ctx.onReportIssue,
    },
  ];
}

function dangerItems(row: GearLineActionRow, ctx: GearLineActionCtx): Entry[] {
  return [
    ctx.onRemove && {
      key: "delete", label: "Delete", group: "danger", kbd: "D", danger: true, icon: Trash2, onSelect: ctx.onRemove,
      confirm: {
        title: `Delete ${row.title}?`,
        body: "Removes this line from the job, releases its reservation and drops it from documents. Quotes already sent keep their copy.",
        confirmLabel: "Delete line",
      },
    },
  ];
}

/**
 * The gear line's ⋯ menu as a pure function — the Equipment row's menu today,
 * and (Phase 3) the warehouse row's, so both surfaces share one gear menu
 * (spec §5.2). Every `when` is evaluated here; an action that does not apply
 * is absent from the spec.
 */
export const buildGearLineActions: RowActionBuilder<GearLineActionRow, GearLineActionCtx> = (row, ctx): ActionMenuSpec => ({
  items: [
    ...editItems(ctx),
    ...(ctx.extraItems ?? []),
    unsellItem(row, ctx),
    sellFromFleetItem(row, ctx),
    ...organiseItems(row, ctx),
    ...documentItems(row, ctx),
    ...reportingItems(row, ctx),
    ...dangerItems(row, ctx),
  ].filter((e): e is ActionItem => !!e),
});
