"use client";

import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { announceListWrite, plural } from "@/lib/list-write-toast";
import { useProjectContainerWrites } from "@/hooks/use-project-container-writes";
import { relocateAccessories, takeAccessorySelection } from "@/components/warehouse/relocate-accessories";
import {
  isMoveableAtDeployStage,
  isMoveableAtDeprepStage,
  isMoveableAtReturnStage,
  resolveSelectionToUnitIds,
} from "@/components/warehouse/warehouse-types";

type MoveFor = "deploy" | "deprep" | "return";
type ContainerWrites = ReturnType<typeof useProjectContainerWrites>;

/**
 * ONE toast with the exact Undo of a `moveUnits` write (`undoMoveUnitsNative`, ids only): shared by a drag,
 * `Move to case…` and a re-pack scan. Returns the toast's own Undo closure, for a scan strip to hand on unchanged.
 */
export function announceUnitMove(writes: ContainerWrites, title: string, auditId: string) {
  return announceListWrite({
    title,
    undoneTitle: "Move undone",
    performUndo: async () => {
      const { restored, skipped } = await writes.undoMoveUnits(auditId);
      return skipped > 0 ? `${plural(restored, "item")} put back, ${skipped} had moved again and stayed` : undefined;
    },
  });
}
const none = () => new Set<string>();

/**
 * "Move to case…" (#1296 phase 2): reassign a Prepped / Out / Returned selection to another container.
 * `moveDialogFor` names which stage's own selection set + predicate the dialog resolves against (they
 * differ: a bulk unit's `isRelevant` depends on the stage). Resolving happens once, before opening.
 */
export function useMoveToCase(placed: ReturnType<typeof relocateAccessories>) {
  const [selectedOut, setSelectedOut] = useState<Set<string>>(none);
  const [selectedIn, setSelectedIn] = useState<Set<string>>(none);
  const [selectedDeprep, setSelectedDeprep] = useState<Set<string>>(none);
  const [moveDialogFor, setMoveDialogFor] = useState<MoveFor | null>(null);
  const [moveIsPending, setMoveIsPending] = useState(false);
  const containerWrites = useProjectContainerWrites();
  /** Post-write reset of the legacy selection sets (the native subscription refreshes the data itself). */
  const invalidate = useCallback(() => { setSelectedOut(none()); setSelectedIn(none()); }, []);

  // Accessory keys name their own units; everything else resolves against `placed.items`.
  const resolve = useCallback((keys: Set<string>, isRelevant: Parameters<typeof resolveSelectionToUnitIds>[2]) => {
    const { rest, unitIds } = takeAccessorySelection(keys, placed, isRelevant);
    return [...new Set([...unitIds, ...resolveSelectionToUnitIds(new Set(rest), placed.items, isRelevant)])];
  }, [placed]);

  const announceMove = (moved: number, auditId: string) => announceUnitMove(containerWrites, `Moved ${plural(moved, "item")}`, auditId);

  /**
   * A drop on a Prepped case head (or the Loose head): the SAME `moveUnits` write the dialog runs, resolved
   * for the deploy stage. Returns how many units moved (0 = nothing to move, nothing toasted).
   */
  const dropOnCase = async (keys: Set<string>, toContainerId: string | null): Promise<number> => {
    const unitIds = resolve(keys, isMoveableAtDeployStage);
    if (unitIds.length === 0) return 0;
    try {
      const { moved, auditId } = await containerWrites.moveUnits(unitIds, toContainerId);
      announceMove(moved, auditId);
      return moved;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to move");
      return 0;
    }
  };

  /** A unit chip's `Move to case…`: that ONE unit (its id), through the same dialog and write. */
  const [unitOverride, setUnitOverride] = useState<string[] | null>(null);
  const setDialogFor = useCallback((next: MoveFor | null) => {
    if (next === null) setUnitOverride(null);
    setMoveDialogFor(next);
  }, []);
  const openMoveForUnit = useCallback((unitId: string) => { setUnitOverride([unitId]); setMoveDialogFor("deploy"); }, []);

  const moveDialogUnitIds = useMemo(() => {
    if (unitOverride && moveDialogFor) return unitOverride;
    if (moveDialogFor === "deploy") return resolve(selectedOut, isMoveableAtDeployStage);
    if (moveDialogFor === "deprep") return resolve(selectedDeprep, isMoveableAtDeprepStage);
    if (moveDialogFor === "return") return resolve(selectedIn, isMoveableAtReturnStage);
    return [];
  }, [moveDialogFor, unitOverride, selectedOut, selectedDeprep, selectedIn, resolve]);

  const handleConfirmMove = async (toContainerId: string | null) => {
    const forTab = moveDialogFor;
    if (moveDialogUnitIds.length === 0 || !forTab) return;
    setMoveIsPending(true);
    try {
      const { moved, auditId } = await containerWrites.moveUnits(moveDialogUnitIds, toContainerId);
      announceMove(moved, auditId);
      ({ deploy: setSelectedOut, deprep: setSelectedDeprep, return: setSelectedIn })[forTab](none());
      setDialogFor(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to move");
    } finally {
      setMoveIsPending(false);
    }
  };

  return {
    setSelectedOut, setSelectedIn, setSelectedDeprep, moveDialogFor, setMoveDialogFor: setDialogFor, openMoveForUnit, moveIsPending,
    moveDialogUnitIds, handleConfirmMove, invalidate, dropOnCase,
    clear: { out: () => setSelectedOut(none()), in: () => setSelectedIn(none()), deprep: () => setSelectedDeprep(none()) },
  };
}
