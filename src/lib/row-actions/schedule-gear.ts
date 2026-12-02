import { Boxes, Layers, Truck } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * The Schedule Gear view's row ⋯ (spec §9o.5): Open model, Overbookings,
 * Sub-hire n… (only while the model is hard-short and the caller holds
 * `subHire:create`). Absent, never disabled. The sub-hire itself is written on
 * a job's Equipment tab by the existing `coverShortfallNative`; this only opens
 * the existing shortfall dialog.
 */
export interface GearRowCtx {
  shortQty: number;
  canSubHire: boolean;
  canModel: boolean;
  openModel: () => void;
  openOverbookings: () => void;
  openSubHire: () => void;
}

export function buildScheduleGearRowActions(ctx: GearRowCtx): ActionMenuSpec {
  const items: ActionItem[] = [];
  if (ctx.canModel) items.push({ key: "open-model", label: "Open model", group: "edit", icon: Boxes, onSelect: ctx.openModel });
  items.push({ key: "overbookings", label: "Overbookings", group: "edit", icon: Layers, onSelect: ctx.openOverbookings });
  if (ctx.canSubHire && ctx.shortQty > 0) items.push({ key: "sub-hire", label: `Sub-hire ${ctx.shortQty}…`, group: "organise", icon: Truck, onSelect: ctx.openSubHire });
  return { items };
}

/** `Sub-hire 2 short`: the count is the number of ticked models that are short. Absent when none is (or no `subHire:create`). */
export function buildScheduleGearBulkActions(shortModels: number, canSubHire: boolean, openSubHire: () => void): BulkAction[] {
  if (!canSubHire || shortModels === 0) return [];
  return [{ key: "sub-hire-short", label: () => `Sub-hire ${shortModels} short`, group: "edit", icon: Truck, onSelect: openSubHire }];
}
