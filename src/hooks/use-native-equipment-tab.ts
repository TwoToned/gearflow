"use client";

import { useMemo } from "react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useProject } from "@/hooks/use-projects";
import { api } from "../../convex/_generated/api";
import {
  reconstructProjectCategories,
  reconstructUncategorizedLineItems,
  reconstructUncategorizedSubHireGroups,
  reconstructUncategorizedProjectGroups,
  reconstructProjectSubHires,
  reconstructEquipmentAvailability,
  type ProjectSubHireSummary,
} from "@/lib/equipment-tab-reconstruct";
import type {
  CategoryData,
  GroupData,
  SubHireGroupData,
  LineItemData,
} from "@/components/projects/equipment-rows";
import type { OverbookedInfo, StockPosition } from "@/lib/overbooking-core";
import { getProjectWindow } from "@/lib/project-window";
import {
  applyOptimisticEdits,
  applyOrderOverlay,
  applyGroupOrderOverlay,
  applySubHireGroupOrderOverlay,
  applyCategorySlotOrderOverlay,
  applyCategoryOrderOverlay,
  type OptimisticLineEdit,
  type OptimisticOrderEdit,
  type GroupOrderEdit,
  type CategoryOrderEdit,
} from "@/hooks/use-native-line-item-writes";

export interface NativeEquipmentTab {
  categories: CategoryData[];
  uncategorizedItems: LineItemData[];
  uncategorizedSubHireGroups: SubHireGroupData[];
  uncategorizedProjectGroups: GroupData[];
  overbookedMap: Record<string, OverbookedInfo>;
  /** Per line `free of total` usable units, from the same sweep as `overbookedMap` (the Availability cell). */
  stockMap: Record<string, StockPosition>;
  projectSubHires: ProjectSubHireSummary[];
  isLoading: boolean;
}

const toDate = (n: number | null | undefined): Date | null =>
  typeof n === "number" ? new Date(n) : null;

/**
 * Native equipment editing tab: ONE `equipmentTab.bundle` subscription (+
 * `overbooking.bundle` for the overbooked view) reconstructs all six views the
 * tab's server actions returned — reactive over the WebSocket, no doorbell→refetch.
 * Skips entirely unless the flag is on and ids are present (so the hook is a no-op
 * when the flag is off — equipment-tab keeps its server-action path).
 *
 * Cross-tab liveness is automatic: writes are still server actions, but each calls
 * convex.mutation, which pushes the delta to this useQuery subscription — the
 * `useProjectEquipmentLiveSync` doorbell is no longer needed on this path.
 */
