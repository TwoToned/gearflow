"use client";

import type { PromptVariant } from "@/components/warehouse/prompt-frame";
import { KitBorrowDialog, ScanAccessoryDialog, ScanCheckModeDialog } from "@/components/warehouse/scan-prep-dialogs";
import { AddToJobDialog, RepackMovePrompt, UnsealCasePrompt } from "./add-to-job-dialog";
import type { CaseScan } from "./use-case-scan";
import type { Repack } from "./use-repack";
import type { ScanPrep } from "./use-scan-prep";
import type { ScanPrompt, ScanPrompts } from "./use-scan-prompts";

/**
 * The question at the head of the page's prompt queue (docs/designs/scanner-run-mode.md §2): a dialog with the camera
 * closed, a card in the scanner's panel with it open. Every answer calls the same handler the dialog always called.
 * The card version adds `n waiting` and `Later` (the head goes to the back of the queue).
 */
export function ScanPromptHost({ prompts, scanPrep, caseScan, repack, variant }: {
  prompts: ScanPrompts;
  scanPrep: ScanPrep;
  caseScan: CaseScan;
  repack: Repack;
  variant: PromptVariant;
}) {
  const head = prompts.head;
  if (!head) return null;
  const body = <PromptBody key={head.id} prompt={head} scanPrep={scanPrep} caseScan={caseScan} repack={repack} variant={variant} />;
  if (variant === "dialog") return body;
  return (
    <div className="flex flex-col gap-2" data-testid="scan-prompt-tray">
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption font-semibold text-muted">
          Needs you{prompts.waiting > 1 ? ` · ${prompts.waiting} waiting` : ""}
        </p>
        {prompts.waiting > 1 && (
          <button type="button" className="min-h-11 text-caption text-link" onClick={prompts.park}>Later</button>
        )}
      </div>
      {body}
    </div>
  );
}

function PromptBody({ prompt, scanPrep, caseScan, repack, variant }: {
  prompt: ScanPrompt; scanPrep: ScanPrep; caseScan: CaseScan; repack: Repack; variant: PromptVariant;
}) {
  switch (prompt.kind) {
    case "accessory":
      return (
        <ScanAccessoryDialog
          variant={variant}
          prompt={prompt.data}
          onDecide={(d, remember) => scanPrep.decideScanAccessories(prompt, d, remember)}
          onDiscard={() => scanPrep.discardPrompt(prompt, prompt.data.parentName)}
        />
      );
    case "checkMode":
      return (
        <ScanCheckModeDialog
          variant={variant}
          itemName={prompt.name}
          onChoose={(mode) => scanPrep.chooseCheckMode(prompt, mode)}
          onDiscard={() => scanPrep.discardPrompt(prompt, prompt.name)}
        />
      );
    case "borrow":
      return (
        <KitBorrowDialog
          variant={variant}
          prompt={prompt.data}
          onDecide={(remember) => scanPrep.decideBorrow(prompt, remember)}
          onCancel={() => scanPrep.discardPrompt(prompt, prompt.data.assetName)}
        />
      );
    case "add":
      return (
        <AddToJobDialog
          variant={variant}
          assetName={prompt.offer.assetName}
          pending={scanPrep.quickAddMutation.isPending}
          onCancel={() => scanPrep.discardPrompt(prompt, prompt.offer.assetName)}
          onAdd={() => scanPrep.quickAddMutation.mutate(prompt)}
        />
      );
    case "unseal":
      return (
        <UnsealCasePrompt
          variant={variant}
          label={prompt.label}
          pending={caseScan.unsealPending}
          onUnseal={() => void caseScan.unsealAndPack(prompt)}
          onCancel={() => scanPrep.discardPrompt(prompt, prompt.label)}
        />
      );
    case "repack":
      return (
        <RepackMovePrompt
          variant={variant}
          name={prompt.name}
          from={prompt.from}
          to={prompt.to}
          pending={repack.pending}
          onMove={() => void repack.confirm(prompt)}
          onLeave={() => repack.leave(prompt)}
        />
      );
  }
}
