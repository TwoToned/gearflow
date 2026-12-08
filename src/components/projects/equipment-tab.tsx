"use client";

import React, { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { readMigratedLocalStorage } from "@/lib/local-storage-migrate";
import { api } from "../../../convex/_generated/api";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { type CategoryPricingDisplay } from "@/lib/category-pricing-display";
import { refreshProjectDetail } from "@/hooks/use-project-detail";
import { useProjectCategoryWrites } from "@/hooks/use-project-categories-writes";
import { useProjectGroupWrites } from "@/hooks/use-project-groups-writes";
import { useCategorySlotWrites } from "@/hooks/use-category-slots-writes";
import { useNativeEquipmentTab } from "@/hooks/use-native-equipment-tab";
import {
  computeLineTotal,
  type OptimisticLineEdit,
} from "@/hooks/use-native-line-item-writes";
import { useEquipmentDnd } from "@/hooks/use-equipment-dnd";
import { useCanDo } from "@/lib/use-permissions";
import { usePathname, useRouter } from "next/navigation";
import { SubHireOrderSheet, type OrderSheetSource } from "./sub-hire-order-sheet";
import { EquipmentAdd } from "./equipment-add-bar";
import { usePackingPlan } from "@/hooks/use-packing-plan";
import { collectPlannableLines } from "@/lib/packing-tab";
import { buildServicesSection, type ServiceSource } from "./equipment-services-section";
import { EquipmentFooter } from "./equipment-footer";
import { EquipmentToolbar } from "./equipment-toolbar";
import { indexSelectableLines, selectedBulk } from "./equipment-bulk";
import { summarizeJob } from "./equipment-summary";
import { useEquipmentBulkWrites, useEquipmentLineCopyWrites } from "./use-equipment-bulk-writes";
import { useEquipmentFilter } from "@/hooks/use-equipment-filter";
import { bulkEquipmentDetail } from "@/lib/row-actions/bulk-equipment";
import { EquipmentClientView } from "./equipment-client-view";
import { useEquipmentClientView, useEquipmentViewParam } from "@/hooks/use-equipment-client-view";
import { toast } from "sonner";
import { ConvexError } from "convex/values";

import { useProjectServices } from "@/hooks/use-project-services";
import { useGroupTemplates } from "@/hooks/use-group-templates";
import { useGroupTemplateWrites } from "@/hooks/use-group-templates-writes";
import {
  useLineItemWrites,
  updateLineItemFromPayload,
  type BulkLineItemPatch,
} from "@/hooks/use-line-item-writes";
import {
  computeInlineLineItemPayload,
  computeRowSheetPayload,
  reverseRowSheetPatch,
  type InlineLineItemPatch,
  type RowSheetPatch,
} from "@/lib/line-item-edit-payload";
import { useIsMobile } from "@/hooks/use-mobile";
import { EquipmentRowEditor, type EquipmentRowEditorTarget } from "./equipment-row-editor";
import { computeInlineSubHireItemInput, type SubHireItemRowLike, type InlineSubHireItemPatch } from "@/lib/sub-hire-item-edit-payload";
import { useSubHireWrites } from "@/hooks/use-sub-hire-writes";
import { BulkBar } from "@/components/ui/bulk-bar";
import { BulkDeleteDialog } from "@/components/ui/bulk-delete-dialog";
import { BulkEditLineItemsDialog } from "./bulk-edit-line-items-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCurrency } from "@/lib/formatters";
import { useActiveOrganization } from "@/lib/auth-client";
import { UnifiedAddDialog, type UnifiedAddKind } from "./unified-add-dialog";
import { MoveSubHireGroupDialog } from "./move-sub-hire-group-dialog";
import { MoveProjectGroupDialog } from "./move-project-group-dialog";
import { PriceEditDialog, type PriceEditTarget } from "./price-edit-dialog";
import { MoveItemToCategoryDialog } from "./move-item-to-category-dialog";
import { MoveItemToGroupDialog } from "./move-item-to-group-dialog";
import { EditGroupDialog } from "./edit-group-dialog";
import { DeleteGroupDialog } from "./delete-group-dialog";
import { DeleteCategoryDialog } from "./delete-category-dialog";
import { SaveAsTemplateDialog } from "./save-as-template-dialog";
import { AddCategoryDialog } from "./add-category-dialog";
import { RenameCategoryDialog } from "./rename-category-dialog";
import { AddGroupToolbarDialog } from "./add-group-toolbar-dialog";
import { EditLineItemDialog } from "./edit-line-item-dialog";
import { useKitsWithAccessories } from "@/hooks/use-kit-accessory-details";
import { EditAccessoryPlanDialog } from "./edit-accessory-plan-dialog";
import { AccessoryRemovalDialog } from "./accessory-removal-dialog";
import { planAfterPuttingBack, planAfterRemoving, planInputOf, removalNeedsReason } from "@/lib/accessory-plan-row";
import type { AccessoryPlanInput } from "@/hooks/use-line-item-writes";
import { SubHireOrderDialog } from "./sub-hire-order-dialog";
import { SubHireShortfallSheet, shortfallWithCategory, type ShortfallTarget } from "./sub-hire-shortfall-sheet";
import {
  type LineItemData,
  type GroupData,
  type CategoryData,
  type SubHireGroupData,
  type OverbookedInfo,
  type GroupInlinePricePatch,
} from "./equipment-rows";
import { ReassignProvider, type ReassignTarget, type ReassignSerial } from "./reassign-context";
import { CustomUnitProvider, type CustomUnitContextValue } from "./custom-unit-context";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { visibleRowIds } from "@/components/ui/line-row";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { buildBulkEquipmentActions } from "@/lib/row-actions/bulk-equipment";
import { ReportIssueDialog } from "@/components/warehouse/report-issue-dialog";
import { AttachToTaskDialog } from "@/components/projects/tasks-notes/attach-to-task-dialog";
import { useCollaborationWrites } from "@/hooks/use-collaboration-writes";
import { EquipmentList } from "./equipment-list";
import { buildOrdersSection, orderRowId, type OrderSource } from "./equipment-orders-section";
import type { SubHireOrderStatus } from "@/lib/sub-hire-transitions";
import { useProject } from "@/hooks/use-projects";
import { buildEquipmentSections, equipmentColumns, withSectionSelection, type EquipmentHandlers } from "./equipment-sections";
import type { CommentCount } from "./equipment-row-extras";
import { useEquipmentLineExtras } from "./use-equipment-line-extras";
import { useEquipmentTextLines } from "./use-equipment-text-lines";
import { createPurchaseOrderWithUndo } from "./create-purchase-order";
import { useProjectPricingLock } from "@/hooks/use-project-lock";
import { resolveLockCopy, scrollToLockStrip } from "@/lib/lock-copy";

interface EquipmentTabProps {
  projectId: string;
  rentalStartDate?: Date | null;
  rentalEndDate?: Date | null;
  /** D3 (#1107) — auto-opens the "Add equipment" dialog with this model
   *  pre-selected, once, when set. Set only by the "Add <model> to it"
   *  chained hand-off deep link (`?modelId=` on this tab's URL), never by
   *  an ordinary tab visit. */
  autoOpenAddModelId?: string;
  /** Project Versioning v2, Phase 5 (#1231) — the version being VIEWED
   *  (`?v=`'s resolved id), or undefined for the project's live version.
   *  Threaded straight to `equipmentTab.bundle`'s own `versionId` arg so
   *  every existing/edited row on screen belongs to the viewed version. */
  versionId?: string;
  /** The viewed version's number (the live one's when not viewing another),
   *  named in the Client view's header: `Client view · v3`. */
  versionNumber?: number;
  /** #1221 follow-up — Phase 5 (D15) greyed the "Add ▾" trigger while
   *  viewing a non-live version, because every create mutation this tab
   *  calls stamped its new row onto the project's LIVE version
   *  unconditionally. Every one of those mutations now takes an optional
   *  `versionId` (defaulting to live), and `EquipmentTab` threads its own
   *  `versionId` prop through to all of them (own-stock/kit/custom-item/
   *  group/category/apply-template), so nothing left to gate here — the
   *  page no longer passes a reason, but the prop stays for a FUTURE
   *  disable reason (e.g. a permission gate), not removed outright. One
   *  narrower exception survives inside the "Add" dialog itself: the
   *  "Sale" kind (`unified-add-dialog.tsx`) always applies to the live
   *  version (it sells REAL stock immediately, not a plan entry), so it
   *  stays disabled specifically while viewing non-live — see that file's
   *  header comment. */
  addDisabledReason?: string;
}


// ─── Main component ──────────────────────────────────────────────────────────

export function EquipmentTab({ projectId, rentalStartDate, rentalEndDate, autoOpenAddModelId, versionId, versionNumber, addDisabledReason }: EquipmentTabProps) {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const warehouseWrites = useWarehouseWrites();

  const invalidate = useCallback(() => {
    refreshProjectDetail(projectId);
  }, [projectId]);

  // Browser-direct project-group writes (create / update / price / delete / reorder /
  // move) — guarded api.projectGroupsWrites.* mutations; each folds the suggested-price
  // recompute + in-mutation recalcProjectTotals + audit into one transaction. Hoisted
  // above the native read-layer path (below) so useEquipmentDnd — which needs both
  // this and lineItemWrites — can be called before `native` without a TDZ violation.
  const groupWrites = useProjectGroupWrites();

  // Browser-direct cross-type category-slot writes (reorder mixed groups + the
  // move/create-and-place flows used by the move dialogs AND group
  // drag-and-drop). Hoisted here (same reason as groupWrites above) so
  // useEquipmentDnd can be called before `native` without a TDZ violation.
  const categorySlotWrites = useCategorySlotWrites();

  // Browser-direct project-category writes (create / rename / delete / reorder) —
  // guarded api.projectCategoriesWrites.* mutations; category reads are reactive.
  // Hoisted here too (same TDZ reason as groupWrites/categorySlotWrites above) so
  // useEquipmentDnd — which now also drives category drag-and-drop reorder — can
  // be called before `native` is computed.
  const categoryWrites = useProjectCategoryWrites();

  // Browser-direct line-item writes (update / remove / reorder). Each guarded
  // api.lineItemWrites.* mutation folds the availability re-check +
  // recalcProjectTotals + audit + collab feed into one transaction.
  const lineItemWrites = useLineItemWrites();

  // Browser-direct sub-hire writes — used here for inline edits on sub-hire
  // GROUP CHILD line items (updateSubHireItemNative, keyed by subHireItemId
  // instead of the derived line's own id) and the sub-hire group's own
  // inline cost/charge cells (updateGroup). PriceEditDialog/SubHireOrderDialog
  // own their own separate instances of this same hook for their dialogs.
  const subHireWrites = useSubHireWrites();

  // #1230 — one `useProjectPricingLock` subscription backs every money-field
  // lock in this tab (price/discount edit dialogs, bulk edit). `moneyLocked`
  // mirrors the server's `assertPricingUnlocked` gate condition directly —
  // structure (add/remove/reorder/move) is NEVER gated, only a MONEY write.
  const pricingLock = useProjectPricingLock(projectId, orgId);
  const moneyLocked = pricingLock.pricingLocked;
  const lockReason = resolveLockCopy(pricingLock).oneLiner;

  // Drag-and-drop is client-gated on the SAME permission every reorder/move
  // mutation already enforces server-side (`project:manage_line_items`) —
  // unlike the old ▲/▼ buttons (which rendered unconditionally for any
  // viewer), a dragged handle should simply not exist for someone who can't
  // write. #1230: reordering/moving is structural and never rejected by the
  // pricing lock, so there is no longer a locked state to also disable it for.
  const canDragEquipment = useCanDo("project", "manage_line_items");
  const canCreateSubHire = useCanDo("subHire", "create");
  const canLinkTasks = useCanDo("project", "update");
  const canUpdateSubHire = useCanDo("subHire", "update");
  // `Create PO` makes a purchase order: it needs the order change AND the right to create supplier orders.
  const canCreateSupplierOrder = useCanDo("supplier", "create");
  const canCreatePo = canUpdateSubHire && canCreateSupplierOrder;
  const canUpdateAsset = useCanDo("asset", "update");
  const [attachItem, setAttachItem] = useState<LineItemData | null>(null);

  // Native read-layer path (Phase 4 — the six server-action shared-resource reads +
  // the useProjectEquipmentLiveSync doorbell are retired here). ALL six equipment
  // views come from ONE reactive equipmentTab.bundle subscription (reconstructed
  // client-side); writes are still server actions whose convex.mutation pushes the
  // delta to this subscription, so no doorbell→refetch is needed.
  // Optimistic line-item edits (Phase 5d, flag-gated): the edited row updates
  // instantly by overlaying the pending fields onto the bundle; the real write still
  // goes through the updateLineItem server action, and the overlay is cleared once it
  // settles. See use-native-line-item-writes.ts.
  const [pendingEdits, setPendingEdits] = useState<ReadonlyMap<string, OptimisticLineEdit>>(
    () => new Map(),
  );
  const clearPendingEdit = useCallback((id: string) => {
    setPendingEdits((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Drag-and-drop for LINE ITEMS, GROUPS, and CATEGORIES. "Latest ref"
  // pattern (see use-equipment-dnd.ts's file header) resolves the circular
  // dependency between this hook's `orderOverlay`/`groupOrderOverlay`/
  // `categoryOrderOverlay` (needed BEFORE useNativeEquipmentTab reconstructs
  // categories/uncategorizedItems below) and its drag handlers (which need
  // those SAME reconstructed trees to resolve a drop) — the refs are written
  // AFTER `native` is computed, every render, and read only later from a
  // dnd-kit event, never during render.
  const categoriesRef = useRef<CategoryData[]>([]);
  const uncategorizedItemsRef = useRef<LineItemData[]>([]);
  const uncategorizedProjectGroupsRef = useRef<GroupData[]>([]);
  const uncategorizedSubHireGroupsRef = useRef<SubHireGroupData[]>([]);
  const dnd = useEquipmentDnd({
    projectId,
    categoriesRef,
    uncategorizedItemsRef,
    uncategorizedProjectGroupsRef,
    uncategorizedSubHireGroupsRef,
    lineItemWrites,
    groupWrites,
    categorySlotWrites,
    categoryWrites,
    onSettled: invalidate,
  });

  // Footer total = the project's STORED anchors, live version only (a viewed
  // historical version has no stored totals of its own, so it prints none).
  const projectDoc = useProject(projectId);

  const native = useNativeEquipmentTab(
    projectId,
    orgId,
    pendingEdits,
    dnd.orderOverlay,
    dnd.groupOrderOverlay,
    dnd.categoryOrderOverlay,
    versionId,
  );

  // #1230: removing a line item/group is structural — never gated by the
  // pricing lock, so no justification/dialog wrapper is needed anymore.

  // Passive section/group/line-item collaboration state: one review-marker
  // subscription and one comment-count subscription for the whole project,
  // then row lookups by target key. This avoids mounting a getReviewMarker
  // hook PER ROW — LineItemRow used to do exactly that (an extra live
  // subscription per line item, un-dedupeable since each row's targetId
  // differs), which is why collaboration.getReviewMarker was thousands of
  // calls/month on a small org (Phase 0 baseline,
  // docs/designs/perf-convex-efficiency-2026-06.md Finding #4).
  // listReviewMarkersForEntity already returns every target under this
  // project (no targetType filter), so the same map covers section/group/
  // category rows AND line-item rows.
  const reviewMarkers = useAuthedQuery(
    api.collaboration.listReviewMarkersForEntity,
    orgId ? { orgId, entityType: "project", entityId: projectId } : "skip"
  );
  const markerByTarget = React.useMemo(
    () => new Map((reviewMarkers ?? []).map((m) => [m.targetId, m])),
    [reviewMarkers]
  );
  // Per-line / per-group discussion counts: one live query for the whole project.
  const commentCounts = useAuthedQuery(
    api.collaboration.listThreadCommentCounts,
    orgId ? { orgId, entityType: "project", entityId: projectId } : "skip"
  ) as Record<string, CommentCount> | undefined;

  // Packing-case labels for the planned-case chip (read-only here; planned on the Packing tab).
  // `warehouse:read` gates the server read (a viewer has none), so the query is skipped for them rather than thrown.
  const canReadWarehouse = useCanDo("warehouse", "read");
  const containers = useAuthedQuery(
    api.projectContainers.listForProject,
    orgId && canReadWarehouse ? { orgId, projectId, versionId } : "skip"
  );
  const caseLabels = React.useMemo(() => new Map((containers ?? []).map((c) => [c.id, c.label])), [containers]);

  // Category sections the user has collapsed (all open by default), and the
  // deployed line whose "Report issue" dialog is open.
  const [collapsedCategories, setCollapsedCategories] = useState<ReadonlySet<string>>(() => new Set());
  const [reportIssueItem, setReportIssueItem] = useState<LineItemData | null>(null);
  const { setReviewMarker } = useCollaborationWrites();

  // Move-sub-hire-group dialog state (Phase 6b kebab action).
  const [moveSubHireGroup, setMoveSubHireGroup] = useState<{ id: string; title: string } | null>(null);

  // Move-project-group dialog state (Fix A — project groups can move
  // between categories now; mirrors the sub-hire flow).
  const [moveProjectGroup, setMoveProjectGroup] = useState<{ id: string; title: string } | null>(null);

  // Unified PriceEditDialog target (Phase 6c kebab action — works for
  // both project groups and sub-hire groups).
  const [priceEditTarget, setPriceEditTarget] = useState<PriceEditTarget | null>(null);

  // 8H — "Show margin" toggle reveals a Cost column. Persisted to
  // localStorage so each user keeps the column they prefer. Default OFF.
  const SHOW_COST_KEY = "rvlt-flow-projects-show-cost";
  const LEGACY_SHOW_COST_KEY = "gearflow-projects-show-cost"; // pre-rebrand
  const [showCostColumn, setShowCostColumn] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return (
        readMigratedLocalStorage(SHOW_COST_KEY, LEGACY_SHOW_COST_KEY) === "true"
      );
    } catch {
      return false;
    }
  });
  const toggleShowCostColumn = useCallback(() => {
    setShowCostColumn((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_COST_KEY, String(next));
      } catch {
        // ignore — localStorage may be disabled
      }
      return next;
    });
  }, []);

  const [showAddCategory, setShowAddCategory] = useState(false);

  // Unified add dialog state (own-stock / kit / sub-hire / custom)
  const [showUnifiedAdd, setShowUnifiedAdd] = useState(false);
  const [unifiedAddKind, setUnifiedAddKind] = useState<UnifiedAddKind>("own-stock");
  const [unifiedAddTarget, setUnifiedAddTarget] = useState<{
    categoryId?: string;
    groupId?: string;
    label?: string;
  }>({});

  // D3 (#1107) — the chained "Add <model> to it" hand-off deep link opens
  // straight into the own-stock add dialog with that model already chosen.
  // Runs once per mount (a ref guard, not a dep-array trick) — if the user
  // closes the dialog it must stay closed on its own, not reopen on some
  // unrelated re-render. `pendingAutoModelId` (not the raw `autoOpenAddModelId`
  // prop) is what actually reaches UnifiedAddDialog's `preselectedModelId`,
  // and is cleared the moment the dialog closes — otherwise the preselect
  // would silently leak into every LATER manual "Add" click for the rest of
  // the tab's lifetime, since the prop itself stays truthy long after this
  // one auto-triggered open is done with.
  const autoOpenedRef = useRef(false);
  const [pendingAutoModelId, setPendingAutoModelId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!autoOpenAddModelId || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    setUnifiedAddKind("own-stock");
    setUnifiedAddTarget({});
    setPendingAutoModelId(autoOpenAddModelId);
    setShowUnifiedAdd(true);
  }, [autoOpenAddModelId]);

  // Sub-hire order dialog state
  const [showSubHireOrderDialog, setShowSubHireOrderDialog] = useState(false);
  const [servicesCollapsed, setServicesCollapsed] = useState(false);
  const [managingSubHireId, setManagingSubHireId] = useState<string | null>(null);




  // Delete confirmation state
  const [deleteCategoryTarget, setDeleteCategoryTarget] = useState<CategoryData | null>(null);
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);
  const [deleteGroupInfo, setDeleteGroupInfo] = useState<{
    title: string;
    price: number;
    itemCount: number;
  } | null>(null);

  // Add group from toolbar state
  const [showAddGroupFromToolbar, setShowAddGroupFromToolbar] = useState(false);

  // Save group as template dialog state
  const [saveAsTemplateGroup, setSaveAsTemplateGroup] = useState<{ id: string; title: string } | null>(null);

  // Move-item dialog state. Split into two flows (v0.9.3.0):
  //   - moveItemToCategory: pick a category (or Uncategorised); item
  //     lands as standalone under that category.
  //   - moveItemToGroup: pick a group; item adopts the group's category.
  // Each opens independently so the user can pick one path from the
  // kebab without going through a chooser.
  const [moveItemToCategory, setMoveItemToCategory] = useState<{
    lineItemId: string;
    initialCategoryId?: string;
  } | null>(null);
  const [moveItemToGroup, setMoveItemToGroup] = useState<{
    lineItemId: string;
    initialGroupId?: string;
  } | null>(null);

  // EditLineItemDialog target — body owns its own form state + availability query.
  const [editLineItem, setEditLineItem] = useState<LineItemData | null>(null);
  // EditAccessoryPlanDialog target — the dialog fetches the line's current
  // accessoryPlan itself (not on LineItemData), so this just needs enough of
  // the row to resolve the accessory catalog (modelId/assetId/quantity).
  const [editAccessoryItem, setEditAccessoryItem] = useState<LineItemData | null>(null);
  // An accessory row's "Remove with a reason…" target (a catalog DEFAULT needs its reason before it comes off).
  const [takeOffTarget, setTakeOffTarget] = useState<{ parent: LineItemData; child: LineItemData } | null>(null);
  // Shortfall → sub-hire sheet target (row ⋯ › "Sub-hire shortfall").
  const [shortfall, setShortfall] = useState<ShortfallTarget | null>(null);
  // Bulk `Sub-hire N short`: the same sheet, walked one short line at a time.
  const [shortfallQueue, setShortfallQueue] = useState<ShortfallTarget[]>([]);
  // Phone: the row editor sheet (a row tap), instead of the desktop's inline cells.
  const isPhone = useIsMobile();
  const [rowEditor, setRowEditor] = useState<EquipmentRowEditorTarget | null>(null);
  // The clicked item's current placement — line items don't carry categoryId/groupId
  // directly (the tree position IS the placement), so each onEdit call site captures
  // it from the same closure the neighbouring onMoveToCategory/onMoveToGroup use.
  const [editLineItemPlacement, setEditLineItemPlacement] = useState<{
    categoryId?: string;
    groupId?: string;
  }>({});

  // Bulk-operations dialog state (act on the current multi-selection).
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkMoveGroupOpen, setBulkMoveGroupOpen] = useState(false);
  const [bulkMoveCategoryOpen, setBulkMoveCategoryOpen] = useState(false);

  // Group edit dialog state
  // EditGroupDialog target — body owns its own form state, keyed by group.id.
  const [editGroupData, setEditGroupData] = useState<GroupData | null>(null);

  // Category rename state
  const [renameCategoryId, setRenameCategoryId] = useState<string | null>(null);
  const [renameCategoryValue, setRenameCategoryValue] = useState("");

  // Expanded groups state
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);

  // All six equipment views come from the single native subscription.
  const categories = native.categories;
  const isLoading = native.isLoading;
  const uncategorizedItems = native.uncategorizedItems;
  const uncategorizedSubHireGroups = native.uncategorizedSubHireGroups;
  const uncategorizedProjectGroups = native.uncategorizedProjectGroups;

  // "Latest ref" hand-off to useEquipmentDnd (see that hook's file header and
  // the comment on its call above). Written in an effect (not during render —
  // react-hooks/refs correctly flags a bare `ref.current = x` in the render
  // body) so it still always holds the latest committed tree by the time any
  // subsequent drag-end callback reads it, which can only happen after this
  // render has committed and the rows are interactive.
  useEffect(() => {
    categoriesRef.current = categories;
    uncategorizedItemsRef.current = uncategorizedItems;
    uncategorizedProjectGroupsRef.current = uncategorizedProjectGroups;
    uncategorizedSubHireGroupsRef.current = uncategorizedSubHireGroups;
  }, [categories, uncategorizedItems, uncategorizedProjectGroups, uncategorizedSubHireGroups]);

  // Sub-hire item id -> full source row, built from both categorized and
  // uncategorized sub-hire groups' children. Inline edits on a sub-hire
  // GROUP CHILD row (handleInlineLineItemUpdate below) look up the current
  // full item here — updateSubHireItemNative is a full-replace mutation
  // (unlike patchNative's set/clear), so every other field needs to round-trip
  // unchanged alongside the one the cell actually edited. Declared before the
  // isLoading/isMobile early returns (and before handleInlineLineItemUpdate's
  // useCallback, which closes over it) so it's always initialized by the time
  // anything in this render could reference it.
  const subHireItemsById = useMemo(() => {
    const map = new Map<string, SubHireItemRowLike>();
    for (const g of [
      ...(categories as CategoryData[]).flatMap((c) => c.subHireGroupTargets ?? []),
      ...(uncategorizedSubHireGroups as SubHireGroupData[]),
    ]) {
      for (const it of g.items ?? []) map.set(it.id, it);
    }
    return map;
  }, [categories, uncategorizedSubHireGroups]);

  // ── Reassign: candidate same-model target lines for the per-unit picker, plus
  // the move handler. Built from the reconstructed tree so a unit can be moved to
  // any other line of its model on this project. The label carries the container
  // (category / group) so two same-model lines are distinguishable.
  const [reassignPendingUnitId, setReassignPendingUnitId] = useState<string | null>(null);
  const reassignTargetsByModel = React.useMemo(() => {
    const map = new Map<string, ReassignTarget[]>();
    const add = (line: LineItemData, context: string) => {
      // These scopes are already top-level (reconstruct excludes kit children).
      if (!line.modelId || line.isKitChild) return;
      const assigned = Math.max(line.units?.length ?? 0, line.asset?.assetTag ? 1 : 0);
      const label =
        line.description && line.description !== line.model?.name
          ? `${context} · ${line.description}`
          : context;
      const arr = map.get(line.modelId) ?? [];
      arr.push({ id: line.id, label, full: assigned >= (line.quantity ?? 0) });
      map.set(line.modelId, arr);
    };
    for (const cat of categories as CategoryData[]) {
      for (const li of cat.lineItems ?? []) add(li, cat.name);
      for (const g of cat.groups ?? []) for (const li of g.lineItems ?? []) add(li, `${cat.name} › ${g.title}`);
    }
    for (const li of uncategorizedItems as LineItemData[]) add(li, "Uncategorised");
    for (const g of uncategorizedProjectGroups as GroupData[]) for (const li of g.lineItems ?? []) add(li, g.title);
    return map;
  }, [categories, uncategorizedItems, uncategorizedProjectGroups]);

  const handleReassignUnit = useCallback(
    (unitId: string, targetLineItemId: string) => {
      setReassignPendingUnitId(unitId);
      warehouseWrites.reassignLineItemUnit(projectId, unitId, targetLineItemId)
        .then((res) => {
          if (res.moved) toast.success(`Moved ${res.assetTag ?? "unit"} to a different line`);
        })
        .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't reassign that unit"))
        .finally(() => setReassignPendingUnitId(null));
    },
    [projectId, warehouseWrites],
  );

  // Kit-member reassign (Phase 4): a member swaps its SERIAL (a same-model
  // AVAILABLE asset), not its line. Gather the models present as kit members, load
  // available inventory for just those models, and expose a serials-by-model map +
  // swap handler alongside the loose-gear line targets.
  const kitMemberModelIds = React.useMemo(() => {
    const ids = new Set<string>();
    const scan = (line: LineItemData) => {
      for (const c of line.childLineItems ?? []) {
        if (c.isKitChild && c.childKind !== "ACCESSORY" && c.modelId) ids.add(c.modelId);
      }
    };
    for (const cat of categories as CategoryData[]) {
      for (const li of cat.lineItems ?? []) scan(li);
      for (const g of cat.groups ?? []) for (const li of g.lineItems ?? []) scan(li);
    }
    for (const li of uncategorizedItems as LineItemData[]) scan(li);
    for (const g of uncategorizedProjectGroups as GroupData[]) for (const li of g.lineItems ?? []) scan(li);
    return [...ids];
  }, [categories, uncategorizedItems, uncategorizedProjectGroups]);

  const availableKitAssets = useAuthedQuery(
    api.assets.listByModelIds,
    orgId && kitMemberModelIds.length > 0 ? { orgId, modelIds: kitMemberModelIds } : "skip",
  );

  const reassignSerialsByModel = React.useMemo(() => {
    const map = new Map<string, ReassignSerial[]>();
    for (const a of availableKitAssets ?? []) {
      if (a.status !== "AVAILABLE" || a.isActive === false || !a.modelId || !a.assetTag) continue;
      const arr = map.get(a.modelId) ?? [];
      arr.push({ assetId: a.id, assetTag: a.assetTag });
      map.set(a.modelId, arr);
    }
    for (const arr of map.values()) arr.sort((x, y) => x.assetTag.localeCompare(y.assetTag));
    return map;
  }, [availableKitAssets]);

  const handleReassignKitMember = useCallback(
    (unitId: string, newAssetId: string) => {
      setReassignPendingUnitId(unitId);
      warehouseWrites.reassignKitMemberSerial(projectId, unitId, newAssetId)
        .then((res) => {
          if (res.moved) toast.success(`Swapped kit serial to ${res.toAssetTag ?? "the new asset"}`);
        })
        .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't swap that serial"))
        .finally(() => setReassignPendingUnitId(null));
    },
    [projectId, warehouseWrites],
  );

  // "Convert to custom item" (FEATUREDOCS/12): planning-time conversion. The custom unit is
  // born prepped (nothing to pick); startPrep:false so planning never moves the job to PREPPING.
  const [customUnitPendingLineIds, setCustomUnitPendingLineIds] = useState<ReadonlySet<string>>(new Set());
  const runCustomUnitWrite = useCallback(
    (lineItemId: string, write: () => Promise<unknown>, success: string, failure: string) => {
      setCustomUnitPendingLineIds((prev) => new Set(prev).add(lineItemId));
      write()
        .then(() => toast.success(success))
        .catch((e: unknown) => toast.error(e instanceof Error ? e.message : failure))
        .finally(() =>
          setCustomUnitPendingLineIds((prev) => {
            const next = new Set(prev);
            next.delete(lineItemId);
            return next;
          }),
        );
    },
    [],
  );
  const customUnitValue = React.useMemo<CustomUnitContextValue>(
    () => ({
      pendingLineIds: customUnitPendingLineIds,
      convert: (lineItemId) =>
        runCustomUnitWrite(
          lineItemId,
          () => warehouseWrites.convertUnitToOffInventory(projectId, lineItemId, false),
          "Converted 1 to a custom item",
          "Couldn't convert to a custom item",
        ),
      convertBack: (lineItemId) =>
        runCustomUnitWrite(
          lineItemId,
          () => warehouseWrites.convertUnitBackToInventory(projectId, lineItemId),
          "Converted back to inventory",
          "Couldn't convert back to inventory",
        ),
    }),
    [customUnitPendingLineIds, runCustomUnitWrite, warehouseWrites, projectId],
  );

  const reassignValue = React.useMemo(
    () => ({
      targetsByModel: reassignTargetsByModel,
      reassign: handleReassignUnit,
      pendingUnitId: reassignPendingUnitId,
      serialsByModel: reassignSerialsByModel,
      reassignKitMember: handleReassignKitMember,
    }),
    [reassignTargetsByModel, handleReassignUnit, reassignPendingUnitId, reassignSerialsByModel, handleReassignKitMember],
  );
  const overbookedMap = native.overbookedMap;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const projectSubHires = native.projectSubHires as any[];

  const { data: templates = [] } = useGroupTemplates(orgId);
  const templateWrites = useGroupTemplateWrites();

  const { data: servicesData } = useProjectServices(projectId);

  // List · Client view (spec §7). The view lives in the URL (`?view=client`,
  // D11) so it survives a reload and can be linked. The Client view re-reads
  // whenever the tab's own reactive trees change identity.
  const eqView = useEquipmentViewParam();
  // Find + Filter (`?q=` / `?filter=`), List view only.
  const eqFilter = useEquipmentFilter();
  const clientViewSource = useMemo(
    () => [native.categories, native.uncategorizedItems, native.uncategorizedProjectGroups, native.uncategorizedSubHireGroups, servicesData, projectDoc],
    [native.categories, native.uncategorizedItems, native.uncategorizedProjectGroups, native.uncategorizedSubHireGroups, servicesData, projectDoc],
  );
  const clientView = useEquipmentClientView({
    projectId,
    versionId,
    enabled: eqView.value === "client",
    source: clientViewSource,
  });

  const templateOptions = templates.map(
    (t) => ({ id: t.id, name: t.name, description: t.description, itemCount: t.items.length })
  );
  // The add popover's Templates chip: the same saved templates, offered as results with their members as words.
  const addTemplates = useMemo(
    () =>
      templates.map((t) => ({
        id: t.id,
        name: t.name,
        itemCount: t.items.length,
        members: t.items.map((it) => `${it.model?.name ?? it.kit?.name ?? "Item"} ×${it.quantity}`).join(", "),
      })),
    [templates],
  );

  // (groupWrites / categorySlotWrites / categoryWrites / lineItemWrites /
  // subHireWrites / invalidate are declared earlier in this component, above
  // `native` — useEquipmentDnd needs all but subHireWrites before native's
  // orderOverlay/groupOrderOverlay/categoryOrderOverlay can be computed. See
  // that block's comment.)

  // Optimistic delete: a removed row vanishes from the list INSTANTLY (instead of
  // lingering until the server round-trip + the reactive refetch land). The id is
  // rolled back on error (row reappears) and pruned once the refetch confirms the
  // deletion. Bridges the gap between the mutation and the live refresh.
  const [pendingRemovalIds, setPendingRemovalIds] = useState<ReadonlySet<string>>(() => new Set());

  // ─── Mutations ───────────────────────────────────────────────────────────

  const createCategoryMut = useServerMutation({
    // #1221 follow-up — lands on the version being viewed (absent = live).
    mutationFn: (name: string) => categoryWrites.create(projectId, name, versionId),
    onSuccess: () => {
      invalidate();
      setShowAddCategory(false);
      toast.success("Category created");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const renameCategoryMut = useServerMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => categoryWrites.update(id, name),
    onSuccess: () => {
      invalidate();
      setRenameCategoryId(null);
      toast.success("Category renamed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Move up / Move down in the category head's ⋯: the SAME `reorderCategoriesNative`
  // the drag-and-drop uses, handed the list with one neighbour swapped. Structural,
  // never gated by the pricing lock.
  const moveCategoryMut = useServerMutation({
    mutationFn: ({ id, direction }: { id: string; direction: "up" | "down" }) => {
      const ids = categoriesRef.current.map((c) => c.id);
      const from = ids.indexOf(id);
      const to = direction === "up" ? from - 1 : from + 1;
      if (from < 0 || to < 0 || to >= ids.length) return Promise.resolve();
      [ids[from], ids[to]] = [ids[to], ids[from]];
      return categoryWrites.reorder({ orderedIds: ids });
    },
    onSuccess: () => invalidate(),
    onError: (e: Error) => toast.error(e.message),
  });

  // Category price rollup — flips a category between per-line pricing and one
  // derived subtotal on client-facing documents (src/lib/category-pricing-display.ts).
  const setCategoryPricingDisplayMut = useServerMutation({
    mutationFn: ({ id, pricingDisplay }: { id: string; pricingDisplay: CategoryPricingDisplay }) =>
      categoryWrites.setPricingDisplay(id, pricingDisplay),
    onSuccess: (_result, variables) => {
      invalidate();
      toast.success(
        variables.pricingDisplay === "ROLLUP"
          ? "Combined price shown for this category on client documents"
          : "Individual prices shown for this category on client documents",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Category price rollup, per-item reveal — prints ONE row's own price inside
  // a rolled-up category. Display-only: `setPriceReveal` sends a minimal patch
  // and patchNative recomputes lineTotal from the row's own unchanged inputs.
  const togglePriceRevealMut = useServerMutation({
    mutationFn: ({ item }: { item: LineItemData }) =>
      lineItemWrites.setPriceReveal(item.id, !item.revealPriceInRollup, {
        entityName: item.description ?? "Line item",
      }),
    onSuccess: (_result, variables) => {
      invalidate();
      toast.success(
        variables.item.revealPriceInRollup
          ? "Price hidden on client documents"
          : "Price shown on client documents",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Category price rollup, per-item reveal for a GROUP's collapsed bundle row.
  // Separate from the line-item toggle because a group is a different entity
  // with its own mutation, not because the semantics differ.
  const toggleGroupPriceRevealMut = useServerMutation({
    mutationFn: ({ group }: { group: GroupData }) =>
      groupWrites.setPriceReveal(group.id, !group.revealPriceInRollup),
    onSuccess: (_result, variables) => {
      invalidate();
      toast.success(
        variables.group.revealPriceInRollup
          ? "Price hidden on client documents"
          : "Price shown on client documents",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Group child disclosure — lists ONE member of a Project Group under the
  // group's collapsed row on client-facing documents (description + quantity,
  // never a price: the group's bundle price is the charge). Display-only, so
  // like the reveal toggle it sends a minimal patch and moves no money.
  const toggleGroupChildDisclosureMut = useServerMutation({
    mutationFn: ({ item }: { item: LineItemData }) =>
      lineItemWrites.setGroupChildDisclosure(item.id, !item.showInGroupOnDocs, {
        entityName: item.description ?? "Line item",
      }),
    onSuccess: (_result, variables) => {
      invalidate();
      toast.success(
        variables.item.showInGroupOnDocs
          ? "Item hidden on client documents"
          : "Item shown under its group on client documents",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Revenue allocation, per-item opt-out (#1249) — "this gear earned nothing".
  // The line takes no share of its group/kit bundle price and never counts
  // toward model ROI. Internal reporting only: the project's totals, the
  // invoice and every client-facing document are untouched, which is why this
  // is available even on a price-locked project. patchNative's post-write
  // recalc re-runs the allocation, so the sibling shares move with it.
  const toggleRoiExclusionMut = useServerMutation({
    mutationFn: ({ item }: { item: LineItemData }) =>
      lineItemWrites.setRoiExclusion(item.id, !item.excludeFromRoi, {
        entityName: item.description ?? "Line item",
      }),
    onSuccess: (_result, variables) => {
      invalidate();
      toast.success(
        variables.item.excludeFromRoi
          ? "Item counts toward ROI again"
          : "Item excluded from ROI — the rest of its group keeps the revenue",
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteCategoryMut = useServerMutation({
    mutationFn: (id: string) => categoryWrites.remove(id),
    onSuccess: () => {
      invalidate();
      toast.success("Category deleted — items moved to uncategorized");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const moveLineItemMut = useServerMutation({
    mutationFn: ({ lineItemId, targetGroupId, targetCategoryId }: {
      lineItemId: string;
      targetGroupId: string | null;
      targetCategoryId: string | null;
    }) => groupWrites.moveLineItem({ lineItemId, targetGroupId, targetCategoryId }),
    onSuccess: () => {
      invalidate();
      // Close whichever dialog drove this mutation. Cheap to call
      // both setters — only the one with state actually re-renders.
      setMoveItemToCategory(null);
      setMoveItemToGroup(null);
      toast.success("Item moved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Browser-direct native path. patchNative re-checks availability (on qty increase) +
  // recalcs + audits + emits the collab feed atomically. NOTE: it has no baseUpdatedAt
  // stale-revision guard (the server action's optimistic-concurrency check) — edit
  // locks remain the first line of defence. Reactive useQuery renders the updated row.
  // Shared by the full edit dialog AND inline cell edits below — one write path,
  // two entry points (POLICY.md R-3.1).
  const updateLineItemMutationFn = ({ id, data, allowOverbook }: { id: string; data: Record<string, unknown>; allowOverbook?: boolean; baseUpdatedAt?: string | number | null }) => {
    return updateLineItemFromPayload(lineItemWrites, id, data, allowOverbook ?? false);
  };

  const updateLineItemMut = useServerMutation({
    mutationFn: updateLineItemMutationFn,
    onSuccess: (_r: unknown, { id }: { id: string }) => {
      invalidate();
      // Drop the optimistic overlay — the reactive bundle now carries the server value.
      clearPendingEdit(id);
      setEditLineItem(null);
      toast.success("Item updated");
    },
    onError: (e: Error, { id }: { id: string }) => {
      // Rollback: remove the overlay so the row reverts to the server state.
      clearPendingEdit(id);
      toast.error(e.message);
    },
  });

  // Same write as updateLineItemMut, minus the dialog-close/success-toast side
  // effects — a table cell already shows its own save state, and the row's
  // `justChanged` flash (equipment-rows.tsx, on `updatedAt` changing) is
  // feedback enough. Errors still toast, EXCEPT `INSUFFICIENT_STOCK` — that
  // one is a quantity overbook, which `InlineEditableQuantity` handles itself
  // via its own confirm-and-retry step; toasting it here too would just be a
  // redundant, less actionable copy of the same message.
  const updateLineItemInlineMut = useServerMutation({
    mutationFn: updateLineItemMutationFn,
    onSuccess: (_r: unknown, { id }: { id: string }) => {
      invalidate();
      clearPendingEdit(id);
    },
    onError: (e: Error, { id }: { id: string }) => {
      clearPendingEdit(id);
      const isOverbook =
        e instanceof ConvexError &&
        typeof e.data === "object" &&
        e.data !== null &&
        (e.data as { code?: unknown }).code === "INSUFFICIENT_STOCK";
      if (!isOverbook) toast.error(e.message);
    },
  });

  // Inline (click-to-edit, save-on-blur) cell edits — equipment-rows.tsx's
  // `onInlineUpdate`. Builds the exact same payload the full edit dialog
  // would (computeInlineLineItemPayload -> computeEditLineItemPayload), just
  // for a single changed field, and runs it through the identical
  // update/optimistic-overlay path. A "quantity" patch carries its own
  // `allowOverbook` (false on the first attempt, true only on a confirmed
  // retry from `InlineEditableQuantity`'s overbook prompt) — every other
  // field never touches availability, so `allowOverbook: false` is always
  // correct for them.
  // The phone sheet's save: ONE patchNative through the same mutation fn as the inline cells and
  // the dialog. Unlike an inline cell it toasts (with Undo = this same write with the reverse
  // patch), and its errors reach the sheet (it keeps the typed values and says why: an overbook,
  // a pricing lock, a cleared price that still has a discount).
  const saveRowSheet = useCallback(
    async (item: LineItemData, patch: RowSheetPatch): Promise<void> => {
      const write = (p: RowSheetPatch) =>
        updateLineItemMutationFn({ id: item.id, data: computeRowSheetPayload(item, p) as unknown as Record<string, unknown>, allowOverbook: false });
      await write(patch);
      invalidate();
      toast.success("Item updated", {
        action: {
          label: "Undo",
          onClick: () => void write(reverseRowSheetPatch(item, patch)).then(() => invalidate(), (e: Error) => toast.error(e.message)),
        },
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- updateLineItemMutationFn is re-created per render, reads lineItemWrites
    [invalidate, lineItemWrites],
  );

  const handleInlineLineItemUpdate = useCallback(
    (item: LineItemData, patch: InlineLineItemPatch) => {
      if (item.subHireGroupId != null) {
        // Sub-hire GROUP CHILD — routes through updateSubHireItemNative
        // (keyed by the SOURCE subHireItems row, not the derived line's own
        // id), never patchNative. A direct patchNative edit would silently
        // vanish the next time anything in that sub-hire order changes
        // (regenerateSubHireLines deletes + recreates every derived line).
        // equipment-rows.tsx only ever sends description/notes/unitPrice/
        // discountPercent patches for these rows, never the $/% "discount"
        // variant — see InlineSubHireItemPatch.
        const subHireItemId = item.subHireItemId;
        const source = subHireItemId ? subHireItemsById.get(subHireItemId) : undefined;
        if (!subHireItemId || !source) {
          const err = new Error("This item's sub-hire data hasn't loaded yet — try again in a moment.");
          toast.error(err.message);
          return Promise.reject(err);
        }
        const input = computeInlineSubHireItemInput(source, patch as InlineSubHireItemPatch);
        return subHireWrites
          .updateItem(subHireItemId, input)
          .then(() => invalidate())
          .catch((e: Error) => {
            toast.error(e.message);
            throw e;
          });
      }

      const payload = computeInlineLineItemPayload(item, patch as Exclude<InlineLineItemPatch, { field: "discountPercent" }>);
      setPendingEdits((prev) => {
        const next = new Map(prev);
        next.set(item.id, {
          quantity: payload.quantity,
          unitPrice: payload.unitPrice,
          discount: payload.discount,
          description: payload.description,
          notes: payload.notes,
          lineTotal: computeLineTotal(payload.unitPrice, payload.quantity, payload.duration, payload.discount),
        });
        return next;
      });
      const baseUpdatedAt =
        item.updatedAt instanceof Date ? item.updatedAt.toISOString() : (item.updatedAt ?? null);
      return updateLineItemInlineMut.mutateAsync({
        id: item.id,
        data: payload as unknown as Record<string, unknown>,
        allowOverbook: patch.field === "quantity" ? patch.allowOverbook : false,
        baseUpdatedAt,
      });
    },
    [updateLineItemInlineMut, subHireWrites, subHireItemsById, invalidate],
  );

  // Inline cost/charge cells on a sub-hire GROUP's own row (SubHireGroupRow)
  // — the same updateGroup call PriceEditDialog's sub-hire branch uses
  // (price-edit-dialog.tsx), just triggered per-cell instead of via the
  // dialog. title/quantity resend unchanged (updateGroupNative full-replaces
  // those); cost/charge are set-or-clear (omitted = left alone), so only the
  // one changed field needs to be passed. Not lock-gated — the sub-hire
  // group mutation never checks the project financial lock, matching
  // PriceEditDialog's existing (also ungated) sub-hire branch.
  const handleInlineSubHireGroupPriceUpdate = useCallback(
    (group: SubHireGroupData, patch: { cost?: number | null; charge?: number | null }) =>
      subHireWrites
        .updateGroup(group.id, {
          title: group.title,
          quantity: group.quantity,
          ...(patch.cost !== undefined ? { cost: patch.cost } : {}),
          ...(patch.charge !== undefined ? { charge: patch.charge } : {}),
        })
        .then(() => invalidate())
        .catch((e: Error) => {
          toast.error(e.message);
          throw e;
        }),
    [subHireWrites, invalidate],
  );

  // Inline price/discount cells on a regular PROJECT group's own row
  // (GroupRow) — the same updateGroupPriceNative call PriceEditDialog's
  // project branch / EditGroupDialog make. Unlike the sub-hire group's
  // updateGroup, this mutation IS financial-lock-gated server-side (see
  // GroupInlinePricePatch's doc comment), so GroupRow wraps these cells in
  // <LockedField>. `price` is always-required/full-replace (resend the
  // current value when only discount changed); `discount`/`discountMode` are
  // set-or-clear-when-provided (resend the current price, omit discount
  // entirely, when only price changed) — mirrors EditGroupDialog's own
  // handleSave, which has this exact same "clearing the discount input
  // doesn't actually clear a stored discount" characteristic already
  // (resolveDiscountAmount returns undefined for a blank field, and
  // undefined = "leave untouched" server-side, not "clear").
  const handleInlineGroupPriceUpdate = useCallback(
    (group: GroupData, patch: GroupInlinePricePatch) => {
      const currentPrice = group.price != null ? Number(group.price) : 0;
      const call =
        patch.field === "price"
          ? groupWrites.updatePrice(group.id, patch.value ?? 0)
          : groupWrites.updatePrice(group.id, currentPrice, patch.value, patch.discountMode);
      return call.then(() => invalidate()).catch((e: Error) => {
        toast.error(e.message);
        throw e;
      });
    },
    [groupWrites, invalidate],
  );

  const removeMut = useServerMutation({
    mutationFn: async (id: string) => {
      // Browser-direct native path. removeNative applies the child-guard + cascade
      // (children + units) + recalc + audit + collab atomically. Result unused
      // (onSuccess just invalidates), so it resolves void. Structural — never
      // gated by the pricing lock (#1230).
      if (!lineItemWrites.enabled) throw new Error("Not ready — try again in a moment.");
      await lineItemWrites.remove(id);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Item removed");
    },
    onError: (e: Error, id: string) => {
      // Rollback the optimistic hide so the row reappears.
      setPendingRemovalIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast.error(e.message);
    },
  });

  // Optimistically hide the row, then fire the delete. Every row's onRemove uses this.
  const handleRemoveItem = useCallback(
    (id: string) => {
      setPendingRemovalIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      removeMut.mutate(id);
    },
    [removeMut],
  );

  // ─── Bulk mutations (operate on the current multi-selection) ───────────────

  const bulkDeleteMut = useServerMutation({
    mutationFn: (ids: string[]) => {
      if (!lineItemWrites.enabled) throw new Error("Not ready — try again in a moment.");
      return lineItemWrites.removeMany(ids);
    },
    onSuccess: (r: { removed: number; skipped: number }) => {
      invalidate();
      selection.clear();
      setBulkDeleteOpen(false);
      toast.success(
        `Removed ${r.removed} item${r.removed === 1 ? "" : "s"}` +
          (r.skipped ? ` (${r.skipped} skipped — kit/accessory children)` : ""),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkEditMut = useServerMutation({
    mutationFn: async ({ ids, patch, internal }: { ids: string[]; patch: BulkLineItemPatch; internal?: boolean }) => {
      if (!lineItemWrites.enabled) throw new Error("Not ready — try again in a moment.");
      const hasPatch = Object.keys(patch).length > 0;
      const what = `${ids.length} item${ids.length === 1 ? "" : "s"}`;
      // Internal is its OWN write (`setInternalNative`, never `patchManyNative`), and Optional excludes it, so the order
      // matters: Make-billable runs BEFORE a patch that ticks Optional; Mark-internal runs AFTER one that unticks it.
      const internalFirst = internal === false && patch.isOptional === true;
      if (internalFirst) await lineCopyWrites.setInternal("lines", ids, false, what);
      const r = hasPatch ? await lineItemWrites.updateMany(ids, patch) : null;
      if (internal !== undefined && !internalFirst) await lineCopyWrites.setInternal("lines", ids, internal, what);
      return r;
    },
    onSuccess: (r: { updated: number; skipped: number } | null) => {
      invalidate();
      selection.clear();
      setBulkEditOpen(false);
      if (r) toast.success(`Updated ${r.updated} item${r.updated === 1 ? "" : "s"}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const bulkMoveMut = useServerMutation({
    mutationFn: ({
      ids,
      targetGroupId,
      targetCategoryId,
    }: {
      ids: string[];
      targetGroupId: string | null;
      targetCategoryId: string | null;
    }) => groupWrites.moveLineItems({ lineItemIds: ids, targetGroupId, targetCategoryId }),
    onSuccess: (r: { moved: number; skipped: number }) => {
      invalidate();
      selection.clear();
      setBulkMoveGroupOpen(false);
      setBulkMoveCategoryOpen(false);
      toast.success(`Moved ${r.moved} item${r.moved === 1 ? "" : "s"}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Explicit, PM-initiated: pulls in any DEFAULT accessory added to a model/asset
  // in the catalog AFTER a line was already added to this job. Never automatic —
  // see resyncProjectAccessoriesNative for why a catalog edit doesn't push itself
  // onto every open project.
  const resyncAccessoriesMut = useServerMutation({
    mutationFn: () => {
      if (!lineItemWrites.enabled) throw new Error("Not ready — try again in a moment.");
      return lineItemWrites.resyncProjectAccessories(projectId);
    },
    onSuccess: (r: { linesChecked: number; linesUpdated: number; childrenAdded: number; childrenRemoved: number }) => {
      invalidate();
      if (r.linesUpdated === 0) {
        toast.success("Already up to date with the catalog defaults");
        return;
      }
      const parts = [
        r.childrenAdded ? `+${r.childrenAdded} added` : null,
        r.childrenRemoved ? `-${r.childrenRemoved} removed` : null,
      ].filter(Boolean);
      toast.success(
        `Updated ${r.linesUpdated} line${r.linesUpdated === 1 ? "" : "s"}` +
          (parts.length ? ` (${parts.join(", ")})` : ""),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Companion to resyncAccessoriesMut — see resyncProjectKitsNative for why a kit
  // membership edit doesn't push itself onto every open project automatically.
  const resyncKitsMut = useServerMutation({
    mutationFn: () => {
      if (!lineItemWrites.enabled) throw new Error("Not ready — try again in a moment.");
      return lineItemWrites.resyncProjectKits(projectId);
    },
    onSuccess: (r: { linesChecked: number; linesUpdated: number; childrenAdded: number; childrenRemoved: number; unpricedChildrenAdded: number }) => {
      invalidate();
      if (r.linesUpdated === 0) {
        toast.success("Already up to date with the kit's catalog membership");
        return;
      }
      const parts = [
        r.childrenAdded ? `+${r.childrenAdded} added` : null,
        r.childrenRemoved ? `-${r.childrenRemoved} removed` : null,
      ].filter(Boolean);
      toast.success(
        `Updated ${r.linesUpdated} kit line${r.linesUpdated === 1 ? "" : "s"}` +
          (parts.length ? ` (${parts.join(", ")})` : "") +
          (r.unpricedChildrenAdded > 0 ? ` — ${r.unpricedChildrenAdded} added unpriced, review pricing` : ""),
      );
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // No prune needed: a successfully-removed id simply stops matching any rendered
  // row (the refetch drops it). ids are cuids (never reused), so a retained dead id
  // is a harmless no-op in the filters — and skipping a prune effect avoids a
  // setState-in-effect cascading render. The set only grows within a mounted
  // session and resets on navigation.


  const saveAsTemplateMut = useServerMutation({
    mutationFn: ({ groupId, name, description }: { groupId: string; name: string; description?: string }) =>
      templateWrites.saveGroupAsTemplate(groupId, name, description),
    onSuccess: (t: { name?: string }) => {
      const name = t?.name ?? "Template";
      toast.success(`Saved as template "${name}"`);
      setSaveAsTemplateGroup(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createGroupMut = useServerMutation({
    // #1221 follow-up — both branches land on the version being viewed
    // (absent = live).
    mutationFn: async ({ categoryId, title, templateId }: { categoryId: string | null; title: string; templateId?: string }) => {
      if (templateId) {
        // Templates are category-scoped concepts — fall back to no-template
        // when the user picks Uncategorised so they can still create the
        // group structurally. The template can be applied via a follow-up
        // move + recalculate if they later want to materialise its items.
        if (!categoryId) {
          await groupWrites.create(projectId, null, title, versionId);
          return;
        }
        const tpl = templates.find((t) => t.id === templateId);
        await templateWrites.applyTemplate({
          templateId,
          projectId,
          categoryId,
          title,
          items: (tpl?.items ?? []).map((it) => ({
            modelId: it.modelId,
            kitId: it.kitId,
            quantity: it.quantity,
          })),
          versionId,
        });
        return;
      }
      await groupWrites.create(projectId, categoryId, title, versionId);
    },
    onSuccess: () => {
      invalidate();
      toast.success("Group created");
    },
    onError: (e: Error) => toast.error(e.message),
  });


  const deleteGroupMut = useServerMutation({
    mutationFn: (groupId: string) => groupWrites.remove(groupId),
    onSuccess: () => {
      invalidate();
      setDeleteGroupId(null);
      setDeleteGroupInfo(null);
      toast.success("Group deleted — items moved to standalone");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateGroupMut = useServerMutation({
    mutationFn: ({ groupId, data }: { groupId: string; data: Partial<{ title: string; description: string; quantity: number; xeroAccountCode: string; xeroTaxType: string }> }) =>
      groupWrites.update(groupId, data),
    onSuccess: () => {
      invalidate();
      setEditGroupData(null);
      toast.success("Group updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ─── List model + selection (before the loading return: these are hooks) ───
  const typedCategories = categories as CategoryData[];
  const hasCategories = typedCategories.length > 0;
  const orphanSubHireGroups = uncategorizedSubHireGroups as SubHireGroupData[];
  const orphanProjectGroups = uncategorizedProjectGroups as GroupData[];
  const hasUncategorized =
    (uncategorizedItems as LineItemData[]).length > 0 ||
    orphanSubHireGroups.length > 0 ||
    orphanProjectGroups.length > 0;
  const draftSubHireIds = new Set<string>();
  for (const sh of projectSubHires) {
    if (sh.status === "DRAFT") draftSubHireIds.add(sh.id as string);
  }

  const openAdd = (target: { categoryId?: string; groupId?: string; label: string }, kind: UnifiedAddKind) => {
    setUnifiedAddTarget(target);
    setUnifiedAddKind(kind);
    setShowUnifiedAdd(true);
  };
  // Orders-row ⋯ › next lifecycle step / Cancel: the SAME write the order
  // dialog's Actions menu fires (`subHireWrites.setStatus`).
  const setSubHireStatusMut = useServerMutation({
    mutationFn: ({ id, next }: { id: string; next: SubHireOrderStatus }) => subHireWrites.setStatus(id, next),
    onSuccess: () => {
      toast.success("Order status updated");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const openOrder = (subHireId: string | null) => {
    setManagingSubHireId(subHireId);
    setShowSubHireOrderDialog(true);
  };
  // `Open the order` is the order sheet; its Edit / Add an item reach the existing order dialog.
  const [orderSheetId, setOrderSheetId] = useState<string | null>(null);
  const openOrderSheet = (subHireId: string) => setOrderSheetId(subHireId);
  const duplicateOrder = (id: string) =>
    void subHireWrites.duplicate(id).then(
      (r) => {
        invalidate();
        toast.success(`Duplicated as ${r.orderNumber}`);
      },
      (e: Error) => toast.error(e.message),
    );
  // `Services on documents` ↗: the services are edited on Logistics.
  const router = useRouter();
  const pathname = usePathname();
  const openLogistics = () => router.push(`${pathname}?tab=labour`);
  // Row verbs added with the §7.1 menus. Each is an EXISTING write; a toast says what happened and
  // carries the exact reverse where the write has one (Mark optional, accessory take-off / put-back).
  const runWrite = (write: Promise<unknown>, done: string, undo?: () => Promise<unknown>) =>
    write.then(
      () => {
        invalidate();
        toast.success(done, undo ? { action: { label: "Undo", onClick: () => void undo().then(() => invalidate(), (e: Error) => toast.error(e.message)) } } : undefined);
      },
      (e: Error) => toast.error(e.message),
    );
  const setOptional = (item: LineItemData, optional: boolean) =>
    lineItemWrites.update(
      item.id,
      optional ? { isOptional: true, updatedAt: Date.now() } : { isOptional: false, updatedAt: Date.now() },
      [],
      { entityName: item.description ?? "Line item", allowOverbook: false },
    );
  const savePlan = (parent: LineItemData, next: AccessoryPlanInput, done: string) => {
    const prior = planInputOf(parent.accessoryPlan);
    return runWrite(lineItemWrites.updateAccessoryPlan(parent.id, next), done, () => lineItemWrites.updateAccessoryPlan(parent.id, prior));
  };
  const takeOffAccessory = (parent: LineItemData, child: LineItemData) => {
    if (removalNeedsReason(parent.accessoryPlan, child)) {
      setTakeOffTarget({ parent, child });
      return;
    }
    const next = planAfterRemoving(parent.accessoryPlan, child, "");
    if (next) void savePlan(parent, next, "Accessory taken off");
  };
  const toggleSubHireGroupFlag = (group: SubHireGroupData, flag: "showOnQuote" | "showOnDocs") =>
    // `updateSubHireGroupNative` full-replaces title / quantity / discount / both flags, so every one is resent.
    runWrite(
      subHireWrites.updateGroup(group.id, {
        title: group.title,
        quantity: group.quantity,
        discount: group.discount != null ? Number(group.discount) : undefined,
        showOnQuote: flag === "showOnQuote" ? group.showOnQuote === false : group.showOnQuote !== false,
        showOnDocs: flag === "showOnDocs" ? !group.showOnDocs : !!group.showOnDocs,
      }),
      flag === "showOnQuote" ? "Quote visibility updated" : "Client documents updated",
    );
  const lineCopyWrites = useEquipmentLineCopyWrites({ lineItemWrites, invalidate, projectId });
  // Text lines + category subtitles (FEATUREDOCS/10): the ONE text writer, each toast with its exact Undo.
  const textLines = useEquipmentTextLines({ orgId, projectId, versionId, invalidate });
  // Per-accessory case planning: every accessory line on the job goes through the packing tab's ONE `planInto`.
  const accessoryPlanLines = useMemo(
    () =>
      collectPlannableLines(typedCategories, uncategorizedItems as LineItemData[], orphanProjectGroups, orphanSubHireGroups).flatMap((p) =>
        (p.item.childLineItems ?? []).filter((k) => k.childKind === "ACCESSORY").map((item) => ({ item, categoryName: p.categoryName })),
      ),
    [typedCategories, uncategorizedItems, orphanProjectGroups, orphanSubHireGroups],
  );
  const kitIdsOnJob = useMemo(
    () => collectPlannableLines(typedCategories, uncategorizedItems as LineItemData[], orphanProjectGroups, orphanSubHireGroups)
      .flatMap((p) => (p.item.kitId && !p.item.isKitChild ? [p.item.kitId] : [])),
    [typedCategories, uncategorizedItems, orphanProjectGroups, orphanSubHireGroups],
  );
  const kitsWithAccessories = useKitsWithAccessories(orgId, kitIdsOnJob);
  const { planInto } = usePackingPlan(accessoryPlanLines, containers ?? []);
  const caseRefs = useMemo(() => (containers ?? []).map((k) => ({ id: k.id, label: k.label, sealed: k.sealedAt != null })), [containers]);
  const lineExtras = useEquipmentLineExtras({
    orgId,
    projectId,
    inlineUpdate: handleInlineLineItemUpdate,
    setSaleSource: canDragEquipment && canUpdateAsset ? lineCopyWrites.setSaleSource : undefined,
  });
  // The row menu, the edit dialog and the phone row sheet all flip a line's OWN Internal flag through this one closure.
  const toggleLineInternal = (item: LineItemData) =>
    lineCopyWrites.setInternal("lines", [item.id], !item.internal, item.description || item.model?.name || "The item");
  const handlers: EquipmentHandlers = {
    commentOn: lineExtras.commentOn,
    sellFromFleet: lineExtras.sellFromFleet,
    planAccessory: canDragEquipment && canReadWarehouse ? (child, target) => void planInto([child.id], target) : undefined,
    setKitMemberQuantity: canDragEquipment ? (m, q) => lineCopyWrites.setKitMemberQuantity(m.id, q) : undefined,
    removeKitMember: canDragEquipment ? (m) => void lineCopyWrites.removeKitMember(m.id) : undefined,
    renameLine: canDragEquipment ? lineExtras.renameLine : undefined,
    duplicateLine: canDragEquipment ? (item) => void lineCopyWrites.duplicateLine(item.id) : undefined,
    // Money: absent on a locked job (the server refuses it too).
    setChargeAsExtra: canDragEquipment && !moneyLocked ? (item, extra) => void lineCopyWrites.setChargeAsExtra(item.id, extra) : undefined,
    // Not hidden on a locked job: the server decides (PRICING_LOCKED names the priced rows) and the toast shows its message.
    toggleLineInternal: canDragEquipment ? (item) => void toggleLineInternal(item) : undefined,
    toggleGroupInternal: canDragEquipment
      ? (group) => void lineCopyWrites.setInternal("group", [group.id], !group.internal, group.title)
      : undefined,
    toggleCategoryInternal: canDragEquipment
      ? (cat) => void lineCopyWrites.setInternal("category", [cat.id], !cat.internal, cat.name)
      : undefined,
    syncKit: canDragEquipment ? (item) => void lineCopyWrites.syncKit(item.id) : undefined,
    // Pricing is locked on a locked job: the verb is absent then (the server refuses it too).
    setKitPricing: canDragEquipment && !moneyLocked ? (item, to) => void lineCopyWrites.setKitPricing(item.id, to) : undefined,
    toggleLineOptional: canDragEquipment
      ? (item) =>
          void runWrite(
            setOptional(item, !item.isOptional),
            item.isOptional ? "Item counts again" : "Marked optional",
            () => setOptional(item, !!item.isOptional),
          )
      : undefined,
    unsellLine: canDragEquipment && canUpdateAsset ? (item) => void runWrite(lineItemWrites.unsell(item.id), "Put back in the fleet") : undefined,
    takeOffAccessory: canDragEquipment ? takeOffAccessory : undefined,
    putBackAccessory: canDragEquipment
      ? (parent, key) => void savePlan(parent, planAfterPuttingBack(parent.accessoryPlan, key), "Accessory put back")
      : undefined,
    confirmOrder: canUpdateSubHire ? (id) => setSubHireStatusMut.mutate({ id, next: "CONFIRMED" }) : undefined,
    toggleSubHireShowOnQuote: canUpdateSubHire ? (g) => void toggleSubHireGroupFlag(g, "showOnQuote") : undefined,
    toggleSubHireShowOnDocs: canUpdateSubHire ? (g) => void toggleSubHireGroupFlag(g, "showOnDocs") : undefined,
    duplicateOrder: canCreateSubHire ? duplicateOrder : undefined,
    removeSubHireItem:
      canUpdateSubHire
        ? (item) => {
            if (item.subHireItemId) void runWrite(subHireWrites.removeItem(item.subHireItemId), "Removed from the order");
          }
        : undefined,
    editLine: (item, placement) => {
      setEditLineItemPlacement(placement);
      setEditLineItem(item);
    },
    moveLineToCategory: (lineItemId, initialCategoryId) => setMoveItemToCategory({ lineItemId, initialCategoryId }),
    moveLineToGroup: (lineItemId, initialGroupId) => setMoveItemToGroup({ lineItemId, initialGroupId }),
    openRowEditor: isPhone ? setRowEditor : undefined,
    editAccessories: setEditAccessoryItem,
    // Absent (so no menu entry) unless the member can create sub-hire orders: the sheet reads
    // supplier cost rates and writes an order.
    subHireShortfall: canCreateSubHire ? (item, short) => setShortfall({ item, short }) : undefined,
    removeLine: handleRemoveItem,
    inlineUpdate: handleInlineLineItemUpdate,
    toggleLinePriceReveal: (item) => togglePriceRevealMut.mutate({ item }),
    toggleLineDisclosure: (item) => toggleGroupChildDisclosureMut.mutate({ item }),
    toggleLineRoi: (item) => toggleRoiExclusionMut.mutate({ item }),
    attachToTask: canLinkTasks ? setAttachItem : undefined,
    setMarker: (id, status) => {
      setReviewMarker("project", projectId, "lineItem", id, status)
        .then(() => toast.success(status === "resolved" ? "Marker resolved" : "Marker updated"))
        .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "Failed to update marker"));
    },
    reportIssue: setReportIssueItem,
    editInOrder: openOrderSheet,
    setCategoryCollapsed: (id, collapsed) =>
      setCollapsedCategories((prev) => {
        const next = new Set(prev);
        if (collapsed) next.add(id);
        else next.delete(id);
        return next;
      }),
    renameCategory: (cat) => {
      setRenameCategoryId(cat.id);
      setRenameCategoryValue(cat.name);
    },
    removeCategory: setDeleteCategoryTarget,
    setPricingDisplay: (cat, pricingDisplay) => setCategoryPricingDisplayMut.mutate({ id: cat.id, pricingDisplay }),
    moveCategory: canDragEquipment ? (cat, direction) => moveCategoryMut.mutate({ id: cat.id, direction }) : undefined,
    addToTarget: openAdd,
    toggleGroup,
    editGroup: setEditGroupData,
    editGroupPrice: (group) =>
      setPriceEditTarget({
        kind: "project",
        groupId: group.id,
        title: group.title,
        quantity: group.quantity,
        price: group.price != null ? Number(group.price) : null,
        discount: group.discount != null ? Number(group.discount) : null,
        discountMode: group.discountMode ?? null,
      }),
    removeGroup: (group, itemCount) => {
      setDeleteGroupId(group.id);
      setDeleteGroupInfo({ title: group.title, price: group.price != null ? Number(group.price) : 0, itemCount });
    },
    saveGroupAsTemplate: (group) => setSaveAsTemplateGroup({ id: group.id, title: group.title }),
    moveGroup: (group) => setMoveProjectGroup({ id: group.id, title: group.title }),
    toggleGroupPriceReveal: (group) => toggleGroupPriceRevealMut.mutate({ group }),
    inlineGroupPrice: handleInlineGroupPriceUpdate,
    editSubHirePrice: (g) =>
      setPriceEditTarget({
        kind: "subHire",
        groupId: g.id,
        title: g.title,
        quantity: g.quantity,
        cost: g.cost != null ? Number(g.cost) : null,
        charge: g.charge != null ? Number(g.charge) : null,
      }),
    moveSubHireGroup: (g) => setMoveSubHireGroup({ id: g.id, title: g.title }),
    inlineSubHirePrice: handleInlineSubHireGroupPriceUpdate,
    // Text lines and subtitles are structural (never pricing-locked) and need `manage_line_items`, like any line edit.
    editTextInline: canDragEquipment ? textLines.editInline : undefined,
    openTextLine: canDragEquipment ? textLines.openEdit : undefined,
    removeTextLine: canDragEquipment ? textLines.remove : undefined,
    addTextLine: canDragEquipment ? textLines.openAdd : undefined,
    editCategorySubtitle: canDragEquipment ? textLines.openSubtitle : undefined,
  };
  const built = buildEquipmentSections({
    categories: typedCategories,
    uncategorizedItems: uncategorizedItems as LineItemData[],
    orphanProjectGroups,
    orphanSubHireGroups,
    collapsedCategories,
    expandedGroups,
    pendingRemovalIds,
    overbookedMap: overbookedMap as Record<string, OverbookedInfo>,
    stockMap: native.stockMap,
    caseLabels,
    caseRefs,
    markerByTarget,
    draftSubHireIds,
    moneyLocked,
    canDrag: canDragEquipment,
    showCost: showCostColumn,
    customUnit: customUnitValue,
    comments: orgId ? { orgId, projectId, counts: commentCounts } : undefined,
    filter: eqFilter.state,
    kitsWithAccessories,
    handlers,
  });
  // What the table says about itself (footer + the bulk bar): derived from the same trees, never stored.
  const summaryInput = {
    categories: typedCategories,
    uncategorizedItems: uncategorizedItems as LineItemData[],
    orphanProjectGroups,
    orphanSubHireGroups,
    overbookedMap: overbookedMap as Record<string, OverbookedInfo>,
  };
  const jobSummary = summarizeJob(summaryInput);
  const lineIndex = indexSelectableLines(summaryInput);
  const allGroupIds = [
    ...typedCategories.flatMap((c) => [...c.groups.map((g) => g.id), ...(c.subHireGroupTargets ?? []).map((g) => g.id)]),
    ...orphanProjectGroups.map((g) => g.id),
    ...orphanSubHireGroups.map((g) => g.id),
  ];
  const listColumns = equipmentColumns(showCostColumn);
  const visibleIds = visibleRowIds(built.sections).filter((id) => built.rowMeta.has(id));
  // The Orders section is pinned after the lines. Its rows ARE selectable (the bar's `Confirm n orders`),
  // but they are not gear lines: the line verbs read `selectedLineItemIds`, never an order id.
  const ordersSection = buildOrdersSection(projectSubHires as OrderSource[], {
    now: new Date(),
    showCost: showCostColumn,
    onOpen: openOrderSheet,
    onSetStatus: (id, next) => setSubHireStatusMut.mutate({ id, next }),
    onNew: canCreateSubHire ? () => openOrder(null) : undefined,
    onDuplicate: canCreateSubHire ? duplicateOrder : undefined,
    onCreatePo: canCreatePo ? (id) => void createPurchaseOrderWithUndo(subHireWrites, id, invalidate) : undefined,
    onAttachFile: canUpdateSubHire && canCreatePo ? openOrderSheet : undefined,
  });
  const orderIds = ordersSection ? ordersSection.rows.map((r) => r.id) : [];
  const selection = useRowSelection([...visibleIds, ...orderIds]);
  const bulkWrites = useEquipmentBulkWrites({ lineItemWrites, subHireWrites, invalidate, clearSelection: selection.clear });
  const servicesSection = buildServicesSection(servicesData as ServiceSource[] | undefined, {
    collapsed: servicesCollapsed,
    onCollapsedChange: setServicesCollapsed,
    onOpenLogistics: openLogistics,
  });
  const listBuilt = {
    ...built,
    sections: [
      ...withSectionSelection(built.sections, selection),
      ...withSectionSelection(ordersSection ? [ordersSection] : [], selection),
      ...(servicesSection ? [servicesSection] : []),
    ],
  };

  // Clear selection on Escape
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && selection.count > 0) selection.clear();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection]);

  // Category reordering is real drag-and-drop too (useEquipmentDnd, rendered
  // rows wrapped in the sortable section wrapper) — the old ▲/▼ moveCategory
  // swap-with-neighbour helper is fully superseded.
  //
  // Group (project group + sub-hire group) reordering AND cross-category
  // moves are now real drag-and-drop too (useEquipmentDnd, rendered rows
  // wrapped in SortableGroupRow/SortableSubHireGroupRow below) — the old
  // ▲/▼ moveGroupSlot swap-with-neighbour helper (which branched between
  // groupWrites.reorder and categorySlotWrites.reorderMixed the same way
  // useEquipmentDnd's runGroupReorder now does) is fully superseded.
  //
  // Line-item reordering is real drag-and-drop too (useEquipmentDnd,
  // rendered rows wrapped in SortableLineItemRow below) — the old ▲/▼
  // moveLineItemInList swap-with-neighbour helper is fully superseded.

  // ─── Render ────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-16" />
          <Skeleton className="h-9 w-28" />
          <Skeleton className="h-9 w-28" />
          <div className="flex-1" />
          <Skeleton className="h-9 w-24" />
        </div>
        <div className="overflow-hidden rounded-[var(--r-lg)] border border-line">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const selectedLineItemIds = visibleIds.filter((id) => selection.isSelected(id));
  const selectedOrders = orderIds.filter((id) => selection.isSelected(id));
  const bulk = selectedBulk(selectedLineItemIds, lineIndex, summaryInput.overbookedMap, canCreateSubHire);

  // `+ Add`'s `already ×4 here → ×5` hint: the quantity of each model already on a top-level line.
  const existingQtyByModel = new Map<string, number>();
  for (const { item, inGroup } of lineIndex.values()) {
    if (item.modelId && !inGroup && item.type !== "SALE" && item.subHireId == null && !existingQtyByModel.has(item.modelId)) {
      existingQtyByModel.set(item.modelId, item.quantity);
    }
  }

  // Bulk `Confirm n orders` (ONE write, no Undo: a confirm has no exact reverse) and bulk
  // `Exclude from ROI` (ONE write, server-side exact Undo): see use-equipment-bulk-writes.ts.
  const draftSelectedOrders = selectedOrders
    .map((id) => (projectSubHires as OrderSource[]).find((o) => orderRowId(o.id) === id))
    .filter((o): o is OrderSource => !!o && o.status === "DRAFT");
  // Every selected order goes to the server so it can NAME the ones that are no longer drafts.
  const selectedOrderSourceIds = selectedOrders
    .map((id) => (projectSubHires as OrderSource[]).find((o) => orderRowId(o.id) === id)?.id)
    .filter((id): id is string => !!id);
  // Only lines not already excluded are sent; the server decides eligibility and names what it skipped.
  const excludeManyFromRoi = () =>
    bulkWrites.setRoiExclusion(
      selectedLineItemIds.filter((id) => !lineIndex.get(id)?.item.excludeFromRoi),
      true,
    );

  // Adding goes through the AddBar under the list (Enter adds with a blank price
  // so the server auto-prices; a second Enter opens this dialog). New group /
  // New category live in the list's ⋯. #1230: adding is structural, never gated
  // by the PRICING lock. `addDisabledReason` (non-live version) disables both.
  const openAddDialog = (kind: UnifiedAddKind, modelId?: string) => {
    setUnifiedAddTarget({});
    setUnifiedAddKind(kind);
    setPendingAutoModelId(modelId);
    setShowUnifiedAdd(true);
  };

  return (
    <ReassignProvider value={reassignValue}>
    <CustomUnitProvider value={customUnitValue}>
    <div className="space-y-3" data-shortcut-scope="equipment">
      {/* View words · Find · Filter ▾ · ⋯ · + Add (spec §7). Find/Filter are the URL's;
          the Client view is read-only, so everything but the words is List only. */}
      <EquipmentToolbar
        view={eqView.value}
        onViewChange={eqView.set}
        filter={eqFilter.state}
        onQuery={eqFilter.setQuery}
        onFilter={eqFilter.setFilter}
        menu={{
          onNewGroup: addDisabledReason ? undefined : () => setShowAddGroupFromToolbar(true),
          onNewCategory: addDisabledReason ? undefined : () => setShowAddCategory(true),
          onSyncAccessories: canDragEquipment ? () => resyncAccessoriesMut.mutate() : undefined,
          onSyncKits: canDragEquipment ? () => resyncKitsMut.mutate() : undefined,
          syncingAccessories: resyncAccessoriesMut.isPending,
          syncingKits: resyncKitsMut.isPending,
          showCost: showCostColumn,
          onToggleCost: toggleShowCostColumn,
          onExpandAll: () => setExpandedGroups(new Set(allGroupIds)),
          onCollapseAll: () => setExpandedGroups(new Set()),
        }}
        add={
          <EquipmentAdd
            projectId={projectId}
            orgId={orgId}
            versionId={versionId}
            disabledReason={addDisabledReason}
            existingQtyByModel={existingQtyByModel}
            showPhoneBar={selectedLineItemIds.length === 0}
            invalidate={invalidate}
            onOpenDialog={openAddDialog}
            onAddText={canDragEquipment ? textLines.add : undefined}
            targets={typedCategories.map((c) => ({ id: c.id, label: c.name }))}
            templates={addTemplates}
            onApplyTemplate={
              canDragEquipment
                ? async (templateId, title, categoryId) => {
                    const tpl = templates.find((t) => t.id === templateId);
                    await templateWrites.applyTemplate({
                      templateId,
                      projectId,
                      categoryId: categoryId ?? "",
                      title,
                      items: (tpl?.items ?? []).map((it) => ({ modelId: it.modelId, kitId: it.kitId, quantity: it.quantity })),
                      versionId,
                    });
                  }
                : undefined
            }
          />
        }
      />

      {eqView.value === "client" ? (
        <EquipmentClientView
          view={clientView.data}
          isLoading={clientView.isLoading}
          error={clientView.error}
          onRetry={clientView.refetch}
          versionNumber={versionNumber}
        />
      ) : (
      <>
      {/* Empty state */}
      {!hasCategories && !hasUncategorized && (
        <div className="rounded-[var(--r-lg)] border-2 border-dashed border-line-2 py-12 text-center">
          <p className="text-ui-text font-medium text-ink-2">Nothing on the quote yet</p>
          <p className="mx-auto mt-1 max-w-sm text-caption text-muted">
            Add gear, kits, or a sub-hire — or create a category (RF, IEM, PA) to organise the build.
          </p>
        </div>
      )}

      {/* Bulk action bar — appears once one or more line items are selected. */}
      <BulkBar
        noun="line"
        detail={bulkEquipmentDetail(bulk.rows)}
        selection={{ count: selectedLineItemIds.length + selectedOrders.length, clear: selection.clear }}
        actions={buildBulkEquipmentActions(bulk.rows, {
          draftOrders: draftSelectedOrders.length,
          onConfirmOrders: canUpdateSubHire ? () => void bulkWrites.confirmOrders(selectedOrderSourceIds) : undefined,
          onSubHireShort: bulk.shortfalls.length > 0 ? () => setShortfallQueue(bulk.shortfalls.map(({ item, short }) => ({ item, short }))) : undefined,
          onEdit: () => setBulkEditOpen(true),
          onMoveToGroup: () => setBulkMoveGroupOpen(true),
          onMoveToCategory: () => setBulkMoveCategoryOpen(true),
          onExcludeFromRoi: () => excludeManyFromRoi(),
          // The surface's own BulkDeleteDialog owns the confirm (it names what stays).
          onDelete: () => setBulkDeleteOpen(true),
        })}
      />
      {attachItem && (
        <AttachToTaskDialog
          projectId={projectId}
          target={{ kind: "lineItem", id: attachItem.id, label: attachItem.description ?? attachItem.model?.name ?? "Line item" }}
          onClose={() => setAttachItem(null)}
        />
      )}
      {reportIssueItem && (
        <ReportIssueDialog
          open
          onOpenChange={(open) => {
            if (!open) setReportIssueItem(null);
          }}
          targetLabel={reportIssueItem.description ?? reportIssueItem.model?.name ?? "Item"}
          projectId={projectId}
          lineItemId={reportIssueItem.id}
        />
      )}

      {/* Equipment list. Desktop renders the full data table; below md the rows
          self-branch into stacked cards (§15) — same data, same handlers, no
          StickyTable and no horizontal scroll. The row map is built once and
          rendered in whichever shell matches the breakpoint, so the live per-row
          subscriptions aren't duplicated across two DOM trees. */}
      {(hasCategories || hasUncategorized || projectSubHires.length > 0) && (
        <EquipmentList
          built={listBuilt}
          columns={listColumns}
          selection={selection}
          dnd={dnd}
          uncatIsEmpty={!hasUncategorized}
          footer={
            <EquipmentFooter
              summary={jobSummary}
              anchors={versionId ? null : projectDoc}
              className="mt-3"
            />
          }
        />
      )}

      </>
      )}

      {/* ─── Dialogs ────────────────────────────────────────────────────────── */}

      {/* Add category dialog */}
      <AddCategoryDialog
        open={showAddCategory}
        isPending={createCategoryMut.isPending}
        onOpenChange={setShowAddCategory}
        onSubmit={(name) => createCategoryMut.mutate(name)}
      />

      <RenameCategoryDialog
        categoryId={renameCategoryId}
        initialValue={renameCategoryValue}
        isPending={renameCategoryMut.isPending}
        onClose={() => setRenameCategoryId(null)}
        onSubmit={(id, name) => renameCategoryMut.mutate({ id, name })}
      />

      {/* Save group as template dialog */}
      <SaveAsTemplateDialog
        group={saveAsTemplateGroup}
        isPending={saveAsTemplateMut.isPending}
        onClose={() => setSaveAsTemplateGroup(null)}
        onSubmit={(groupId, values) =>
          saveAsTemplateMut.mutate({
            groupId,
            name: values.name,
            description: values.description,
          })
        }
      />

      {/* Add group from toolbar dialog */}
      <AddGroupToolbarDialog
        open={showAddGroupFromToolbar}
        isPending={createGroupMut.isPending}
        categories={typedCategories.map((c) => ({ id: c.id, name: c.name }))}
        templates={templateOptions}
        onOpenChange={setShowAddGroupFromToolbar}
        onSubmit={(values) => {
          createGroupMut.mutate(values);
          setShowAddGroupFromToolbar(false);
        }}
      />
      {/* Delete confirmation dialog (Phase 7 — extracted) */}
      <DeleteCategoryDialog
        category={deleteCategoryTarget}
        isPending={deleteCategoryMut.isPending}
        onClose={() => setDeleteCategoryTarget(null)}
        onConfirm={(id) => {
          deleteCategoryMut.mutate(id);
          setDeleteCategoryTarget(null);
        }}
      />
      <DeleteGroupDialog
        groupId={deleteGroupId}
        info={deleteGroupInfo}
        isPending={deleteGroupMut.isPending}
        onClose={() => {
          setDeleteGroupId(null);
          setDeleteGroupInfo(null);
        }}
        onConfirm={(id) => deleteGroupMut.mutate(id)}
      />


      {/* Edit line item dialog (Phase 7 — extracted) */}
      <EditLineItemDialog
        item={editLineItem}
        projectId={projectId}
        rentalStartDate={rentalStartDate}
        rentalEndDate={rentalEndDate}
        orgId={orgId}
        categories={categories as CategoryData[]}
        initialCategoryId={editLineItemPlacement.categoryId}
        initialGroupId={editLineItemPlacement.groupId}
        isPending={updateLineItemMut.isPending}
        locked={moneyLocked}
        lockReason={lockReason}
        onUnlockExit={scrollToLockStrip}
        onClose={() => setEditLineItem(null)}
        onMove={(id, placement) => {
          groupWrites
            .moveLineItem({ lineItemId: id, targetCategoryId: placement.categoryId, targetGroupId: placement.groupId })
            .then(() => invalidate())
            .catch((e: Error) => toast.error(e.message));
        }}
        onToggleRoi={(line) => toggleRoiExclusionMut.mutate({ item: line })}
        onToggleInternal={canDragEquipment ? toggleLineInternal : undefined}
        kitHasAccessories={!!editLineItem?.kitId && kitsWithAccessories.has(editLineItem.kitId)}
        onEditAccessories={(line) => {
          // The ONE accessory editor (spec §7.2): swap this dialog for it.
          setEditLineItem(null);
          setEditAccessoryItem(line);
        }}
        onSubmit={(id, data, allowOverbook, baseUpdatedAt) => {
          // Optimistically overlay the edited fields onto the row so it updates
          // instantly; the server action below is still the authoritative write.
          setPendingEdits((prev) => {
            const next = new Map(prev);
            next.set(id, {
              quantity: data.quantity,
              unitPrice: data.unitPrice,
              discount: data.discount,
              description: data.description,
              notes: data.notes,
              lineTotal: computeLineTotal(
                data.unitPrice,
                data.quantity,
                data.duration,
                data.discount,
              ),
            });
            return next;
          });
          // `mutateAsync` (not `mutate`) so the dialog can sequence the
          // accessory-plan save after this write lands; its own onError already
          // toasts, and the dialog swallows the rejection rather than
          // re-reporting it.
          return updateLineItemMut.mutateAsync({
            id,
            data: data as unknown as Record<string, unknown>,
            allowOverbook,
            baseUpdatedAt,
          });
        }}
      />

      {/* Comment thread + Rename dialog (row ⋯ verbs that only open a surface) */}
      {lineExtras.overlays}
      {textLines.overlays}
      {/* Edit accessories dialog (kebab → "Edit accessories") */}
      <EditAccessoryPlanDialog item={editAccessoryItem} onClose={() => setEditAccessoryItem(null)} />
      <AccessoryRemovalDialog
        target={takeOffTarget ? { name: takeOffTarget.child.description ?? takeOffTarget.child.model?.name ?? "this accessory" } : null}
        onClose={() => setTakeOffTarget(null)}
        onConfirm={(reason) => {
          const t = takeOffTarget;
          setTakeOffTarget(null);
          const next = t ? planAfterRemoving(t.parent.accessoryPlan, t.child, reason) : null;
          if (t && next) void savePlan(t.parent, next, "Accessory removed");
        }}
      />

      {/* Phone row editor (a row tap): qty / price / discount, discussion + serials, availability */}
      <EquipmentRowEditor
        target={rowEditor}
        onClose={() => setRowEditor(null)}
        comments={orgId ? { orgId, projectId, counts: commentCounts } : undefined}
        moneyLocked={moneyLocked}
        onSave={saveRowSheet}
        onEditDetails={(item) => handlers.editLine(item, {})}
        onSubHireShortfall={handlers.subHireShortfall}
        onToggleInternal={handlers.toggleLineInternal}
      />

      {/* Shortfall → sub-hire sheet (row ⋯ › "Sub-hire shortfall") */}
      <SubHireShortfallSheet
        target={shortfallWithCategory(shortfall ?? shortfallQueue[0] ?? null, typedCategories)}
        projectId={projectId}
        orgId={orgId}
        hireStart={rentalStartDate}
        hireEnd={rentalEndDate}
        draftOrders={(projectSubHires as OrderSource[]).filter((o) => o.status === "DRAFT")}
        onClose={() => (shortfall ? setShortfall(null) : setShortfallQueue((q) => q.slice(1)))}
      />

      <SubHireOrderSheet
        order={(projectSubHires as unknown as OrderSheetSource[]).find((o) => o.id === orderSheetId) ?? null}
        showCost={showCostColumn}
        canUpdate={canUpdateSubHire}
        onClose={() => setOrderSheetId(null)}
        onEditItems={(id) => {
          setOrderSheetId(null);
          openOrder(id);
        }}
        onChanged={invalidate}
      />

      {/* Move-item-to-category dialog (kebab → "Move to category").
          Item lands as standalone under the picked category. */}
      <MoveItemToCategoryDialog
        lineItemId={moveItemToCategory?.lineItemId ?? null}
        initialCategoryId={moveItemToCategory?.initialCategoryId}
        categories={typedCategories}
        isPending={moveLineItemMut.isPending}
        onClose={() => setMoveItemToCategory(null)}
        onSubmit={(lineItemId, target) =>
          moveLineItemMut.mutate({
            lineItemId,
            targetCategoryId: target.categoryId,
            targetGroupId: target.groupId,
          })
        }
      />

      {/* Move-item-to-group dialog (kebab → "Move to group").
          Item lands inside the picked group and adopts its category. */}
      <MoveItemToGroupDialog
        lineItemId={moveItemToGroup?.lineItemId ?? null}
        initialGroupId={moveItemToGroup?.initialGroupId}
        categories={typedCategories}
        uncategorizedGroups={orphanProjectGroups.map((g) => ({ id: g.id, title: g.title }))}
        isPending={moveLineItemMut.isPending}
        onClose={() => setMoveItemToGroup(null)}
        onSubmit={(lineItemId, target) =>
          moveLineItemMut.mutate({
            lineItemId,
            targetCategoryId: target.categoryId,
            targetGroupId: target.groupId,
          })
        }
      />

      {/* ─── Bulk-operation dialogs (act on the current multi-selection) ─── */}

      {/* Bulk edit — set shared fields across every selected line item. */}
      <BulkEditLineItemsDialog
        open={bulkEditOpen}
        onOpenChange={setBulkEditOpen}
        count={selectedLineItemIds.length}
        isPending={bulkEditMut.isPending}
        onSubmit={(patch, internal) => bulkEditMut.mutate({ ids: selectedLineItemIds, patch, internal })}
        locked={moneyLocked}
        lockReason={lockReason}
        onUnlockExit={scrollToLockStrip}
      />

      {/* Bulk delete — typed-confirmation, cascades kit/accessory parents. */}
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title="Remove selected items"
        description="This removes the selected line items from the job. Kit/accessory members are removed with their parent."
        count={selectedLineItemIds.length}
        itemLabel="line item"
        confirmLabel={`Remove ${selectedLineItemIds.length} item${
          selectedLineItemIds.length === 1 ? "" : "s"
        }`}
        pending={bulkDeleteMut.isPending}
        onConfirm={() => bulkDeleteMut.mutate(selectedLineItemIds)}
      />


      {/* Bulk move to group — reuses the single-item picker with a sentinel id;
          the echoed id is ignored in favour of the current selection. */}
      <MoveItemToGroupDialog
        lineItemId={bulkMoveGroupOpen ? "__bulk__" : null}
        categories={typedCategories}
        uncategorizedGroups={orphanProjectGroups.map((g) => ({ id: g.id, title: g.title }))}
        isPending={bulkMoveMut.isPending}
        onClose={() => setBulkMoveGroupOpen(false)}
        onSubmit={(_id, target) =>
          bulkMoveMut.mutate({
            ids: selectedLineItemIds,
            targetCategoryId: target.categoryId,
            targetGroupId: target.groupId,
          })
        }
      />

      {/* Bulk move to category — same sentinel reuse. */}
      <MoveItemToCategoryDialog
        lineItemId={bulkMoveCategoryOpen ? "__bulk__" : null}
        categories={typedCategories}
        isPending={bulkMoveMut.isPending}
        onClose={() => setBulkMoveCategoryOpen(false)}
        onSubmit={(_id, target) =>
          bulkMoveMut.mutate({
            ids: selectedLineItemIds,
            targetCategoryId: target.categoryId,
            targetGroupId: target.groupId,
          })
        }
      />

      {/* Unified price-edit dialog (Phase 6c — works for both kinds of group). */}
      <PriceEditDialog
        target={priceEditTarget}
        onClose={() => setPriceEditTarget(null)}
        onInvalidate={invalidate}
        locked={moneyLocked}
        lockReason={lockReason}
        onUnlockExit={scrollToLockStrip}
      />

      {/* Move-sub-hire-group dialog (kebab → "Move to category") */}
      <MoveSubHireGroupDialog
        open={moveSubHireGroup != null}
        onOpenChange={(open) => {
          if (!open) setMoveSubHireGroup(null);
        }}
        groupId={moveSubHireGroup?.id ?? null}
        groupTitle={moveSubHireGroup?.title}
        projectId={projectId}
        categories={(categories as CategoryData[]).map((c) => ({ id: c.id, name: c.name }))}
        onInvalidate={invalidate}
      />

      {/* Move-project-group dialog (kebab → "Move to category") */}
      <MoveProjectGroupDialog
        open={moveProjectGroup != null}
        onOpenChange={(open) => {
          if (!open) setMoveProjectGroup(null);
        }}
        groupId={moveProjectGroup?.id ?? null}
        groupTitle={moveProjectGroup?.title}
        projectId={projectId}
        categories={(categories as CategoryData[]).map((c) => ({ id: c.id, name: c.name }))}
        onInvalidate={invalidate}
      />

      {/* Unified add dialog (own-stock / kit / sub-hire / custom) */}
      <UnifiedAddDialog
        open={showUnifiedAdd}
        onOpenChange={(open) => {
          setShowUnifiedAdd(open);
          if (!open) {
            setUnifiedAddTarget({});
            setPendingAutoModelId(undefined);
          }
        }}
        kind={unifiedAddKind}
        onKindChange={setUnifiedAddKind}
        projectId={projectId}
        rentalStartDate={rentalStartDate ?? undefined}
        rentalEndDate={rentalEndDate ?? undefined}
        categoryId={unifiedAddTarget.categoryId}
        groupId={unifiedAddTarget.groupId}
        targetLabel={unifiedAddTarget.label}
        categories={categories as CategoryData[]}
        onInvalidate={invalidate}
        preselectedModelId={pendingAutoModelId}
        versionId={versionId}
        onSubHireCreated={(newSubHireId) => {
          // Hand off from the inline create form to the manage view so
          // the user can add items to their new order without a context
          // switch. Close the unified dialog first, then open the order
          // dialog on the next tick to avoid a same-frame open/close
          // race in Radix Dialog.
          setShowUnifiedAdd(false);
          setUnifiedAddTarget({});
          setTimeout(() => {
            setManagingSubHireId(newSubHireId);
            setShowSubHireOrderDialog(true);
          }, 0);
        }}
      />

      {/* Sub-hire order dialog */}
      <SubHireOrderDialog
        projectId={projectId}
        open={showSubHireOrderDialog}
        onOpenChange={(open) => {
          setShowSubHireOrderDialog(open);
          if (!open) setManagingSubHireId(null);
        }}
        subHireId={managingSubHireId}
      />

      {/* Edit group dialog (Phase 7 — extracted) */}
      <EditGroupDialog
        group={editGroupData}
        isPending={updateGroupMut.isPending}
        locked={moneyLocked}
        lockReason={lockReason}
        onUnlockExit={scrollToLockStrip}
        onClose={() => setEditGroupData(null)}
        onSubmit={(groupId, values, price, discount, discountMode) => {
          updateGroupMut.mutate({ groupId, data: values });
          if (price !== undefined) {
            groupWrites.updatePrice(groupId, price, discount, discountMode)
              .then(() => invalidate())
              .catch((e: Error) => toast.error(e.message));
          }
        }}
      />
    </div>
    </CustomUnitProvider>
    </ReassignProvider>
  );
}