export function useNativeEquipmentTab(
  projectId: string | undefined,
  orgId: string | undefined,
  optimisticEdits?: ReadonlyMap<string, OptimisticLineEdit>,
  orderOverlay?: ReadonlyMap<string, OptimisticOrderEdit>,
  /** Groups' sibling of `orderOverlay` (use-equipment-dnd.ts's
   *  `resolveGroupDragAction`) — see `GroupOrderEdit`'s doc comment. */
  groupOrderOverlay?: ReadonlyMap<string, GroupOrderEdit>,
  /** Categories' sibling of `orderOverlay`/`groupOrderOverlay` (use-equipment-dnd.ts's
   *  `resolveCategoryDragAction`) — see `CategoryOrderEdit`'s doc comment. */
  categoryOrderOverlay?: ReadonlyMap<string, CategoryOrderEdit>,
  /** Project Versioning v2, Phase 5 (#1231) — the version being VIEWED
   *  (`?v=`'s resolved id), or undefined to read the project's live version.
   *  Threads straight through to `equipmentTab.bundle`'s own optional
   *  `versionId` arg (Phase 2, #1228 — already version-aware; this is the
   *  first UI caller to actually pass it). */
  versionId?: string,
): NativeEquipmentTab {
  const enabled = !!projectId && !!orgId;
  const rawBundle = useAuthedQuery(
    api.equipmentTab.bundle,
    enabled ? { projectId: projectId!, orgId: orgId!, versionId } : "skip",
  );

  // Overlay optimistic line-item edits (Phase 5d), the line-item drag-and-drop
  // order/placement overlay, the group drag-and-drop order/placement overlay,
  // AND the category drag-and-drop order overlay (use-equipment-dnd.ts) onto
  // the raw bundle BEFORE reconstruction, so an edited/dragged row updates
  // instantly. All four are cleared by their respective callers once the
  // server write settles; any being empty is a no-op. See
  // use-native-line-item-writes.ts.
  const bundle = useMemo(() => {
    if (!rawBundle) return rawBundle;
    let lineItems = rawBundle.lineItems;
    if (optimisticEdits && optimisticEdits.size > 0) {
      lineItems = applyOptimisticEdits(lineItems, optimisticEdits);
    }
    if (orderOverlay && orderOverlay.size > 0) {
      lineItems = applyOrderOverlay(lineItems, orderOverlay);
    }

    let groups = rawBundle.groups;
    let subHireGroups = rawBundle.subHireGroups;
    let categorySlots = rawBundle.categorySlots;
    if (groupOrderOverlay && groupOrderOverlay.size > 0) {
      groups = applyGroupOrderOverlay(groups, groupOrderOverlay);
      subHireGroups = applySubHireGroupOrderOverlay(subHireGroups, groupOrderOverlay);
      categorySlots = applyCategorySlotOrderOverlay(categorySlots, groupOrderOverlay);
    }

    let categories = rawBundle.categories;
    if (categoryOrderOverlay && categoryOrderOverlay.size > 0) {
      categories = applyCategoryOrderOverlay(categories, categoryOrderOverlay);
    }

    if (
      lineItems === rawBundle.lineItems &&
      groups === rawBundle.groups &&
      subHireGroups === rawBundle.subHireGroups &&
      categorySlots === rawBundle.categorySlots &&
      categories === rawBundle.categories
    ) {
      return rawBundle;
    }
    return { ...rawBundle, lineItems, groups, subHireGroups, categorySlots, categories };
  }, [rawBundle, optimisticEdits, orderOverlay, groupOrderOverlay, categoryOrderOverlay]);

  // The project doc supplies the availability window the overbooked computation
  // needs — resolved via getProjectWindow (gear-committed window, falling back to
  // rental), never the raw rental dates directly. See project-window.ts.
  const project = useProject(enabled ? projectId : undefined);
  const availabilityWindow = useMemo(
    () => (project ? getProjectWindow(project) : { start: null, end: null }),
    [project],
  );

  // Overbooked: referenced models from the FLAT non-cancelled line items (mirrors
  // getProjectOverbookedStatus's modelIds AND relevantOverbookModelIds). Skip the
  // subscription when none. `.sort()` matches relevantOverbookModelIds so the
  // overbooking.bundle args are byte-identical to useNativeProjectDetail's on the
  // same page → Convex's query cache serves ONE subscription instead of two
  // (halves this query's Database I/O). See relevantOverbookModelIds.
  const modelIds = useMemo(() => {
    if (!bundle) return undefined;
    return [
      ...new Set(
        bundle.lineItems
          .filter((li) => li.modelId && li.status !== "CANCELLED" && li.subHireId == null)
          .map((li) => li.modelId!),
      ),
    ].sort();
  }, [bundle]);
  const overbooking = useAuthedQuery(
    api.overbooking.bundle,
    enabled && orgId && modelIds && modelIds.length > 0
      ? {
          orgId: orgId!,
          modelIds,
          thisProjectId: projectId!,
          rentalStartDate: availabilityWindow.start ?? undefined,
          rentalEndDate: availabilityWindow.end ?? undefined,
        }
      : "skip",
  );

  const categories = useMemo(
    () => (bundle ? reconstructProjectCategories(bundle) : []),
    [bundle],
  );
  const uncategorizedItems = useMemo(
    () => (bundle ? reconstructUncategorizedLineItems(bundle) : []),
    [bundle],
  );
  const uncategorizedSubHireGroups = useMemo(
    () => (bundle ? reconstructUncategorizedSubHireGroups(bundle) : []),
    [bundle],
  );
  const uncategorizedProjectGroups = useMemo(
    () => (bundle ? reconstructUncategorizedProjectGroups(bundle) : []),
    [bundle],
  );
  const projectSubHires = useMemo(
    () => (bundle ? reconstructProjectSubHires(bundle) : []),
    [bundle],
  );
  const availability = useMemo(
    () =>
      bundle && projectId
        ? reconstructEquipmentAvailability(
            bundle,
            overbooking ?? undefined,
            toDate(availabilityWindow.start),
            toDate(availabilityWindow.end),
            projectId,
          )
        : { overbooked: {}, stock: {} },
    [bundle, overbooking, availabilityWindow, projectId],
  );

  return {
    categories,
    uncategorizedItems,
    uncategorizedSubHireGroups,
    uncategorizedProjectGroups,
    overbookedMap: availability.overbooked,
    stockMap: availability.stock,
    projectSubHires,
    isLoading: enabled && bundle === undefined,
  };
}
