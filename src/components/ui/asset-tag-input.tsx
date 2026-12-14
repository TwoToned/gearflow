"use client";

import { forwardRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { ScanButton } from "@/components/scanner/scan-button";
import { cn } from "@/lib/utils";

interface AssetTagInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange"> {
  /** Called when value changes (from typing) */
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /**
   * Called when a tag is committed by a scan — either the in-app camera scanner
   * (the button this component renders) or an external USB/Bluetooth HID
   * barcode wedge, which "types" the value then fires Enter. Manual entry still
   * flows through the host's own `onChange` / `onKeyDown` / form submit.
   */
  onScan?: (value: string) => void;
  /** Heading for the scanner dialog, and the button's accessible name. */
  scannerTitle?: string;
  /**
   * Render the camera button. Defaults to true wherever `onScan` is supplied —
   * without a handler there is nowhere for a decode to go, so the button would
   * open a camera that does nothing.
   *
   * Pass `false` where the field sits inside a `relative` box with absolutely
   * positioned overlays, and place a `<ScanButton>` as a sibling instead (see
   * the warehouse and returns hero search bars).
   */
  showScanButton?: boolean;
  /**
   * Keep the camera live after a hit. Default true: each read goes to `onScan` at once and the live panel under the
   * camera shows what was read (a re-scan corrects it); the camera's Done closes. `false` closes on the first read.
   */
  continuous?: boolean;
}

/** The live panel for a tag field's camera: the reads so far, newest first (the camera's own Done closes it). */
function TagReadsPanel({ reads }: { reads: string[] }) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      {reads.length === 0 ? (
        <p className="text-[14px] text-muted">Point at the tag. Each read goes in as soon as the camera has it.</p>
      ) : (
        <ul aria-label="Tags read" aria-live="polite" className="flex flex-col gap-1 text-[14px]">
          {reads.map((r, i) => (
            <li key={`${r}-${i}`} className={i === 0 ? "text-ink" : "text-muted"}>
              Read <span className="font-mono">{r}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Text input for asset / test tags, with an in-app camera scanner button.
 *
 * Three entry paths, all landing in the same place:
 * - **Typing** — the host's own `onChange` / keydown handling, unchanged.
 * - **HID wedge** — a USB/Bluetooth scanner is a keyboard; it types and hits
 *   Enter, which the host's existing submit path already handles.
 * - **Camera** — `<ScanButton>`, via `CameraScannerDialog`, calling `onScan`.
 *
 * The camera path was removed once because it never worked on iPhone. It is
 * back on a different engine and a different set of platform assumptions — see
 * `src/lib/barcode/camera.ts` and `docs/designs/barcode-scanner-2d.md` for what
 * changed and why.
 */
export const AssetTagInput = forwardRef<HTMLInputElement, AssetTagInputProps>(
  ({ onScan, scannerTitle = "Scan tag", showScanButton, continuous = true, className, ...props }, ref) => {
    const [reads, setReads] = useState<string[]>([]);
    const showButton = (showScanButton ?? Boolean(onScan)) && Boolean(onScan);

    if (!showButton) {
      return <Input ref={ref} className={className} {...props} />;
    }

    return (
      // `className` still lands on the Input, not this wrapper — every existing
      // call site styles the FIELD through it (heights, padding for an overlaid
      // icon), and diverting it here would silently restyle ten surfaces.
      <div className="flex w-full items-center gap-2">
        <Input ref={ref} className={cn("min-w-0 flex-1", className)} {...props} />
        <ScanButton
          onScan={(value) => {
            setReads((prev) => [value, ...prev.filter((r) => r !== value)].slice(0, 5));
            onScan?.(value);
          }}
          scannerTitle={scannerTitle}
          continuous={continuous}
          panel={continuous ? <TagReadsPanel reads={reads} /> : undefined}
          onOpenChange={(o) => { if (!o) setReads([]); }}
          // Disabled alongside the field it belongs to — scanning into a
          // disabled input would fire a write the host has deliberately paused.
          disabled={props.disabled}
        />
      </div>
    );
  },
);

AssetTagInput.displayName = "AssetTagInput";
