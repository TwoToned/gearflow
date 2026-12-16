"use client";
// use-client: next/dynamic panels and an idle preload effect for the job page.

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The job page's non-default tabs, each in its own chunk (FEATUREDOCS/69,
 * "Code-split tabs"). The job page used to import every tab up front: about
 * 4 MB of source, most of it Equipment, downloaded and parsed before a phone
 * could show the Overview. Now Overview ships with the page, and each other
 * tab's code loads when that tab opens (or earlier, once the browser is idle,
 * see {@link usePreloadJobTabs}).
 */

/** A tab's panel while its code loads. Uses `Skeleton`, so page_load timing waits for it. */
function TabPanelSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

const loaders = {
  equipment: () => import("@/components/projects/equipment-tab").then((m) => m.EquipmentTab),
  packing: () => import("@/components/projects/packing-tab").then((m) => m.PackingTab),
  logistics: () => import("@/components/projects/logistics/logistics-tab").then((m) => m.LogisticsTab),
  finance: () => import("@/components/projects/job-tab-slots").then((m) => m.FinanceTabSlot),
  tasks: () => import("@/components/projects/tasks-notes/tasks-notes-tab").then((m) => m.TasksNotesTab),
  versions: () => import("@/components/projects/versions/versions-tab").then((m) => m.VersionsTab),
  editSheet: () => import("@/components/projects/job-edit-sheet").then((m) => m.JobEditSheet),
};

const loading = () => <TabPanelSkeleton />;

export const LazyEquipmentTab = dynamic(loaders.equipment, { loading });
export const LazyPackingTab = dynamic(loaders.packing, { loading });
export const LazyLogisticsTab = dynamic(loaders.logistics, { loading });
export const LazyFinanceTabSlot = dynamic(loaders.finance, { loading });
export const LazyTasksNotesTab = dynamic(loaders.tasks, { loading });
export const LazyVersionsTab = dynamic(loaders.versions, { loading });
/** Mounted only while `?edit=1` is on the URL; the sheet's own loading covers the gap. */
export const LazyJobEditSheet = dynamic(loaders.editSheet);

/**
 * Starts downloading every tab's code once the page is idle, so a later tab
 * switch doesn't wait on the network. Skipped when the browser asks to save
 * data. Repeat calls are free: each import() resolves from the module cache.
 */
export function usePreloadJobTabs(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    const run = () => {
      for (const load of Object.values(loaders)) void load().catch(() => {});
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (w.requestIdleCallback) {
      const handle = w.requestIdleCallback(run, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(handle);
    }
    // Safari has no requestIdleCallback.
    const t = setTimeout(run, 1500);
    return () => clearTimeout(t);
  }, [enabled]);
}
