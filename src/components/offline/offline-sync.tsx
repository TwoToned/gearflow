"use client";
// use-client: runs the device sync in the browser (IndexedDB, WebCrypto, the Convex client) (R-8.1.1)

import { useEffect, useRef } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { reconstructWarehouseProject } from "@/lib/warehouse-detail-reconstruct";
import { useCanDo } from "@/lib/use-permissions";
import { OfflineVault } from "@/lib/offline/vault";
import { syncWarehouseDown } from "@/lib/offline/sync";
import { offlineModeAvailable } from "@/lib/offline/available";
import { setOfflineStatus } from "@/lib/offline/status";
import { waitingScans } from "@/lib/scan-intake";

/** How often the device copy refreshes while the app is open and online. */
const SYNC_EVERY_MS = 10 * 60 * 1000;

function countWaiting(orgId: string, userId: string): number {
  try {
    return waitingScans(window.localStorage, orgId, userId).length;
  } catch {
    return 0;
  }
}

/**
 * Keeps this device's offline copy of the warehouse jobs current (FEATUREDOCS/87). Mounted once in the app
 * layout with the session's `user:org` scope. Does nothing in a plain browser tab, for a user who can't read
 * the warehouse, or while signed out; every read is the same Convex read the warehouse screens make.
 */
export function OfflineSync({ scope }: { scope: string }) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const canRead = useCanDo("warehouse", "read");
  const running = useRef(false);
  const [userId, orgId] = scope.split(":");

  useEffect(() => {
    if (!userId || !orgId) return;
    const refreshWaiting = () => setOfflineStatus({ waiting: countWaiting(orgId, userId), online: navigator.onLine !== false });
    refreshWaiting();
    window.addEventListener("online", refreshWaiting);
    window.addEventListener("offline", refreshWaiting);
    window.addEventListener("storage", refreshWaiting);
    const poll = window.setInterval(refreshWaiting, 5000);
    return () => {
      window.removeEventListener("online", refreshWaiting);
      window.removeEventListener("offline", refreshWaiting);
      window.removeEventListener("storage", refreshWaiting);
      window.clearInterval(poll);
    };
  }, [userId, orgId]);

  useEffect(() => {
    if (!userId || !orgId || !isAuthenticated || !canRead || !offlineModeAvailable()) return;
    let cancelled = false;
    const run = async () => {
      if (running.current || !navigator.onLine) return;
      running.current = true;
      setOfflineStatus({ syncing: true });
      try {
        const vault = await OfflineVault.open(scope);
        if (!vault || cancelled) return;
        const res = await syncWarehouseDown({
          vault,
          fetchList: async () => (await convex.query(api.warehouseList.bundle, { orgId })).projects,
          fetchJob: async (projectId) => {
            const bundle = await convex.query(api.warehouseDetail.bundle, { projectId, orgId });
            return bundle ? reconstructWarehouseProject(bundle) : null;
          },
        });
        if (!cancelled && res) setOfflineStatus({ syncedAt: vault.lastOnlineAt });
      } catch {
        // A refused or failed sync keeps the last copy; the next run tries again.
      } finally {
        running.current = false;
        if (!cancelled) setOfflineStatus({ syncing: false });
      }
    };
    void run();
    const timer = window.setInterval(run, SYNC_EVERY_MS);
    window.addEventListener("online", run);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("online", run);
    };
  }, [scope, userId, orgId, isAuthenticated, canRead, convex]);

  return null;
}
