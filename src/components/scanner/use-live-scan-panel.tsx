"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useScanPanelHost, useScanTarget, type ScanTargetHandler } from "@/components/scanner/scan-target";

/**
 * Claims the shell's Scan (the phone bottom bar's centre button, the palette's "Scan a tag") for a page that shows live
 * results while the camera keeps scanning: the decoded value goes to `onScan` (the page's ONE scan path) and `panel` is
 * portalled into the shell camera's panel slot while it is open. Render the returned node anywhere in the page.
 * `enabled: false` unregisters (the shell falls back to its lookup).
 */
export function useLiveScanPanel(onScan: ScanTargetHandler, panel: ReactNode, opts: { enabled?: boolean } = {}): ReactNode {
  useScanTarget(onScan, { panel: true, enabled: opts.enabled });
  const host = useScanPanelHost();
  return host && panel != null && opts.enabled !== false ? createPortal(panel, host) : null;
}
