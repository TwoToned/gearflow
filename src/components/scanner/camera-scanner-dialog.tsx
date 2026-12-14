"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { markCameraOpen } from "@/lib/camera-open-store";
import { CameraCloseContext } from "@/components/scanner/camera-close";
import { Camera, Flashlight, FlashlightOff, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCameraScanner, type ScanResult, type ScannerStatus } from "@/hooks/use-camera-scanner";
import { ROI_FRACTION, type CameraError } from "@/lib/barcode/camera";
import { cn } from "@/lib/utils";
import { useScanFeedback } from "@/hooks/use-scan-feedback";

interface CameraScannerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with each accepted decode. In one-shot mode the dialog closes after it. */
  onScan: (value: string) => void;
  /** Dialog heading — say what the operator is scanning ("Scan asset tag"). */
  title?: string;
  /** Keep the camera live after a hit, for batch scanning. */
  continuous?: boolean;
  /**
   * Live results beside the camera while it keeps scanning (the warehouse job's smart scanner): under the
   * viewport on a phone, a column to its right from a tablet up. The SAME camera, decoder and iOS rules; the
   * panel only renders what the caller's own pipeline answered.
   */
  panel?: ReactNode;
}

/**
 * Full-screen camera barcode scanner.
 *
 * Supports QR, **Micro QR** and **rMQR**, Data Matrix, Aztec, PDF417 and the
 * common linear symbologies — see `src/lib/barcode/formats.ts` for the list and
 * `src/lib/barcode/decoder.ts` for why it is one WASM engine on both platforms
 * rather than the platform `BarcodeDetector` where available.
 *
 * The viewport is deliberately full-bleed on phones: the reticle has to be big
 * enough that framing it puts real pixels on the symbol, which is what Micro QR
 * needs. The reticle geometry is derived from the SAME `ROI_FRACTION` the
 * decoder crops to, so what the operator frames is exactly what gets decoded —
 * two hand-tuned numbers here would mean the box lies about the scan area.
 */
