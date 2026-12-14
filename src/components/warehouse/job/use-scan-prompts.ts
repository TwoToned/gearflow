"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { bringToFront, enqueue, later, pauseReason, removePrompt, type QueuedPrompt } from "@/lib/scan-prompt-queue";
import type { KitBorrowPromptData, ScanAccessoryPromptData } from "@/components/warehouse/scan-prep-dialogs";

/** `assetTag`: the scanned tag, so a check form names the unit (a model line has no tag of its own). */
export type PrepTarget = { lineItemId: string; assetId?: string | null; assetName?: string | null; assetTag?: string };
export type PrepOpts = { includeAccessoryIds?: string[]; accessoriesOnly?: boolean; borrowFromKit?: boolean };
export type BorrowTarget = { lineItemId: string; assetId: string; assetName: string; kitTag: string };
export type AddOffer = { assetName: string; modelId: string; assetId: string | null; bulkAssetId: string | null; isBulk: boolean };

/** Every question a scan can raise (To pick, and a Prepped re-pack). Each carries what its answer needs, so nothing reads a second slot. */
export type ScanPrompt =
  | (QueuedPrompt & { kind: "accessory"; target: PrepTarget; data: ScanAccessoryPromptData })
  | (QueuedPrompt & { kind: "checkMode"; target: PrepTarget; opts: PrepOpts; name: string })
  | (QueuedPrompt & { kind: "borrow"; target: BorrowTarget; data: KitBorrowPromptData })
  | (QueuedPrompt & { kind: "add"; offer: AddOffer })
  /** `then`: what an unsealed case becomes (the To pick case, or the Prepped re-pack target). */
  | (QueuedPrompt & { kind: "unseal"; containerId: string; label: string; then?: "pick" | "repack" })
  /** Re-pack (Prepped): gear packed in another case, moved only on a yes. */
  | (QueuedPrompt & { kind: "repack"; unitIds: string[]; name: string; from: string; target: string | null; to: string });

type NewPrompt = ScanPrompt extends infer P ? (P extends ScanPrompt ? Omit<P, "id"> : never) : never;

/** What a prompt is about: a unit (line + asset) or a tag. */
export const promptKey = (t: { lineItemId: string; assetId?: string | null }) => `${t.lineItemId}:${t.assetId ?? ""}`;

/**
 * The page's ONE prompt queue (docs/designs/scanner-run-mode.md §2): the head is the question on screen (a dialog with
 * the camera closed, a card in the scanner's panel with it open); `paused` says whether the camera should stop reading.
 */
export function useScanPrompts() {
  const [queue, setQueue] = useState<ScanPrompt[]>([]);
  const seq = useRef(0);
  const push = useCallback((p: NewPrompt) => {
    setQueue((q) => enqueue(q, { ...p, id: `prompt-${++seq.current}` } as ScanPrompt));
  }, []);
  const resolve = useCallback((id: string) => setQueue((q) => removePrompt(q, id)), []);
  const park = useCallback(() => setQueue((q) => later(q)), []);
  const front = useCallback((key: string) => setQueue((q) => bringToFront(q, key)), []);
  const clear = useCallback(() => setQueue([]), []);
  return useMemo(() => ({
    queue, head: queue[0] ?? null, waiting: queue.length, paused: pauseReason(queue), push, resolve, park, front, clear,
  }), [queue, push, resolve, park, front, clear]);
}
export type ScanPrompts = ReturnType<typeof useScanPrompts>;
