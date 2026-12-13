import { parentAlreadyPrepped, type LineItem } from "@/components/warehouse/warehouse-types";
import { keysForRowIds, prepSelectionInfo } from "@/lib/warehouse-job-keys";
import { buildSkippedAccessoryActions, buildWarehouseAccessoryActions } from "@/lib/row-actions/warehouse-accessory";
import { buildWarehouseUnitActions } from "@/lib/row-actions/warehouse-unit";
import type { RowVerbs } from "./use-row-verbs";
import { buildWarehouseLineActions, type WarehouseLineActionCtx } from "@/lib/row-actions/warehouse-line";
import type { JobRowsCtx, JobStage } from "@/lib/warehouse-job-rows";
import type { StageActions } from "./use-stage-actions";
import type { PrepActions } from "./use-prep-actions";
import type { useMoveToCase } from "./use-move-to-case";

/** What the row ⋯ menus call: the SAME handlers the action bar uses, narrowed to one row. */
export interface RowMenuDeps {
  lineItems: LineItem[];
  stage: JobStage;
  stageActions: StageActions;
  prep: PrepActions;
  move: ReturnType<typeof useMoveToCase>;
  onReportIssue: (li: LineItem) => void;
  activeCaseLabel?: string;
  verify?: NonNullable<JobRowsCtx["verify"]>;
  /** Skip / Pack anyway / Where it has been / Run the check only (each absent when the caller may not). */
  verbs?: RowVerbs;
  /** Out: open the return check for these keys (the action bar's own Receive). */
  onReceive?: (keys: string[]) => void;
}

/** The ONE serialised asset a line stands for (its units' assets, or its own); `null` when it spans several. */
function soleAsset(li: LineItem): { id: string; tag: string } | null {
  const own = (li.units ?? []).flatMap((u) => (u.asset ? [{ id: u.asset.id, tag: u.asset.assetTag }] : []));
  if (own.length) return own.length === 1 ? own[0] : null;
  return li.assetId && li.asset ? { id: li.assetId, tag: li.asset.assetTag } : null;
}

function prepLabel(lineItems: LineItem[], id: string): { label: string; parentUnits: number; accessoryLines: number } {
  const i = prepSelectionInfo(lineItems, [id]);
  const label = i.parentUnits > 0 && i.accessoryLines > 0 ? `Prep ${i.parentUnits} + accessories`
    : i.parentUnits > 0 ? `Prep ${i.parentUnits}`
    : i.accessoryLines > 0 ? `Pack ${i.accessoryLines} accessor${i.accessoryLines === 1 ? "y" : "ies"}` : "Prep";
  return { label, parentUnits: i.parentUnits, accessoryLines: i.accessoryLines };
}

/** The reverse verb for one row: the stage's own `Move to …` write (same closures as the action bar). */
function moveBack(d: RowMenuDeps, id: string, stage: JobStage = d.stage): (() => void) | undefined {
  const keys = keysForRowIds(d.lineItems, [id], stage);
  if (stage === "prepped") return () => d.stageActions.handleDeprep(new Set(keys));
  if (stage === "out") return () => d.stageActions.handleUndeploy(new Set(keys));
  if (stage === "returned") return () => d.stageActions.handleUnreturn(new Set(keys));
  if (stage === "deprepped") return () => d.stageActions.handleUndeprep(keys);
  return undefined;
}

function moveToCase(d: RowMenuDeps, id: string, stage: JobStage = d.stage): (() => void) | undefined {
  const keys = new Set(keysForRowIds(d.lineItems, [id], stage));
  if (stage === "prepped") return () => { d.move.setSelectedOut(keys); d.move.setMoveDialogFor("deploy"); };
  if (stage === "out") return () => { d.move.setSelectedIn(keys); d.move.setMoveDialogFor("return"); };
  if (stage === "returned") return () => { d.move.setSelectedDeprep(keys); d.move.setMoveDialogFor("deprep"); };
  return undefined;
}

/** `Prep` / `Prep … only` on a To pick line: the label and verbs come from what is still left to pack. */
function prepVerbs(d: RowMenuDeps, li: LineItem): Pick<WarehouseLineActionCtx, "onPrep" | "prepLabel" | "onPrepParentOnly"> {
  const p = prepLabel(d.lineItems, li.id);
  const alreadyPrepped = parentAlreadyPrepped(li);
  const prepParentOnly = alreadyPrepped ? false : p.parentUnits > 0 && p.accessoryLines > 0;
  const pickKeys = () => keysForRowIds(d.lineItems, [li.id], "pick");
  return {
    onPrep: p.parentUnits + p.accessoryLines > 0
      ? () => (alreadyPrepped ? void d.prep.handlePrepAccessoriesOnly([li.id], "parent") : void d.prep.handlePrepSelected({ keys: pickKeys() }))
      : undefined,
    prepLabel: p.label,
    onPrepParentOnly: prepParentOnly ? () => void d.prep.handlePrepSelected({ keys: pickKeys(), withoutAccessories: true }) : undefined,
  };
}

