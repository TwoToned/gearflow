"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Minus, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { PromptFrame, type PromptVariant } from "@/components/warehouse/prompt-frame";

/** The count of a bulk bin that is a valid de-prep, or null (whole numbers, 1..remaining). */
export function validBinCount(raw: string, remaining: number): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= remaining ? n : null;
}

/**
 * D8: a bulk bin barcode identifies the bin, so the packer counts how many came back. A dialog with the camera closed;
 * a card in the scanner's panel with it open, with a − n + stepper (no keyboard over the camera).
 */
export function BinCountDialog({
  name, remaining, onConfirm, onCancel, variant = "dialog",
}: {
  name: string;
  remaining: number;
  onConfirm: (count: number) => void;
  onCancel: () => void;
  variant?: PromptVariant;
}) {
  const [value, setValue] = useState(String(remaining));
  const count = validBinCount(value, remaining);
  const step = (by: number) => setValue((v) => String(Math.min(remaining, Math.max(1, (Number(v) || 0) + by))));
  return (
    <PromptFrame
      variant={variant}
      title={`How many ${name} came back?`}
      description={`${remaining} waiting to be de-prepped.`}
      onDismiss={onCancel}
      footer={
        <>
          <Button variant="line" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" disabled={count === null} onClick={() => count && onConfirm(count)}>De-prep {count ?? ""}</Button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <Button variant="line" size="icon" aria-label="One fewer" onClick={() => step(-1)}><Minus className="size-4" aria-hidden="true" /></Button>
        <Input
          aria-label="Count" type="number" inputMode="numeric" min={1} max={remaining} value={value} autoFocus={variant === "dialog"}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && count) onConfirm(count); }}
          className="h-11 w-24 text-center text-base"
        />
        <Button variant="line" size="icon" aria-label="One more" onClick={() => step(1)}><Plus className="size-4" aria-hidden="true" /></Button>
      </div>
    </PromptFrame>
  );
}
