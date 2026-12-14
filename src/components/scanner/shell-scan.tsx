"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CameraScannerDialog } from "@/components/scanner/camera-scanner-dialog";
import { NavLink } from "@/components/layout/nav-link";
import { useScanPanelSlot, useScanTargetReader } from "@/components/scanner/scan-target";
import { useScanLookup, type ScanLookupState } from "@/hooks/use-scan-lookup";

const MESSAGE = {
  notFound: (v: string) => `Nothing matches "${v}". Check the tag and scan again.`,
  error: () => "Couldn't look that up. Check the connection and try again.",
  noPermission: () => "Your role can't look gear up. Ask an admin for warehouse access.",
} as const;

function ResultBody({ state, onRetry }: { state: ScanLookupState; onRetry: (value: string) => void }) {
  if (state.status === "loading") {
    return (
      <p className="flex items-center gap-2 px-4 py-4 text-[14px] text-muted" role="status">
        <Loader2 className="size-4 animate-spin" /> Looking up {state.value}…
      </p>
    );
  }
  if (state.status === "found") {
    return (
      <div className="flex flex-col gap-3 px-4 py-4">
        <p className="text-[14px] text-ink"><span className="font-mono">{state.label}</span></p>
        <Button asChild size="lg" className="min-h-12 w-full"><NavLink href={state.url}>{state.cta}</NavLink></Button>
      </div>
    );
  }
  if (state.status === "idle") return null;
  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <p className="text-[14px] text-ink-2" role="alert">{MESSAGE[state.status](state.value)}</p>
      {state.status === "error" && (
        <Button variant="line" size="lg" className="min-h-12 w-full" onClick={() => onRetry(state.value)}>Try again</Button>
      )}
    </div>
  );
}

function LookupPanel({ state, onRetry, onOpen }: { state: ScanLookupState; onRetry: (value: string) => void; onOpen: () => void }) {
  if (state.status === "idle") {
    return <p className="px-4 py-4 text-[14px] text-muted">Point at a tag. What it is shows here, and the camera keeps scanning.</p>;
  }
  return (
    // A click on "Open asset ›" navigates; close the camera with it.
    <div onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a")) onOpen(); }}>
      <ResultBody state={state} onRetry={onRetry} />
    </div>
  );
}

/**
 * The shell's Scan (the bottom bar's centre button and the palette's "Scan a tag"): ONE camera, mounted ONLY while
 * open (so every teardown path in CLAUDE.md's five iOS rules is the dialog's own unmount), and it keeps scanning.
 * - A page whose ScanTarget fills a live panel (the warehouse job's smart scanner): the decoded value goes to the
 *   page's handler and the page portals its own panel into the slot rendered here.
 * - A page with a plain ScanTarget: the value goes to its handler and the camera closes (one-shot, as before).
 * - No target: the live panel shows the outside-a-job lookup result (`useScanLookup`) under the viewport.
 */
export function ShellScan({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const readTarget = useScanTargetReader();
  const { kind, setHost, registerClose } = useScanPanelSlot();
  const { state, run, reset } = useScanLookup();

  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };
  const onScan = (value: string) => {
    const handler = readTarget();
    if (handler) return handler(value);
    // The camera keeps reading the same tag while it is in frame: one lookup per tag.
    if (state.status !== "idle" && state.status !== "error" && state.value === value) return;
    void run(value);
  };
  // A page's portalled panel closes this camera through the slot (`useCloseCamera`).
  useEffect(() => (open ? registerClose(() => onOpenChange(false)) : undefined), [open, registerClose, onOpenChange]);
  if (!open) return null;

  const plainTarget = kind === "plain";
  const panel = kind === "panel" ? (
    <div ref={setHost} data-testid="shell-scan-panel-host" />
  ) : plainTarget ? undefined : (
    <LookupPanel state={state} onRetry={(v) => void run(v)} onOpen={() => close(false)} />
  );
  return (
    <CameraScannerDialog open onOpenChange={close} onScan={onScan} title="Scan a tag" continuous={!plainTarget} panel={panel} />
  );
}
