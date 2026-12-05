"use client";

/**
 * The stateful half of the post-add accessory picker: resolves a line's
 * accessory catalog + its stored `accessoryPlan`, seeds the checkbox state from
 * them, and derives the plan to save.
 *
 * One consumer: `EditAccessoryPlanDialog`, the ONLY accessory editor (the row's
 * ⋯ and the Edit Item dialog's "Edit accessories" button both open it).
 *
 * `enabled` mirrors `canEditAccessoryPlan` at the call site so neither query
 * fires for a line that can't have a plan (a service line, a kit child, an
 * already-deployed line). Server-side `assertLineOwnsAccessoryPlan` remains the
 * authority — this is UX only.
 */

import { useMemo, useState } from "react";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useServerQuery } from "@/hooks/use-server-query";
import { api } from "../../../convex/_generated/api";
import { checkAvailability, lookupAssetByTag, type ModelAccessoryDetail } from "@/server/line-items";
import type { AccessoryPlanInput, CustomAccessoryInput } from "@/hooks/use-line-item-writes";
import {
  accessoryPlansEqual,
  derivePlanToSave,
  seedAccessorySelection,
} from "@/lib/accessory-plan-editor";
import { useKitAccessoryDetails } from "@/hooks/use-kit-accessory-details";
import type { LineItemData } from "./equipment-row-types";

/** A kit parent line: no model or asset of its own, its catalog is the kit's extras. */
const kitIdOf = (item: LineItemData | null, enabled: boolean): string | null =>
  enabled && item?.kitId && !item.modelId && !item.assetId ? item.kitId : null;

export interface AccessoryPlanEditor {
  /** The model/asset's configured accessory rows. Empty while loading, or when
   *  the model has none configured (render no section in that case). */
  accessories: ModelAccessoryDetail[];
  selection: Record<string, boolean>;
  setSelection: (next: Record<string, boolean>) => void;
  excludeReasons: Record<string, string>;
  setExcludeReasons: (next: Record<string, string>) => void;
  /** Free-text accessories on this line (not in the catalog). */
  custom: CustomAccessoryInput[];
  setCustom: (next: CustomAccessoryInput[]) => void;
  /** The full plan the current checkboxes describe. */
  planToSave: AccessoryPlanInput;
  /** True once the line's own plan has loaded AND the checkboxes describe a
   *  different set of children than it does. Callers save only when true. */
  isDirty: boolean;
  /** False until the line's stored plan has come back — the checkboxes aren't
   *  meaningful (and `isDirty` is never true) before that. */
  loaded: boolean;
}

/** Which lookup resolves this line's accessory catalog, as a pair of mutually
 *  exclusive keys: a specific-serial line resolves by asset tag, anything else
 *  by model. Both null when the caller is disabled or the line has neither —
 *  neither query runs then. Pulled out of the hook below so each stays inside
 *  the per-function branch budget (R-3.6). */
function accessorySource(
  item: LineItemData | null,
  enabled: boolean,
): { modelId: string | null; assetTag: string | null } {
  if (!enabled || !item) return { modelId: null, assetTag: null };
  if (item.assetId) return { modelId: null, assetTag: item.asset?.assetTag ?? null };
  return { modelId: item.modelId ?? null, assetTag: null };
}

/** Resolve the configured accessory catalog for `item` — a kit line's extras via
 *  `useKitAccessoryDetails`, model rows via `checkAvailability`, asset rows via `lookupAssetByTag`. Only the
 *  one `accessorySource` picked has a key, so only it fetches; the other's
 *  `data` is `undefined` (a `useServerQuery` result is tagged with the key it
 *  was fetched for, so a previous line's value never leaks into a new one). */
