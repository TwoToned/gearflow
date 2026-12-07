"use client";

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ScanAccessoryOption } from "./warehouse-types";

/** How a scan that needs a check form is handled. `ask` = not chosen yet. */
export type ScanCheckMode = "ask" | "inline" | "batch";

export interface ScanAccessoryPromptData {
  parentName: string;
  /** Parent already packed — only its accessories are left to prep. */
  parentPrepped: boolean;
  options: ScanAccessoryOption[];
  /** Units of this line still to pick after this scan: "Remember for the next n" is offered when > 0 (D10). */
  rememberCount?: number;
}

export type ScanAccessoryDecision =
  | { kind: "with"; accessoryIds: string[] | undefined }
  | { kind: "without" }
  | { kind: "accessoriesOnly"; accessoryIds: string[] | undefined };

/**
 * Shown when a scanned parent has accessories on the job. The operator ticks the
 * accessories that are physically with it, then preps with them, without them,
 * or discards the scan. Mirrors Pick/Prep's "Prep" / "Prep without accessories" /
 * "Prep accessories only" actions.
 */
export function ScanAccessoryDialog({
  prompt,
  onDecide,
  onDiscard,
}: {
  prompt: ScanAccessoryPromptData;
  /** `remember`: the operator ticked "Remember for the next n" (only ever true for with / without). */
  onDecide: (d: ScanAccessoryDecision, remember: boolean) => void;
  onDiscard: () => void;
}) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set(prompt.options.map((o) => o.id)));
  const [remember, setRemember] = useState(false);
  const rememberCount = prompt.parentPrepped ? 0 : (prompt.rememberCount ?? 0);
  const selected = prompt.options.filter((o) => checked.has(o.id));
  // All ticked = no narrowing, so the server's full roll-up applies unchanged.
  const accessoryIds =
    selected.length === prompt.options.length ? undefined : selected.flatMap((o) => o.assetIds);

  return (
    <Dialog open onOpenChange={(open) => !open && onDiscard()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Confirm accessories</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-ink">{prompt.parentName}</span> has accessories on this job.
            Tick the ones that are with it.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {prompt.options.map((o) => (
            <li key={o.id}>
              <label className="flex items-center gap-2 text-ui-text text-ink cursor-pointer">
                <Checkbox
                  checked={checked.has(o.id)}
                  onCheckedChange={(v) => {
                    const next = new Set(checked);
                    if (v) next.add(o.id);
                    else next.delete(o.id);
                    setChecked(next);
                  }}
                />
                <span>{o.name}</span>
                {o.optional && <span className="text-muted text-xs">optional</span>}
              </label>
            </li>
          ))}
        </ul>
        {rememberCount > 0 && (
          <label className="flex items-center gap-2 text-ui-text text-ink cursor-pointer">
            <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} aria-label={`Remember for the next ${rememberCount}`} />
            <span>Remember for the next {rememberCount} unit{rememberCount === 1 ? "" : "s"} on this job</span>
          </label>
        )}
        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="line" size="sm" onClick={onDiscard}>
            Discard scan
          </Button>
          {prompt.parentPrepped ? (
            <Button
              size="sm"
              disabled={selected.length === 0}
              onClick={() => onDecide({ kind: "accessoriesOnly", accessoryIds }, false)}
            >
              Prep accessories only ({selected.length})
            </Button>
          ) : (
            <>
              <Button variant="line" size="sm" onClick={() => onDecide({ kind: "without" }, remember)}>
                Prep without accessories
              </Button>
              <Button
                size="sm"
                disabled={selected.length === 0}
                onClick={() => onDecide({ kind: "with", accessoryIds }, remember)}
              >
                Prep with {selected.length} accessor{selected.length === 1 ? "y" : "ies"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** First time a scan needs a check form: do the checks now, or queue the scans. */
export function ScanCheckModeDialog({
  itemName,
  onChoose,
  onDiscard,
}: {
  itemName: string;
  onChoose: (mode: "inline" | "batch") => void;
  onDiscard: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onDiscard()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Run checks as you scan?</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-ink">{itemName}</span> has checks to complete. Do them as you
            go, or keep scanning and run all the checks in one go afterwards.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="line" size="sm" onClick={onDiscard}>
            Discard scan
          </Button>
          <Button variant="line" size="sm" onClick={() => onChoose("batch")}>
            Bulk after scanning
          </Button>
          <Button size="sm" onClick={() => onChoose("inline")}>
            Check as I go
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The held "bulk after scanning" batch. The `Checks` mode control itself lives in the card toolbar
 * (`JobToolbar`, prototype `renderToolbar`) with its `Run checks · n` button.
 */
export function ScanModeBar({
  batchNames,
  onFinish,
  onClear,
}: {
  batchNames: string[];
  onFinish: () => void;
  onClear: () => void;
}) {
  return (
    <>
      {batchNames.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--r)] ring-1 ring-line px-3 py-2">
          <span className="text-ui-text text-ink flex-1 min-w-0 truncate">
            {batchNames.length} scanned: {batchNames.join(", ")}
          </span>
          <Button size="sm" variant="line" onClick={onClear}>
            Clear
          </Button>
          <Button size="sm" onClick={onFinish}>
            Finish &amp; run checks ({batchNames.length})
          </Button>
        </div>
      )}
    </>
  );
}

export interface KitBorrowPromptData {
  kitTag: string;
  assetName: string;
  /** Units of this line still to pick after this scan: "Remember for the next n" is offered when > 0 (D10). */
  rememberCount: number;
}

/**
 * "Take from kit K-0042?": a serialised unit of a kit that is NOT on this job is scanned onto a loose line. The unit
 * leaves its kit's contents unchanged, so this is a deliberate, confirmed step (the server still guards it).
 */
export function KitBorrowDialog({
  prompt, onDecide, onCancel,
}: {
  prompt: KitBorrowPromptData;
  onDecide: (remember: boolean) => void;
  onCancel: () => void;
}) {
  const [remember, setRemember] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{`Take from kit ${prompt.kitTag}?`}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-ink">{prompt.assetName}</span> belongs to kit {prompt.kitTag}, which is not on this job.
            The kit keeps it in its contents; it comes back to the kit when this job returns it.
          </DialogDescription>
        </DialogHeader>
        {prompt.rememberCount > 0 && (
          <label className="flex items-center gap-2 text-ui-text text-ink cursor-pointer">
            <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} aria-label={`Remember for the next ${prompt.rememberCount}`} />
            <span>Remember for the next {prompt.rememberCount} unit{prompt.rememberCount === 1 ? "" : "s"} on this job</span>
          </label>
        )}
        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="line" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" onClick={() => onDecide(remember)}>Take it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
