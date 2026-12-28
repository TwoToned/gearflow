"use client";

import { useState, type RefObject } from "react";
import { toast } from "sonner";
import { showError } from "@/lib/show-error";
import { containerArgs } from "@/lib/warehouse-container-choice";
import { transitionNeedsCheck, lineHasModelChecks } from "@/lib/warehouse-check-policy";
import { announcePrepWrite, type PrepDeprepOp } from "@/lib/warehouse-prep-announce";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { INTERNAL_LABEL } from "@/lib/vocabulary";
import type { ScanPlan } from "@/lib/warehouse-scan-classify";
import { pickNarrowing, type ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import type { ScanActOutcome } from "@/hooks/use-warehouse-scan";
import type { useScanFeedback } from "@/hooks/use-scan-feedback";
import { pullItem, prepItemDirect, prepItemsBatch, deprepItemsBatch } from "@/server/check-records";
import { rememberBorrow, rememberScanChoice, takeRememberedBorrow, takeRememberedScanChoice } from "@/lib/warehouse-scan-memory";
import { bulkUnpackedRemaining, modelDisplayName, prepActionAvailability, scanAccessoryOptions, type LineItem } from "@/components/warehouse/warehouse-types";
import type { ScanAccessoryDecision, ScanCheckMode } from "@/components/warehouse/scan-prep-dialogs";
import type { CheckQueueItem, DirectCheckItem } from "./use-check-queue";
import { promptKey, type BorrowTarget, type PrepOpts, type PrepTarget, type ScanPrompt, type ScanPrompts } from "./use-scan-prompts";
import type { CaseSelection } from "./use-case-selection";
import type { CheckFlow, WarehouseWrites } from "./job-types";

type Target = PrepTarget;
type Opts = PrepOpts;
type AddOffer = Extract<ScanPlan, { kind: "offerAdd" }>;
type PromptOf<K extends ScanPrompt["kind"]> = Extract<ScanPrompt, { kind: K }>;
type Feedback = ReturnType<typeof useScanFeedback>;

const identity = (li: LineItem | undefined) => ({
  modelId: li?.modelId ?? undefined,
  assetTag: li?.asset?.assetTag || li?.bulkAsset?.assetTag || "",
  bulkAssetId: li?.bulkAssetId || undefined,
});

/**
 * The To-pick scan writer: a scan resolves to one prep, held for a check form, queued for the "bulk after
 * scanning" batch, or routed through the accessories prompt. Also `Add as internal item` (`addInternal`). Every question
 * it raises goes into the page's ONE prompt queue (`useScanPrompts`), so a fast second scan never replaces an open one.
 */
export function useScanPrep(deps: {
  projectId: string; lineItems: LineItem[]; cases: CaseSelection; checkFlow: CheckFlow; warehouseWrites: WarehouseWrites;
  scanFeedback: Feedback; canUndoPrep: boolean; invalidate: () => void; clearAccessoryVerification: (ids: string[]) => void;
  scanInputRef: RefObject<HTMLInputElement | null>; prompts: ScanPrompts;
  /** The run bar's Accessories chip (`ask` = the accessories card on every parent). */
  accessoryChoice?: ScanAccessoryChoice;
  /** The remembered check timing (`useScanRunSettings`); absent = this hook keeps its own, starting on `ask`. */
  checkTiming?: { mode: ScanCheckMode; onChange: (m: ScanCheckMode) => void };
  /** Takes an Internal line off the job (`useRemoveInternal().removeLine`): the second half of `addInternal`'s Undo. Absent = no Undo. */
  removeInternalLine?: (lineId: string) => Promise<void>;
}) {
  const { projectId, lineItems, cases, checkFlow, warehouseWrites, scanFeedback, canUndoPrep, invalidate, clearAccessoryVerification, scanInputRef, prompts, accessoryChoice = "ask", checkTiming, removeInternalLine } = deps;
  const { selectedContainer, activeContainerId, ensureContainerIfNeeded } = cases;
  const { setCheckFormData, setCheckFormOpen, startCheckQueue, running: checkRunning, inRun, jumpToCheck } = checkFlow;
  const [ownCheckMode, setOwnCheckMode] = useState<ScanCheckMode>("ask");
  const scanCheckMode = checkTiming?.mode ?? ownCheckMode;
  const setScanCheckMode = (m: ScanCheckMode) => { setOwnCheckMode(m); checkTiming?.onChange(m); };
  const [scanBatch, setScanBatch] = useState<Array<CheckQueueItem & { needsCheck: boolean }>>([]);

  const scanFocus = () => scanInputRef.current?.focus();
  const nameOf = (target: Target, li: LineItem | undefined) => target.assetName || (li ? modelDisplayName(li) : "Asset");

  /** `li`: the target's line, when the page's own list can't have it yet (a line this scan just added). */
  const queueItem = (target: Target, name: string, opts: Opts, li = lineItems.find((l) => l.id === target.lineItemId)): CheckQueueItem => {
    return {
      ...identity(li), ...(target.assetTag ? { assetTag: target.assetTag } : {}), context: "PREP", assetName: name, lineItemId: target.lineItemId, assetId: target.assetId || li?.assetId || "",
      ...(opts.includeAccessoryIds ? { includeAccessoryIds: opts.includeAccessoryIds } : {}),
      ...(opts.borrowFromKit ? { borrowFromKit: true } : {}),
    };
  };

  const prepAccessoriesOnly = async (target: Target, name: string, opts: Opts) => {
    await prepItemsBatch(projectId, [{
      lineItemId: target.lineItemId, assetId: target.assetId || undefined, prepContainer: selectedContainer || null,
      ...containerArgs(activeContainerId), includeAccessoryIds: opts.includeAccessoryIds, accessoriesOnly: true,
    }]);
    clearAccessoryVerification([target.lineItemId]);
    scanFeedback.play("success", { label: name, outcome: "Accessories prepped" });
    // No clean reverse for an accessories-only pack: toast only, no Undo.
    return announcePrepWrite({ doneTitle: `Accessories prepped: ${name}`, undoneTitle: "", reverse: [], canUndo: false, deprep: deprepItemsBatch.bind(null, projectId) });
  };

  const prepDirect = async (target: Target, name: string, opts: Opts) => {
    if (opts.borrowFromKit) {
      // The one prep path that carries the confirmed borrow (the server guards still decide).
      await prepItemsBatch(projectId, [{ lineItemId: target.lineItemId, assetId: target.assetId || undefined, prepContainer: selectedContainer || null, ...containerArgs(activeContainerId), includeAccessoryIds: opts.includeAccessoryIds, borrowFromKit: true }]);
    } else {
      await prepItemDirect(projectId, target.lineItemId, target.assetId || undefined, undefined, selectedContainer || null, opts.includeAccessoryIds, containerArgs(activeContainerId).containerId);
    }
    scanFeedback.play("success", { label: name, outcome: "Prepped" });
    const li = lineItems.find((l) => l.id === target.lineItemId);
    // A borrowed unit de-preps exactly itself; a line with its own asset de-preps whole; a multi-quantity line gives back the one unit this scan packed.
    const reverse = [{ lineItemId: target.lineItemId, ...(opts.borrowFromKit && target.assetId ? { assetId: target.assetId } : li?.assetId ? {} : { quantity: 1 }) }];
    return announcePrepWrite({ doneTitle: `Prepped: ${name}`, undoneTitle: `Undone — ${name} back in To pick`, reverse, canUndo: canUndoPrep, deprep: deprepItemsBatch.bind(null, projectId) });
  };

  /** True when the scan was fully handled by a dialog/queue/batch; false when it should be prepped directly. */
  const deferPrep = (target: Target, name: string, opts: Opts, needsCheck: boolean, mode: ScanCheckMode, li?: LineItem) => {
    if (needsCheck && mode === "ask") { prompts.push({ kind: "checkMode", key: promptKey(target), target, opts, name }); return true; }
    const q = queueItem(target, name, opts, li);
    // A check already on the form is never replaced: a second one waits in `n to check`.
    if (mode === "batch" || (needsCheck && checkRunning)) {
      setScanBatch((prev) => [...prev, { ...q, needsCheck }]);
      scanFeedback.play("info", { label: name, outcome: needsCheck ? "Queued for checks" : "Queued" });
      return true;
    }
    if (!needsCheck) return false;
    pullItem(projectId, target.lineItemId).catch(() => {}); // pull first, then the check form
    setCheckFormData(q);
    setCheckFormOpen(true);
    return true;
  };

  /** Preps (or defers to a check) and reports the one-line outcome the scan strip shows. */
  const proceedScanPrep = async (target: Target, opts: Opts, modeOverride?: ScanCheckMode): Promise<ScanActOutcome> => {
    const li = lineItems.find((l) => l.id === target.lineItemId);
    const name = nameOf(target, li);
    try {
      await ensureContainerIfNeeded();
      let outcome: ScanActOutcome;
      if (opts.accessoriesOnly) {
        const w = await prepAccessoriesOnly(target, name, opts);
        outcome = { text: `Accessories prepped: ${name}`, undo: w.scanUndo };
      } else {
        const needsCheck = transitionNeedsCheck("PREP", { hasCheckItems: lineHasModelChecks(li) }) && !!li?.modelId;
        const deferred = deferPrep(target, name, opts, needsCheck, modeOverride ?? scanCheckMode);
        const w = deferred ? undefined : await prepDirect(target, name, opts);
        outcome = deferred ? { text: `${name}: prep check to run`, tone: "warning" } : { text: `Prepped: ${name}`, undo: w?.scanUndo };
      }
      scanFocus();
      invalidate();
      return outcome;
    } catch (e) {
      scanFeedback.play("error", { label: name, outcome: e instanceof Error ? e.message : "Failed to prep" });
      showError(e);
      return { text: e instanceof Error && e.message ? e.message : "Failed to prep", tone: "error" };
    }
  };

  /** A scan that must not prep: an item still to check in a running check run (its form shows), or one already held. */
  const heldOutcome = (target: Target, name: string): ScanActOutcome | null => {
    if (inRun && jumpToCheck(target)) {
      scanFeedback.play("info", { label: name, outcome: "Checking now" });
      return { text: `${name}: checking now`, tone: "neutral" };
    }
    if (!target.assetId || !scanBatch.some((b) => b.lineItemId === target.lineItemId && b.assetId === target.assetId)) return null;
    scanFeedback.play("exception", { label: name, outcome: "Already scanned" });
    toast.info(`${name} is already in this scan batch`);
    scanFocus();
    return { text: `${name} is already in this scan batch`, tone: "warning" };
  };

  /** The run bar's Accessories chip answers a pick scan of a parent; under `Ask`, D10's "Remember for the next n" may. */
  const answeredAccessories = (li: LineItem, options: ReturnType<typeof scanAccessoryOptions>): Opts | null => {
    const chip = pickNarrowing(accessoryChoice, options);
    if (chip) return chip;
    const remembered = takeRememberedScanChoice(projectId, li.id);
    if (!remembered || remembered.kind === "borrow") return null;
    return { includeAccessoryIds: remembered.kind === "without" ? [] : remembered.accessoryIds };
  };

  const routeScanPrep = async (target: Target): Promise<ScanActOutcome> => {
    const li = lineItems.find((l) => l.id === target.lineItemId);
    const name = nameOf(target, li);
    const held = heldOutcome(target, name);
    if (held) return held;
    const options = li ? scanAccessoryOptions(li) : [];
    if (li && options.length > 0) {
      const parentPrepped = prepActionAvailability([li.id], [li]).canPrepAccessoriesOnly;
      const answered = parentPrepped ? null : answeredAccessories(li, options);
      if (answered) return proceedScanPrep(target, answered);
      prompts.push({ kind: "accessory", key: promptKey(target), target, data: { parentName: modelDisplayName(li), parentPrepped, options, rememberCount: Math.max(0, bulkUnpackedRemaining(li) - 1) } });
      return { text: `${name}: choose which accessories`, tone: "neutral" };
    }
    return proceedScanPrep(target, {});
  };

  /** The confirmed borrow goes through the ordinary prep path (check form / batch / direct), carrying `borrowFromKit`. */
  const proceedBorrow = (t: BorrowTarget) => proceedScanPrep({ lineItemId: t.lineItemId, assetId: t.assetId, assetName: t.assetName }, { borrowFromKit: true });

  /** A kit unit scanned onto a loose line: asks first, unless "Take it" was remembered for this line on this job. */
  const routeBorrow = async (t: BorrowTarget): Promise<ScanActOutcome> => {
    const li = lineItems.find((l) => l.id === t.lineItemId);
    if (takeRememberedBorrow(projectId, t.lineItemId)) return proceedBorrow(t);
    prompts.push({ kind: "borrow", key: promptKey(t), target: t, data: { kitTag: t.kitTag, assetName: t.assetName, rememberCount: li ? Math.max(0, bulkUnpackedRemaining(li) - 1) : 0 } });
    return { text: `${t.assetName}: confirm taking from kit ${t.kitTag}`, tone: "neutral" };
  };

  const decideBorrow = (prompt: PromptOf<"borrow">, remember: boolean) => {
    prompts.resolve(prompt.id);
    if (remember) rememberBorrow(projectId, prompt.target.lineItemId, prompt.data.rememberCount);
    void proceedBorrow(prompt.target);
  };

  const decideScanAccessories = (prompt: PromptOf<"accessory">, d: ScanAccessoryDecision, remember = false) => {
    prompts.resolve(prompt.id);
    if (remember && (d.kind === "with" || d.kind === "without")) {
      rememberScanChoice(projectId, prompt.target.lineItemId, d.kind === "with" ? { kind: "with", accessoryIds: d.accessoryIds } : { kind: "without" }, prompt.data.rememberCount ?? 0);
    }
    if (d.kind === "without") void proceedScanPrep(prompt.target, { includeAccessoryIds: [] });
    else if (d.kind === "with") void proceedScanPrep(prompt.target, { includeAccessoryIds: d.accessoryIds });
    else void proceedScanPrep(prompt.target, { includeAccessoryIds: d.accessoryIds, accessoriesOnly: true });
  };

  /** The first check-needing scan's question: the answer becomes the run's check timing, then this scan goes on. */
  const chooseCheckMode = (prompt: PromptOf<"checkMode">, mode: "inline" | "batch") => {
    prompts.resolve(prompt.id);
    setScanCheckMode(mode);
    void proceedScanPrep(prompt.target, prompt.opts, mode);
  };

  /** `Discard scan` / `Cancel` on any To pick question: nothing was written, so dropping it is the whole answer. */
  const discardPrompt = (prompt: ScanPrompt, label: string) => {
    scanFeedback.play("info", { label, outcome: "Scan discarded" });
    prompts.resolve(prompt.id);
    scanFocus();
  };

  /**
   * `Back to scanning` from the scanner's check run: what was still to check goes back to the held list (`n to check`),
   * with the batch's no-check scans, so nothing queued is lost.
   */
  const holdBack = (back: { items: CheckQueueItem[]; direct: DirectCheckItem[] }) => {
    const direct = back.direct.map((d) => {
      const li = lineItems.find((l) => l.id === d.lineItemId);
      return {
        ...queueItem({ lineItemId: d.lineItemId, assetId: d.assetId }, li ? modelDisplayName(li) : "Item", { includeAccessoryIds: d.includeAccessoryIds, borrowFromKit: d.borrowFromKit }),
        needsCheck: false,
      };
    });
    setScanBatch((prev) => [...back.items.map((q) => ({ ...q, needsCheck: true })), ...direct, ...prev]);
    scanFocus();
  };

  /** "Bulk after scanning": run every held check, then prep the no-check scans. */
  const finishScanBatch = () => {
    if (scanBatch.length === 0) return;
    const queue = scanBatch.filter((b) => b.needsCheck).map(({ needsCheck: _n, ...q }) => q);
    const direct = scanBatch.filter((b) => !b.needsCheck);
    setScanBatch([]);
    if (queue.length > 0) {
      startCheckQueue(queue, direct.map((b) => ({ lineItemId: b.lineItemId, assetId: b.assetId || undefined, includeAccessoryIds: b.includeAccessoryIds, borrowFromKit: b.borrowFromKit })));
      return;
    }
    prepItemsBatch(projectId, direct.map((b) => ({
      lineItemId: b.lineItemId, assetId: b.assetId || undefined, prepContainer: selectedContainer || null, ...containerArgs(activeContainerId), includeAccessoryIds: b.includeAccessoryIds,
      ...(b.borrowFromKit ? { borrowFromKit: true } : {}),
    })))
      .then(() => {
        clearAccessoryVerification(direct.map((b) => b.lineItemId));
        toast.success(`Prepped ${direct.length} item${direct.length === 1 ? "" : "s"}`);
        invalidate();
      })
      .catch((e) => showError(e, { fallbackTitle: "Prep failed" }));
  };

  /** Packs a line `addInternal` just made. Undo takes it back off the job: the ordinary de-prep, then the line's own remove. */
  const packAdded = async (line: LineItem, name: string) => {
    await prepItemDirect(projectId, line.id, line.assetId || undefined, undefined, selectedContainer || null, undefined, containerArgs(activeContainerId).containerId);
    scanFeedback.play("success", { label: name, outcome: `Added as ${INTERNAL_LABEL}` });
    const takeOff = async (ops: PrepDeprepOp[]) => {
      await deprepItemsBatch(projectId, ops);
      await removeInternalLine?.(line.id);
      invalidate();
    };
    return announcePrepWrite({
      doneTitle: `Added as ${INTERNAL_LABEL} and prepped: ${name}`, undoneTitle: `Undone — ${name} is off this job`,
      reverse: [{ lineItemId: line.id, quantity: 1 }], canUndo: canUndoPrep && !!removeInternalLine, deprep: takeOff,
    });
  };

  /**
   * `Add as internal item` on a scan this job has no line left for (a model it doesn't ask for, or already has all of):
   * the scanned unit goes on as its OWN Internal line (never quoted or billed; `quickAddAndCheckOut`), then packs like any
   * pick scan: the active case, the run's check timing, the held batch. Rejects only when the add itself is refused, so
   * the offer may be made again; once the line exists a pack that fails says so, and the next scan of the tag packs it.
   */
  const addInternal = async (offer: AddOffer, tag: string): Promise<ScanActOutcome> => {
    const { name } = offer;
    await ensureContainerIfNeeded();
    const added = await warehouseWrites
      .quickAddAndCheckOut(projectId, { modelId: offer.modelId, assetId: offer.assetId ?? undefined, bulkAssetId: offer.bulkAssetId ?? undefined, quantity: 1, prepContainer: selectedContainer || null })
      .catch((e: unknown) => { throw new Error(convexErrorMessage(e, "Could not add to job")); });
    const line = added as unknown as LineItem;
    invalidate();
    const target: Target = { lineItemId: line.id, assetId: offer.assetId, assetName: name, assetTag: tag };
    const needsCheck = transitionNeedsCheck("PREP", { hasCheckItems: lineHasModelChecks(line) });
    if (deferPrep(target, name, {}, needsCheck, scanCheckMode, line)) return { text: `Added as ${INTERNAL_LABEL}: ${name}, ${needsCheck ? "prep check to run" : "to pack with this batch"}`, tone: "warning" };
    try {
      const w = await packAdded(line, name);
      invalidate();
      return { text: `Added as ${INTERNAL_LABEL}: ${name}`, undo: w.scanUndo };
    } catch (e) {
      showError(e, { fallbackTitle: "Failed to prep" });
      return { text: `Added as ${INTERNAL_LABEL}: ${name}, not prepped yet. Scan it again.`, tone: "warning" };
    } finally {
      scanFocus();
    }
  };

  return {
    scanCheckMode, setScanCheckMode, scanBatch, setScanBatch, routeBorrow, decideBorrow, addInternal,
    scanFocus, routeScanPrep, proceedScanPrep, decideScanAccessories, chooseCheckMode, discardPrompt, finishScanBatch, holdBack,
    /** Held scans that still need their check (the run bar's `n to check`). */
    toCheck: scanBatch.filter((b) => b.needsCheck).length,
  };
}
export type ScanPrep = ReturnType<typeof useScanPrep>;