function useAccessoryCatalog(item: LineItemData | null, enabled: boolean): ModelAccessoryDetail[] {
  const { modelId, assetTag } = accessorySource(item, enabled);
  const kitExtras = useKitAccessoryDetails(kitIdOf(item, enabled));
  const { data: modelAvailability } = useServerQuery({
    queryKey: ["edit-accessories-model", modelId],
    queryFn: () => checkAvailability(modelId!, null, null, undefined),
    enabled: !!modelId,
  });
  const { data: assetLookup } = useServerQuery({
    queryKey: ["edit-accessories-asset", assetTag],
    queryFn: () => lookupAssetByTag(assetTag!, undefined, undefined, undefined),
    enabled: !!assetTag,
  });
  return useMemo(
    () => kitExtras ?? (assetTag ? assetLookup?.accessories : modelAvailability?.accessories) ?? [],
    [kitExtras, assetTag, assetLookup, modelAvailability],
  );
}

/** Owns `selection`/`excludeReasons` and re-seeds them, DURING RENDER (React's
 *  documented alternative to an effect for "adjust state when a prop changes"
 *  — react.dev/learn/you-might-not-need-an-effect), whenever the target line
 *  or its loaded catalog+plan changes. Keyed on `item.id` + the catalog's own
 *  row ids so a same-model line reopened right after another still re-seeds,
 *  and gated on `lineDocLoaded` so neither query's mid-flight `undefined`
 *  clobbers a selection already seeded for this exact line. */
function useSeededAccessorySelection(
  item: LineItemData | null,
  accessories: ModelAccessoryDetail[],
  currentPlan: AccessoryPlanInput | undefined,
  lineDocLoaded: boolean,
) {
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const [excludeReasons, setExcludeReasons] = useState<Record<string, string>>({});
  const [seededKey, setSeededKey] = useState<string | null>(null);

  const seedKey = item && lineDocLoaded && accessories.length > 0
    ? `${item.id}:${accessories.map((a) => a.id).join(",")}`
    : null;
  if (seedKey !== null && seedKey !== seededKey) {
    setSeededKey(seedKey);
    const seeded = seedAccessorySelection(accessories, currentPlan);
    setSelection(seeded.selection);
    setExcludeReasons(seeded.excludeReasons);
  }

  return { selection, setSelection, excludeReasons, setExcludeReasons, seeded: seedKey !== null && seedKey === seededKey };
}

/** Per-line free-text accessories, seeded from the stored plan once per line
 *  (same during-render reseed as `useSeededAccessorySelection`). */
function useSeededCustomAccessories(item: LineItemData | null, currentPlan: AccessoryPlanInput | undefined, lineDocLoaded: boolean) {
  const [custom, setCustom] = useState<CustomAccessoryInput[]>([]);
  const [seededFor, setSeededFor] = useState<string | null>(null);
  if (item && lineDocLoaded && seededFor !== item.id) {
    setSeededFor(item.id);
    setCustom(currentPlan?.custom ?? []);
  }
  return { custom, setCustom };
}

export function useAccessoryPlanEditor(
  item: LineItemData | null,
  enabled = true,
): AccessoryPlanEditor {
  // The line's OWN current plan — not on LineItemData, so a fresh org-checked
  // read (projectLineItems.getById) rather than widening the whole equipment-tab
  // reconstruct pipeline for one field only these pickers need.
  const lineDoc = useAuthedQuery(api.projectLineItems.getById, item && enabled ? { id: item.id } : "skip");
  const currentPlan = (lineDoc as { accessoryPlan?: AccessoryPlanInput } | null | undefined)?.accessoryPlan;

  const accessories = useAccessoryCatalog(item, enabled);
  const { selection, setSelection, excludeReasons, setExcludeReasons } = useSeededAccessorySelection(
    item,
    accessories,
    currentPlan,
    lineDoc !== undefined,
  );

  const { custom, setCustom } = useSeededCustomAccessories(item, currentPlan, lineDoc !== undefined);

  const planToSave = useMemo(
    () => derivePlanToSave(accessories, selection, excludeReasons, custom),
    [accessories, selection, excludeReasons, custom],
  );

  return {
    accessories,
    selection,
    setSelection,
    excludeReasons,
    setExcludeReasons,
    custom,
    setCustom,
    planToSave,
    loaded: lineDoc !== undefined,
    // `seeded` is false for a model with no catalog accessories, but custom ones can still change.
    isDirty: lineDoc !== undefined && !accessoryPlansEqual(currentPlan, planToSave),
  };
}
