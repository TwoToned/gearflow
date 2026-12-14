"use client";

import { Button } from "@/components/ui/button";
import { PromptFrame, type PromptVariant } from "@/components/warehouse/prompt-frame";

/** "Add to job?" for a scanned asset that is not on the job (adds it, then preps it). */
export function AddToJobDialog({
  assetName, pending, onCancel, onAdd, variant = "dialog",
}: {
  assetName: string | undefined;
  pending: boolean;
  onCancel: () => void;
  onAdd: () => void;
  variant?: PromptVariant;
}) {
  return (
    <PromptFrame
      variant={variant}
      title="Add to job?"
      description={<><span className="font-medium text-ink">{assetName}</span> is not on this project. Add it and prep it? It is added as Internal gear (not billed).</>}
      onDismiss={onCancel}
      footer={
        <>
          <Button variant="line" size="sm" onClick={onCancel}>Leave it off</Button>
          <Button size="sm" disabled={pending} loading={pending} onClick={onAdd}>Add &amp; prep</Button>
        </>
      }
    />
  );
}

/** A sealed case scanned as the active case: unseal it (its own write and audit row) and pack into it, or leave it. */
export function UnsealCasePrompt({
  label, pending, onUnseal, onCancel, variant = "dialog",
}: {
  label: string;
  pending: boolean;
  onUnseal: () => void;
  onCancel: () => void;
  variant?: PromptVariant;
}) {
  return (
    <PromptFrame
      variant={variant}
      title={`${label} is sealed`}
      description="Unseal it to pack more into it. Anything already in it stays."
      onDismiss={onCancel}
      footer={
        <>
          <Button variant="line" size="sm" onClick={onCancel}>Leave it sealed</Button>
          <Button size="sm" disabled={pending} loading={pending} onClick={onUnseal}>Unseal and pack</Button>
        </>
      }
    />
  );
}

/** A re-pack scan of gear packed in another case (Prepped): moved only on a yes, so a stray scan never empties a case. */
export function RepackMovePrompt({
  name, from, to, pending, onMove, onLeave, variant = "dialog",
}: {
  name: string;
  from: string;
  to: string;
  pending: boolean;
  onMove: () => void;
  onLeave: () => void;
  variant?: PromptVariant;
}) {
  return (
    <PromptFrame
      variant={variant}
      title={to === "Loose" ? `Take ${name} out of ${from}?` : `Move ${name} to ${to}?`}
      description={`It's packed in ${from}.`}
      onDismiss={onLeave}
      footer={
        <>
          <Button variant="line" size="sm" onClick={onLeave}>Leave it in {from}</Button>
          <Button size="sm" disabled={pending} loading={pending} onClick={onMove}>{to === "Loose" ? "Take it out" : `Move to ${to}`}</Button>
        </>
      }
    />
  );
}
