"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CameraScannerDialog } from "@/components/scanner/camera-scanner-dialog";
import { NavLink } from "@/components/layout/nav-link";
import { useScanPanelSlot, useScanTargetReader } from "@/components/scanner/scan-target";
import { ScanModeMenu } from "@/components/scanner/scan-mode-menu";
import { useScanLookup, type ScanJob, type ScanLookupState } from "@/hooks/use-scan-lookup";
import { OUT_LABEL } from "@/lib/vocabulary";
import { parsePairUrl } from "@/lib/scan-pair";

const MESSAGE = {
  notFound: (v: string) => `Nothing matches "${v}". Check the tag and scan again.`,
  error: () => "Couldn't look that up. Check the connection and try again.",
  noPermission: () => "Your role can't look gear up. Ask an admin for warehouse access.",
} as const;

/** Where a tag stands on a job, and the warehouse stage that moves it on (the job page's own `?stage=`). */
const JOB_STEP: Record<ScanJob["state"], { word: string; verb: string; stage: string }> = {
  to_pick: { word: "To pick", verb: "Pick", stage: "pick" },
  packed: { word: "Prepped", verb: "Load out", stage: "prepped" },
  out: { word: OUT_LABEL, verb: "Receive", stage: "out" },
};

function JobRows({ jobs }: { jobs: ScanJob[] }) {
  if (jobs.length === 0) return <p className="text-caption text-muted">Not on a job right now.</p>;
  return (
    <ul className="flex flex-col divide-y divide-line rounded-[var(--r)] border border-line bg-paper">
      {jobs.map((j) => {
        const step = JOB_STEP[j.state];
        return (
          <li key={`${j.projectId}:${j.state}`} className="flex items-center justify-between gap-3 px-3 py-1.5">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-ui-text text-ink">#{j.projectNumber} {j.projectName}</span>
              <span className="text-caption text-muted">{step.word}{j.quantity > 1 ? ` · ${j.quantity}` : ""}</span>
            </span>
            <Button asChild variant="line" size="sm" className="min-h-11 shrink-0">
              <NavLink href={`/warehouse/${j.projectId}?stage=${step.stage}`}>{step.verb} ›</NavLink>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function ResultCard({ state, onRetry }: { state: ScanLookupState; onRetry: (value: string) => void }) {
  if (state.status === "idle") return <p className="text-caption text-muted">Aim at any tag. It keeps scanning until you stop.</p>;
  if (state.status === "loading") {
    return (
      <p className="flex items-center gap-2 text-ui-text text-muted" role="status">
        <Loader2 className="size-4 animate-spin" /> Looking up {state.value}…
      </p>
    );
  }
  if (state.status === "found") {
    return (
      <section className="flex flex-col gap-2 rounded-[var(--r)] border border-line-2 bg-elev p-3" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-reading-body font-semibold text-ink"><span className="font-mono">{state.label}</span></p>
          <Button asChild size="sm" className="min-h-11 shrink-0"><NavLink href={state.url}>{state.cta}</NavLink></Button>
        </div>
        <JobRows jobs={state.jobs} />
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-2 rounded-[var(--r)] border border-warn/60 bg-warn-soft p-3">
      <p className="text-ui-text text-ink" role="alert">{MESSAGE[state.status](state.value)}</p>
      {state.status === "error" && (
        <Button variant="line" size="sm" className="min-h-11 self-start" onClick={() => onRetry(state.value)}>Try again</Button>
      )}
    </section>
  );
}

/** The shell's Scan outside a job: the same pill and look as the job's smart scanner, then what the tag is and the jobs it is on. */
function LookupPanel({ state, onRetry, onOpen }: { state: ScanLookupState; onRetry: (value: string) => void; onOpen: () => void }) {
  return (
    // A click on a link here (Open asset ›, a job's Pick ›) navigates; close the camera with it.
    <div className="flex flex-col gap-3 p-3" onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a")) onOpen(); }}>
      <div className="flex">
        <ScanModeMenu pill="Look up a tag" label="Scanning for: Look up a tag. Change" />
      </div>
      <ResultCard state={state} onRetry={onRetry} />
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
    // A laptop's "Use phone as scanner" code (FEATUREDOCS/85): open the pairing page, whatever this page is.
    // Same-origin only, so a QR can never send the phone somewhere else.
    const pair = parsePairUrl(value, window.location.origin);
    if (pair) {
      close(false);
      window.location.assign(`/pair/${encodeURIComponent(pair.sessionId)}#${pair.secret}`);
      return;
    }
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
