"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useScanPanelHost, useScanTarget } from "@/components/scanner/scan-target";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import type { SavedScan } from "@/lib/scan-intake";
import type { JobStageKey } from "../stage-card";
import { SmartScanPanel, type SmartStage } from "./smart-scan-panel";

const SMART_STAGES: readonly string[] = ["pick", "prepped", "out", "returned"];

/**
 * Wires the smart scanner into the warehouse job page without a second pipeline: `onScan` remembers the last tag
 * (the live card's subscription key) and hands the raw value to the page's ONE scan path unchanged; `panel` is the
 * live panel the camera shows beside its viewport. Closing the camera forgets the last tag.
 *
 * The page also claims the shell's Scan (the bottom bar's centre button) with the same `onScan`, so that camera shows
 * the same live panel: `shellPanel` portals it into the shell camera's slot while that camera is open.
 */
export function useSmartScanner(d: {
  orgId: string | undefined;
  projectId: string;
  projectNumber: string | null;
  projectName: string | null;
  stage: JobStageKey;
  /** The current stage's strip entries, newest first. */
  entries: ScanStripEntry[];
  /** The durable intake's saved scans (every op), for the offline count. */
  saved: readonly SavedScan[];
  scan: (raw: string) => void;
  setStage: (stage: JobStageKey) => void;
}) {
  const [lastTag, setLastTag] = useState("");
  const onScan = (raw: string) => {
    setLastTag(raw.trim());
    d.scan(raw);
  };
  const stage = SMART_STAGES.includes(d.stage) ? (d.stage as SmartStage) : null;
  useScanTarget(onScan, { panel: true, enabled: stage != null });
  const host = useScanPanelHost();
  // The shell camera closing forgets the last tag, like the dock camera's own close.
  const [prevHost, setPrevHost] = useState(host);
  if (prevHost !== host) {
    setPrevHost(host);
    if (!host) setLastTag("");
  }
  const panel = stage ? (
    <SmartScanPanel
      orgId={d.orgId}
      projectId={d.projectId}
      projectNumber={d.projectNumber}
      projectName={d.projectName}
      stage={stage}
      lastTag={lastTag}
      latest={d.entries[0] ?? null}
      savedOffline={d.saved.filter((e) => e.state === "pending").length}
      onScan={onScan}
      onDismiss={() => setLastTag("")}
      onStageChange={(s) => { setLastTag(""); d.setStage(s); }}
    />
  ) : undefined;
  const shellPanel = host && panel ? createPortal(panel, host) : null;
  return { onScan, panel, shellPanel, onCameraOpenChange: (open: boolean) => { if (!open) setLastTag(""); } };
}
