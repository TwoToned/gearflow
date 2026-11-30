import { parentAlreadyPrepped, type LineItem } from "@/components/warehouse/warehouse-types";
import { keysForRowIds, prepSelectionInfo } from "@/lib/warehouse-job-keys";
import { buildWarehouseAccessoryActions } from "@/lib/row-actions/warehouse-accessory";
import { buildWarehouseLineActions } from "@/lib/row-actions/warehouse-line";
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

/** The `menus` a `JobRowsCtx` takes: `buildWarehouseLineActions` and `buildWarehouseAccessoryActions` over the page's writes. */
export function rowMenus(d: RowMenuDeps): NonNullable<JobRowsCtx["menus"]> {
  return {
    line: (li) => {
      const p = prepLabel(d.lineItems, li.id);
      const prepParentOnly = parentAlreadyPrepped(li) ? false : p.parentUnits > 0 && p.accessoryLines > 0;
      return buildWarehouseLineActions(
        { title: li.model?.name ?? li.description ?? "Line", status: li.status, kitId: li.kitId, isKitChild: li.isKitChild },
        {
          stage: d.stage,
          onPrep: p.parentUnits + p.accessoryLines > 0
            ? () => (parentAlreadyPrepped(li)
                ? void d.prep.handlePrepAccessoriesOnly([li.id], "parent")
                : void d.prep.handlePrepSelected({ keys: keysForRowIds(d.lineItems, [li.id], "pick") }))
            : undefined,
          prepLabel: p.label,
          onPrepParentOnly: prepParentOnly ? () => void d.prep.handlePrepSelected({ keys: keysForRowIds(d.lineItems, [li.id], "pick"), withoutAccessories: true }) : undefined,
          onMoveToCase: moveToCase(d, li.id),
          onMoveBack: moveBack(d, li.id),
          onReportIssue: () => d.onReportIssue(li),
        },
      );
    },
    accessory: (parent, acc) => accessoryMenu(d, parent, acc),
  };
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
    },
  );
}
