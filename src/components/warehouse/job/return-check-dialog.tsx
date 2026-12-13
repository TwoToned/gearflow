"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { splitStillOut, splitValid, type SplitCounts, type SplitTarget } from "@/lib/warehouse-return-split";
import type { ReturnConditionValue } from "./job-types";

export type ReturnCheckResult = { condition: ReturnConditionValue; notes: string };

const CONDITIONS: Array<{ value: ReturnConditionValue; label: string }> = [
  { value: "GOOD", label: "Good" },
  { value: "DAMAGED", label: "Damaged" },
  { value: "MISSING", label: "Missing" },
];

const SPLIT_ROWS: Array<{ key: keyof SplitCounts; label: string }> = [
  { key: "good", label: "Good" },
  { key: "damaged", label: "Damaged" },
  { key: "missing", label: "Missing" },
];

/** Which off-stock counts the split has, and what puts each back. */
function offStockNote(c: SplitCounts): string {
  if (c.damaged > 0 && c.missing > 0) return "Damaged and missing ones come off stock until they are marked repaired or found.";
  return c.damaged > 0 ? "Damaged ones come off stock until they are marked repaired." : "Missing ones come off stock until they are marked found.";
}

const NOTES_PLACEHOLDER = "Notes about damage or missing items...";

/**
 * The return check (§9.5): what condition did this gear come back in? One answer covers the ticked rows
 * (accessory units included, through the unit-level RETURN with the same condition, so `Missing` takes
 * the existing missing path). Notes are optional and only offered for a bad condition. Used to return the
 * selection, or (`scanDefault`) to set what the dock's received scans are saved as.
 *
 * `split`: ONE line with several units still out is answered by COUNT instead (Good starts at all of them;
 * whatever is not counted stays Out for later; a Damaged or Missing count of bulk stock comes off stock until
 * it is marked repaired / found).
 */
export function ReturnCheckDialog({
  count, scanDefault = false, initial, split, onConfirm, onConfirmSplit, onCancel,
}: {
  /** Rows the check applies to (ignored for `scanDefault`). */
  count: number;
  scanDefault?: boolean;
  initial: ReturnCheckResult;
  split?: SplitTarget | null;
  onConfirm: (r: ReturnCheckResult) => void;
  onConfirmSplit?: (counts: SplitCounts, notes: string) => void;
  onCancel: () => void;
}) {
  if (split && onConfirmSplit) return <SplitReturnDialog target={split} onConfirm={onConfirmSplit} onCancel={onCancel} />;
  return <ConditionDialog count={count} scanDefault={scanDefault} initial={initial} onConfirm={onConfirm} onCancel={onCancel} />;
}

function ConditionDialog({
  count, scanDefault, initial, onConfirm, onCancel,
}: { count: number; scanDefault: boolean; initial: ReturnCheckResult; onConfirm: (r: ReturnCheckResult) => void; onCancel: () => void }) {
  const [condition, setCondition] = useState<ReturnConditionValue>(initial.condition);
  const [notes, setNotes] = useState(initial.notes);
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{scanDefault ? "Scans save as" : "Return check"}</DialogTitle>
          <DialogDescription>
            {scanDefault ? "The condition the next received scans are saved with." : `What condition did the ${count} selected item${count === 1 ? "" : "s"} come back in?`}
          </DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Return condition" className="flex flex-wrap gap-2">
          {CONDITIONS.map((c) => (
            <Button
              key={c.value} type="button" role="radio" aria-checked={condition === c.value}
              variant={condition === c.value ? "primary" : "line"} onClick={() => setCondition(c.value)}
            >
              {c.label}
            </Button>
          ))}
        </div>
        {condition !== "GOOD" && (
          <Textarea aria-label="Notes about damage or missing items" placeholder={NOTES_PLACEHOLDER} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="text-ui-text" />
        )}
        <DialogFooter>
          <Button variant="line" onClick={onCancel}>Cancel</Button>
          <Button onClick={() => onConfirm({ condition, notes: condition === "GOOD" ? "" : notes })}>{scanDefault ? "Save" : "Return"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A count box: blank or junk reads as 0, so the Receive button (not the box) says what is wrong. */
const asCount = (raw: string) => (raw.trim() === "" ? 0 : Number(raw));

function CountRow({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (v: string) => void }) {
  const n = asCount(value);
  const step = (d: number) => onChange(String(Math.min(max, Math.max(0, (Number.isFinite(n) ? n : 0) + d))));
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 text-ui-text text-ink">{label}</span>
      <Button type="button" variant="line" size="icon" className="size-11 md:size-9" aria-label={`One less ${label.toLowerCase()}`} onClick={() => step(-1)}><Minus /></Button>
      <Input
        aria-label={label} type="number" inputMode="numeric" min={0} max={max} value={value}
        onChange={(e) => onChange(e.target.value)} className="h-11 w-20 text-center text-base md:h-9"
      />
      <Button type="button" variant="line" size="icon" className="size-11 md:size-9" aria-label={`One more ${label.toLowerCase()}`} onClick={() => step(1)}><Plus /></Button>
    </div>
  );
}

function SplitReturnDialog({ target, onConfirm, onCancel }: { target: SplitTarget; onConfirm: (counts: SplitCounts, notes: string) => void; onCancel: () => void }) {
  const [raw, setRaw] = useState<Record<keyof SplitCounts, string>>({ good: String(target.out), damaged: "0", missing: "0" });
  const [notes, setNotes] = useState("");
  const counts: SplitCounts = { good: asCount(raw.good), damaged: asCount(raw.damaged), missing: asCount(raw.missing) };
  const valid = splitValid(target.out, counts);
  const stillOut = splitStillOut(target.out, counts);
  const received = target.out - stillOut;
  const bad = counts.damaged > 0 || counts.missing > 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Receive {target.name}</DialogTitle>
          <DialogDescription>{target.out} out. Count what came back; anything not counted stays Out.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {SPLIT_ROWS.map((r) => (
            <CountRow key={r.key} label={r.label} value={raw[r.key]} max={target.out} onChange={(v) => setRaw((p) => ({ ...p, [r.key]: v }))} />
          ))}
          <p className={`text-table-cell ${stillOut < 0 ? "text-t-out" : "text-ink-2"}`} aria-live="polite">
            {stillOut < 0 ? `${-stillOut} more than are out` : `Still out ${stillOut}`}
          </p>
        </div>
        {target.offStock && bad && <p className="text-caption text-muted">{offStockNote(counts)}</p>}
        {bad && (
          <Textarea aria-label="Notes about damage or missing items" placeholder={NOTES_PLACEHOLDER} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="text-ui-text" />
        )}
        <DialogFooter>
          <Button variant="line" onClick={onCancel}>Cancel</Button>
          <Button disabled={!valid} onClick={() => valid && onConfirm(counts, bad ? notes : "")}>Receive {valid ? received : ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