export function CameraScannerDialog({
  open,
  onOpenChange,
  onScan,
  title = "Scan barcode",
  continuous = false,
  panel,
}: CameraScannerDialogProps) {
  const isMobile = useIsMobile();
  const { play } = useScanFeedback();
  const [lastFormat, setLastFormat] = useState<string | null>(null);

  const handleResult = useCallback(
    (result: ScanResult) => {
      setLastFormat(result.format);
      // `capture`, NOT `success`: all the decoder knows is that it read a code.
      // Whether that tag means anything here is the caller's call, and the
      // caller plays one of the four verdicts. Claiming success here made an
      // unrecognised tag beep success-then-error — two contradictory answers to
      // one scan.
      play("capture");
      onScan(result.value);
      if (!continuous) onOpenChange(false);
    },
    [continuous, onOpenChange, onScan, play],
  );

  const layout = dialogLayout(!!isMobile, panel != null);
  const { status, error, capabilities, torchOn, videoRef, start, stop, toggleTorch } =
    useCameraScanner({ onResult: handleResult, continuous });
  const statusRow = { text: statusLine(status, lastFormat), compact: layout.compact, torch: capabilities.torch ? { on: torchOn, toggle: () => void toggleTorch() } : null };

  // `start()` runs off the dialog's open transition, which is inside the click
  // that opened it — the user-gesture attribution Safari needs for the
  // permission prompt. Starting from a mount effect instead is what makes the
  // prompt silently fail on iOS.
  useEffect(() => {
    if (open) {
      void start();
      return;
    }
    stop();
    setLastFormat(null);
  }, [open, start, stop]);
  // While open, toasts move to the top on a phone so they never cover the panel's buttons.
  useEffect(() => (open ? markCameraOpen() : undefined), [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={layout.content}
        style={
          isMobile
            ? {
                paddingTop: "env(safe-area-inset-top, 0px)",
                paddingBottom: "env(safe-area-inset-bottom, 0px)",
              }
            : undefined
        }
      >
        <DialogHeader className={layout.header}>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className={panel ? "sr-only" : undefined}>
            Hold the code inside the frame, about 20 cm away so the camera can focus. Works with QR,
            Micro QR, rMQR, Data Matrix, and standard barcodes.
          </DialogDescription>
        </DialogHeader>

        <div className={layout.body}>

        {/* Two explicitly different boxes rather than one clever responsive
            class: on a phone the viewport FILLS the remaining column height
            (`flex-1`), on desktop the dialog has no definite height so the
            viewport defines its own via a 4/3 frame. Combining `flex-1` with
            `aspect-[4/3]` would leave which one wins up to flex basis
            resolution, which is how the reticle ended up overflowing a short,
            wide frame in the first place.

            `container-type: size` is what lets the reticle measure the SHORTER
            side of whichever box this is — see ScanReticle. It needs a definite
            size in both axes, which both branches give it. */}
        <div
          className={
            isMobile
              ? "relative min-h-0 flex-1 bg-black [container-type:size]"
              : "relative aspect-[4/3] w-full bg-black [container-type:size]"
          }
        >
          {/* `playsInline` + `muted` + `autoplay` are all three required for iOS
              to paint the stream rather than a black rectangle. */}
          <video
            ref={videoRef}
            className="h-full w-full object-cover"
            playsInline
            muted
            autoPlay
            // Nothing to announce: the reticle and status line carry the state.
            aria-hidden="true"
          />

          {status === "scanning" && <ScanReticle />}
          <ViewportOverlay status={status} error={error} onRetry={() => void start()} />
          <StatusRow at="picture" {...statusRow} />
        </div>
        {panel ? (
          <div className={layout.panel}>
            <CameraCloseContext.Provider value={() => onOpenChange(false)}>{panel}</CameraCloseContext.Provider>
          </div>
        ) : null}
        </div>

        <StatusRow at="footer" {...statusRow} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog's boxes. Desktop needs `flex flex-col` too: without it the viewport's `flex-1` resolves against
 * nothing, the video falls back to its intrinsic size, and the square reticle ends up taller than the short, wide
 * box it sits in. With a panel, a phone stacks it under the viewport and a tablet puts it in a right-hand column.
 */
function dialogLayout(isMobile: boolean, hasPanel: boolean) {
  // A phone with a panel is COMPACT: no title row and no footer (the status line and torch sit on the picture, the
  // close ✕ floats over it), so the panel's height comes out of chrome, never out of the camera.
  const compact = isMobile && hasPanel;
  const content = isMobile
    ? cn(
        "flex h-[100dvh] max-h-[100dvh] w-full max-w-full flex-col gap-0 overflow-hidden rounded-none border-0 p-0",
        compact && "[&>button:last-child]:z-10 [&>button:last-child]:bg-black/55 [&>button:last-child]:text-white",
      )
    : hasPanel ? "flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl" : "flex flex-col gap-0 overflow-hidden p-0 sm:max-w-xl";
  const side = hasPanel && !isMobile;
  return {
    compact,
    content,
    header: compact ? "sr-only" : hasPanel ? "px-4 pb-2 pt-3 text-left" : "px-4 pb-3 pt-4 text-left",
    body: side ? "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(360px,420px)] grid-rows-[minmax(0,1fr)]" : "flex min-h-0 flex-1 flex-col",
    panel: isMobile ? "max-h-[55dvh] min-h-0 shrink-0 overflow-y-auto border-t border-line" : "min-h-0 overflow-y-auto border-l border-line",
  };
}

/** The footer's one line of state. A non-breaking space holds the row's height. */
/**
 * The status line and torch: on the picture for a compact phone (the panel needs the height), else a footer with Done.
 * iOS exposes no torch control at all, so the torch button simply doesn't exist there rather than doing nothing.
 */
function StatusRow({ at, compact, text, torch, onDone }: {
  at: "picture" | "footer";
  compact: boolean;
  text: string;
  torch: { on: boolean; toggle: () => void } | null;
  onDone?: () => void;
}) {
  if ((at === "picture") !== compact) return null;
  const button = torch && <TorchToggle on={torch.on} onToggle={torch.toggle} />;
  if (compact) {
    return (
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 px-3 pb-2">
        <p className="rounded-full bg-black/55 px-2.5 py-1 text-caption text-white" aria-live="polite">{text}</p>
        {button}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <p className="text-ui-text text-muted" aria-live="polite">{text}</p>
      <div className="flex items-center gap-2">
        {button}
        <Button variant="line" onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

function statusLine(status: ScannerStatus, lastFormat: string | null): string {
  if (status !== "scanning") return " ";
  return lastFormat ? `Scanned ${lastFormat} — keep going` : "Searching for a code…";
}

/**
 * What covers the viewport when it isn't showing a live picture: the startup /
 * decoder-download wait, or a failure with a way out of it.
 */
function ViewportOverlay({
  status,
  error,
  onRetry,
}: {
  status: ScannerStatus;
  error: CameraError | null;
  onRetry: () => void;
}) {
  if (status === "starting" || status === "loading-decoder") {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 px-6 text-center">
        <Loader2 className="size-8 animate-spin text-white" aria-hidden="true" />
        <p className="text-ui-text text-white">
          {status === "starting" ? "Starting camera…" : "Loading decoder…"}
        </p>
      </div>
    );
  }

  if (status === "error" && error) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/85 px-6 text-center">
        <TriangleAlert className="size-8 text-white" aria-hidden="true" />
        <p className="text-ui-text max-w-sm text-white" role="alert">
          {error.message}
        </p>
        {/* A retry is genuinely useful on iOS, where an installed PWA can lose a
            previously-granted camera permission between launches. */}
        <Button variant="cream" onClick={onRetry}>
          <Camera aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  }

  return null;
}

function TorchToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Button
      variant="line"
      size="icon"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={on ? "Turn torch off" : "Turn torch on"}
    >
      {on ? <FlashlightOff aria-hidden="true" /> : <Flashlight aria-hidden="true" />}
    </Button>
  );
}

/**
 * The aim box. Sized from `ROI_FRACTION` so it matches the decoded crop exactly
 * (see the component docblock), and `object-cover` on the video means the
 * shorter on-screen axis corresponds to the shorter frame axis the ROI is
 * derived from.
 */
function ScanReticle() {
  const pct = Math.round(ROI_FRACTION * 100);
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
      <div
        className="rounded-[var(--radius)] border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
        // `min(Ncqw, Ncqh)` is the CSS spelling of `computeRoi`'s
        // `min(frameWidth, frameHeight) * ROI_FRACTION` — the box is a square
        // share of the SHORTER side, so it can never exceed the viewport in
        // either axis. A plain `min(N%, 340px)` reads N% of the WIDTH, which is
        // why a short, wide desktop frame used to get a reticle taller than
        // itself.
        style={{ width: `min(${pct}cqw, ${pct}cqh)`, aspectRatio: "1 / 1" }}
      />
    </div>
  );
}
