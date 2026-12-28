"use client";

import { useState, type ReactNode } from "react";
import { useScanPanelHost } from "@/components/scanner/scan-target";
import { useLiveScanPanel } from "@/components/scanner/use-live-scan-panel";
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
 *
 * The run (docs/designs/scanner-run-mode.md): `runBar` and `tray` (the head of the page's prompt queue as a card) sit
 * in the panel, so a question is answered without closing the camera. While `paused` is set the camera keeps running
 * but reads are dropped (never replayed later) until the question is answered; `intercept` lets a run-bar form take
 * the next read (a new case's tag) before the page's pipeline sees it. `cameraOpen` tells the page to render its
 * questions in the panel rather than as dialogs over the camera.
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
  runBar?: ReactNode;
  tray?: ReactNode;
  /** The words shown while reads are dropped, or null while the camera reads. */
  paused?: string | null;
  /** A read dropped while paused (the page plays its own pause sound). */
  onPausedRead?: () => void;
  /** True when the read was taken by the run bar (and must not reach the pipeline). */
  intercept?: (raw: string) => boolean;
  /** Prepped re-pack is on (the card shows the move's own entry). */
  repacking?: boolean;
  /** The To pick Done card's `Deploy all n`. */
  onDeployAll?: () => void;
}) {
  const [lastTag, setLastTag] = useState("");
  const [dockOpen, setDockOpen] = useState(false);
  const onScan = (raw: string) => {
    if (d.intercept?.(raw)) return;
    if (d.paused) { d.onPausedRead?.(); return; }
    setLastTag(raw.trim());
    d.scan(raw);
  };
  const stage = SMART_STAGES.includes(d.stage) ? (d.stage as SmartStage) : null;
  const host = useScanPanelHost();
  // The shell camera closing forgets the last tag, like the dock camera's own close.
  const [prevHost, setPrevHost] = useState(host);
  if (prevHost !== host) {
    setPrevHost(host);
    if (!host) setLastTag("");
  }
  // This tag's own entry first: a saved scan waiting above it must not hide its buttons.
  const latest = d.entries.find((e) => e.tag === lastTag) ?? d.entries[0] ?? null;
  const panel = stage ? (
    <SmartScanPanel
      orgId={d.orgId}
      projectId={d.projectId}
      projectNumber={d.projectNumber}
      projectName={d.projectName}
      stage={stage}
      lastTag={lastTag}
      latest={latest}
      savedOffline={d.saved.filter((e) => e.state === "pending").length}
      runBar={d.runBar}
      tray={d.tray}
      paused={d.paused ?? null}
      repacking={d.repacking}
      onDeployAll={d.onDeployAll}
      onScan={onScan}
      onDismiss={() => setLastTag("")}
      onStageChange={(s) => { setLastTag(""); d.setStage(s); }}
    />
  ) : undefined;
  const shellPanel = useLiveScanPanel(onScan, panel, { enabled: stage != null });
  const onCameraOpenChange = (open: boolean) => {
    setDockOpen(open);
    if (!open) setLastTag("");
  };
  return { onScan, panel, shellPanel, onCameraOpenChange, cameraOpen: stage != null && (dockOpen || host != null) };
}
