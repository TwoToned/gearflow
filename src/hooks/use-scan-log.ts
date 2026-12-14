"use client";

import { useCallback, useState } from "react";
import type { ScanStripEntry } from "@/components/ui/scan-strip";

const KEEP = 5;

/**
 * What a toast-only scan surface (Put away, a location count) said about its last few scans, newest first, so a camera's
 * live panel can show it under the viewport. Client state only; the toasts stay the record of each write and its Undo.
 */
export function useScanLog() {
  const [entries, setEntries] = useState<ScanStripEntry[]>([]);
  const push = useCallback((tone: ScanStripEntry["tone"], text: string) => {
    setEntries((prev) => [{ id: `${Date.now()}-${prev.length}-${text}`, tone, text }, ...prev].slice(0, KEEP));
  }, []);
  const clear = useCallback(() => setEntries([]), []);
  return { entries, push, clear };
}
