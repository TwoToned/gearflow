"use client";
// use-client: reads the browser's network state and this device's saved scans (R-8.1.1)

import { useSyncExternalStore } from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { getOfflineStatus, offlineStatusText, SERVER_OFFLINE_STATUS, subscribeOfflineStatus } from "@/lib/offline/status";

/** The top bar's one quiet status: `Offline · 12 waiting`, `Syncing…`, or nothing. */
export function OfflineStatusChip() {
  // The server snapshot is a constant, so the server HTML and hydration agree; a real offline state shows
  // right after hydration.
  const status = useSyncExternalStore(subscribeOfflineStatus, getOfflineStatus, () => SERVER_OFFLINE_STATUS);
  const text = offlineStatusText(status);
  if (!text) return null;
  const Icon = status.online ? RefreshCw : CloudOff;
  return (
    <span role="status" className="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] text-muted" data-testid="offline-status">
      <Icon aria-hidden="true" className="size-3.5" />
      {text}
    </span>
  );
}