/** One line's ⋯ (`buildWarehouseLineActions`) over the page's writes. */
function lineMenu(d: RowMenuDeps, li: LineItem) {
  return buildWarehouseLineActions(
    { title: li.model?.name ?? li.description ?? "Line", status: li.status, kitId: li.kitId, isKitChild: li.isKitChild },
    {
      stage: d.stage,
      ...prepVerbs(d, li),
      onReceive: d.stage === "out" && d.onReceive ? () => d.onReceive!(keysForRowIds(d.lineItems, [li.id], "out")) : undefined,
      onMoveToCase: moveToCase(d, li.id),
      onMoveBack: moveBack(d, li.id),
      onReportIssue: () => d.onReportIssue(li),
      onRemoveInternal: li.internal && !li.isKitChild && d.verbs?.removeInternal ? () => d.verbs!.removeInternal!(li) : undefined,
      ...sole(d, li),
    },
  );
}

/** The `menus` a `JobRowsCtx` takes: `buildWarehouseLineActions` and `buildWarehouseAccessoryActions` over the page's writes. */
export function rowMenus(d: RowMenuDeps): NonNullable<JobRowsCtx["menus"]> {
  return {
    line: (li) => lineMenu(d, li),
    accessory: (parent, acc) => accessoryMenu(d, parent, acc),
    unit: (li, u) => (u.asset ? unitMenu(d, li, u.asset, u.id) : undefined),
    skipped: (parent, s) => buildSkippedAccessoryActions({ title: s.name }, { onPackAnyway: d.verbs?.packAnyway ? () => d.verbs!.packAnyway!(parent, s) : undefined }),
  };
}

/** `Run the check only` / `Where it has been` on a line that is ONE serialised asset (a multi-unit line has them per chip). */
function sole(d: RowMenuDeps, li: LineItem): Pick<WarehouseLineActionCtx, "onCheckOnly" | "onHistory"> {
  const a = soleAsset(li);
  if (!a || !d.verbs) return {};
  return {
    onCheckOnly: d.verbs.checkOnly ? () => d.verbs!.checkOnly!(a.tag) : undefined,
    onHistory: d.verbs.history ? () => d.verbs!.history!(a.id, a.tag) : undefined,
  };
}

/** One unit chip's ⋯ (spec §9.4). Move to case is a Prepped verb (it is a packed unit that has a case to leave). */
function unitMenu(d: RowMenuDeps, li: LineItem, asset: { id: string; assetTag: string }, unitId: string) {
  return buildWarehouseUnitActions({ tag: asset.assetTag }, {
    onMoveToCase: d.stage === "prepped" ? () => d.move.openMoveForUnit(unitId) : undefined,
    onCheckOnly: d.verbs?.checkOnly ? () => d.verbs!.checkOnly!(asset.assetTag) : undefined,
    onHistory: d.verbs?.history ? () => d.verbs!.history!(asset.id, asset.assetTag) : undefined,
    onReportFault: () => d.onReportIssue(li),
  });
}

function accessoryMenu(d: RowMenuDeps, parent: LineItem, acc: LineItem) {
  const parentPacked = parentAlreadyPrepped(parent) || parent.prepStatus === "PACKED";
  const packWith = (where: "parent" | "active") => (parentPacked ? () => void d.prep.handlePrepAccessoriesOnly([parent.id], where, new Set([acc.id])) : undefined);
  // A packed accessory under a still-to-pick parent is in Prepped itself.
  const state: JobStage = d.stage === "pick" && acc.prepStatus === "PACKED" ? "prepped" : d.stage;
  return buildWarehouseAccessoryActions(
    { title: acc.model?.name ?? acc.description ?? "Accessory", state, verified: d.verify?.verified.has(acc.id) },
    {
      onPackWithParent: packWith("parent"),
      onPackIntoActive: packWith("active"),
      activeCaseLabel: d.activeCaseLabel,
      onMoveToCase: moveToCase(d, acc.id, state),
      onUnpack: moveBack(d, acc.id, state),
      onToggleVerify: d.verify ? () => d.verify!.toggle(acc.id) : undefined,
      onReportFault: () => d.onReportIssue(acc),
      // Only a model-list (bulk) accessory that is still to pick can be left behind; the verb is absent without the permission.
      onSkip: skipHandler(d, parent, acc, state),
    },
  );
}

/** `Skip for this job…`: only a model-list (bulk) accessory still to pick; absent without the write's permission. */
function skipHandler(d: RowMenuDeps, parent: LineItem, acc: LineItem, state: JobStage): (() => void) | undefined {
  const skip = d.verbs?.skip;
  return skip && state === "pick" && acc.bulkAssetId ? () => skip(parent, acc) : undefined;
}
