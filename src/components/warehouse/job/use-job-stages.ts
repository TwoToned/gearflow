"use client";

import { useState } from "react";
import { toast } from "sonner";
import { showError } from "@/lib/show-error";
import { useWarehouseScan, type ScanActOutcome } from "@/hooks/use-warehouse-scan";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { buildJobSections, type JobRowsCtx, type JobSection } from "@/lib/warehouse-job-rows";
import { keysForRowIds } from "@/lib/warehouse-job-keys";
import { bulkDeprepKeys, planDeprepScan, type DeprepScanResult } from "@/lib/warehouse-deprep-scan";
import type { ScanLookup } from "@/lib/warehouse-scan-classify";
import type { ActionMenuSpec, RowFlag, RowSelection } from "@/lib/primitives/types";
import { buildWarehouseCaseActions } from "@/lib/row-actions/warehouse-case";
import { usePackingCaseWrites } from "@/hooks/use-packing-case-writes";
import type { JobTableDnd } from "./job-table-dnd";
import { lookupAssetForScan } from "@/server/warehouse";
import { lookupDeprepScan } from "@/server/warehouse-deprep-scan";
import { jobRowIds } from "./job-table";
import type { StageAction } from "./moving-stage";
import type { JobStageKey } from "./stage-card";
import type { useScanFeedback } from "@/hooks/use-scan-feedback";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import type { useJobItems } from "./use-job-items";
import type { useMoveToCase } from "./use-move-to-case";
import type { StageActions } from "./use-stage-actions";
import type { DeployGate } from "./use-deploy-gate";
import type { CaseSelection } from "./use-case-selection";
import type { JobGates } from "./use-job-gates";
import type { StageMutations } from "./job-types";
import type { PrepActions } from "./use-prep-actions";
import { rowMenus } from "./row-menus";
import type { RowExtras } from "./use-row-verbs";

type Stage = "prepped" | "out" | "returned" | "deprepped";
type Feedback = ReturnType<typeof useScanFeedback>;
type Stash = Map<string, DeprepScanResult>;
const stashKey = (lineItemId: string, assetId: string | null | undefined) => `${lineItemId}|${assetId ?? ""}`;
const isOffline = () => typeof navigator !== "undefined" && !navigator.onLine;

/** The server result as the classifier's lookup shape; the full result is kept for `act`. */
function toLookup(r: DeprepScanResult, stash: Stash): ScanLookup {
  if (r.kind === "none") return { found: false };
  if (r.kind === "refuse") return { found: true, type: null, lineItemId: null, reason: "not_deprepable", detail: r.text };
  const assetId = r.kind === "unit" || r.kind === "accessory" ? r.assetId : null;
  stash.set(stashKey(r.lineItemId, assetId), r);
  const type = r.kind === "kit" ? "kit" : r.kind === "bulk" ? "bulk" : "serialized";
  return { found: true, type, lineItemId: r.lineItemId, assetId, assetName: r.name, kitId: r.kind === "kit" ? r.kitId : null };
}

/**
 * The Prepped / Out / Returned / De-prepped bodies: sections, ticked-row selections, the stage verbs, and
 * each stage's dock. The Returned dock resolves a tag on the SERVER (`lookupDeprepScan`) and de-preps
 * exactly ONE unit per scan: a bulk bin asks for the count (D8), an accessory tag goes through the
 * unit-level DEPREP, a kit goes whole.
 */
export function useJobStages(deps: {
  projectId: string; stage: JobStageKey; dockMode: string; lineItems: LineItem[];
  items: ReturnType<typeof useJobItems>; cases: CaseSelection; gates: JobGates; move: ReturnType<typeof useMoveToCase>;
  mutations: StageMutations; stageActions: StageActions; deploy: DeployGate; scanFeedback: Feedback;
  captureDeployScan: (raw: string) => void; captureReturnScan: (raw: string) => void;
  onReportIssue: (li: LineItem) => void; onReturn: (keys: string[]) => void;
  clearContainer: (label: string) => void;
  prep: PrepActions;
  /** Find text and the `n need you` set (`warehouse-job-needs`), shared by every stage's sections. */
  filter: { query: string; onlyIds?: ReadonlySet<string> };
  /** Derived server facts + the verbs built over them (`use-row-verbs`). */
  extras: RowExtras;
}) {
  const { projectId, stage, dockMode, lineItems, items, cases, gates, move, mutations, stageActions, deploy, scanFeedback, filter } = deps;
  const { containerLabelById } = cases;
  const caseWrites = usePackingCaseWrites(projectId);
  const containerPacked = new Map(cases.realContainers.map((c) => [c.id, c.unitCount]));
  const containerKind = new Map(cases.realContainers.flatMap((c) => (c.typeLabel ? [[c.id, c.typeLabel] as const] : [])));
  const verifyCtx = {
    verified: gates.verifiedKitItems,
    toggle: (id: string) => gates.setVerifiedKitItems((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; }),
  };
  // Verify circles (kit members / accessories) belong to the stages that still gate a move forward.
  const ctxFor = (s: Stage): JobRowsCtx => {
    const verify = s === "prepped" || s === "out" ? verifyCtx : undefined;
    return {
      stage: s, containerLabelById, categoryOf: () => "", ...(verify ? { verify } : {}),
      facts: deps.extras.facts, formatDay: deps.extras.formatDay, parentOf: (id) => lineItems.find((l) => l.id === id),
      query: filter.query, onlyIds: filter.onlyIds, containerPacked, containerKind,
      // A unit chip scans that tag through the stage's own scan (lazily: both are declared below).
      ...(s === "returned" ? { onScanUnit: (tag: string) => void returnedScan.scan(tag) } : s === "deprepped" ? {} : { onScanUnit: (tag: string) => void movingScan(tag) }),
      menus: rowMenus({
        lineItems, stage: s, stageActions, prep: deps.prep, move, onReportIssue: deps.onReportIssue, verify, verbs: deps.extras.verbs, onReceive: deps.onReturn,
        activeCaseLabel: cases.activeContainerId ? containerLabelById.get(cases.activeContainerId) : undefined,
      }),
    };
  };
  const sections: Record<Stage, JobSection[]> = {
    prepped: buildJobSections(items.equipmentItems, ctxFor("prepped")),
    out: buildJobSections(items.equipmentItems, ctxFor("out")),
    returned: buildJobSections(items.equipmentItems, ctxFor("returned")),
    deprepped: buildJobSections(items.equipmentItems, ctxFor("deprepped")),
  };
  const selection: Record<Stage, RowSelection> = {
    prepped: useRowSelection(jobRowIds(sections.prepped)),
    out: useRowSelection(jobRowIds(sections.out)),
    returned: useRowSelection(jobRowIds(sections.returned)),
    deprepped: useRowSelection(jobRowIds(sections.deprepped)),
  };
  const keysOf = (s: Stage) => keysForRowIds(lineItems, selection[s].selected, s);
  const done = (s: Stage, fn: () => void) => () => { fn(); selection[s].clear(); };
  const [binCount, setBinCount] = useState<{ lineItemId: string; name: string; remaining: number } | null>(null);

  // The persistent verbs (J10): with nothing ticked the stage's forward verb acts on EVERY line (`Deploy all`; the
  // count is the stage strip's, which counts lines, so the verb does not print a second, row-based number),
  // through the same handlers and gates; ticked rows narrow it (`Deploy 3`). Sideways moves need a selection.
  const topLevelIds = (s: Stage) => sections[s].flatMap((x) => x.rows).filter((r) => r.selectable !== false).map((r) => r.id);
  const scopeOf = (s: Stage) => {
    const ticked = selection[s].count > 0;
    const ids = ticked ? [...selection[s].selected] : topLevelIds(s);
    return { n: ticked ? selection[s].count : ids.length, ids, keys: () => keysForRowIds(lineItems, ids, s), none: ids.length === 0 };
  };
  const forward = (s: Stage, word: string) => { const sc = scopeOf(s); return { label: selection[s].count > 0 ? `${word} ${sc.n}` : `${word} all`, disabled: sc.none, sc }; };
  const noneTicked = (s: Stage) => selection[s].count === 0;

  const returnedActions: StageAction[] = [
    (() => { const f = forward("returned", "De-prep"); return { key: "deprep", label: f.label, disabled: f.disabled, primary: true, loading: mutations.deprepMutation.isPending, run: done("returned", () => stageActions.handleDeprep(new Set(f.sc.keys()))) } satisfies StageAction; })(),
    { key: "to-out", label: "Move to Out", when: "ticked", loading: mutations.unreturnMutation.isPending || mutations.unreturnKitsMutation.isPending, run: done("returned", () => stageActions.handleUnreturn(new Set(keysOf("returned")))) },
    { key: "move", label: "Move to case…", when: "ticked", run: () => { move.setSelectedDeprep(new Set(keysOf("returned"))); move.setMoveDialogFor("deprep"); } },
  ];
  const depreppedActions: StageAction[] = [
    { key: "to-returned", label: "Move to Returned", when: "ticked", primary: true, loading: mutations.undeprepMutation.isPending, run: done("deprepped", () => stageActions.handleUndeprep(keysOf("deprepped"))) },
  ];
  const preppedActions: StageAction[] = [
    (() => { const f = forward("prepped", "Deploy"); return { key: "deploy", label: f.label, disabled: f.disabled, primary: true, loading: mutations.checkOutMutation.isPending, run: done("prepped", () => void deploy.handleCheckOutSelected(f.sc.keys())) } satisfies StageAction; })(),
    { key: "move", label: "Move to…", disabled: noneTicked("prepped"), run: () => { move.setSelectedOut(new Set(keysOf("prepped"))); move.setMoveDialogFor("deploy"); } },
    { key: "to-pick", label: "Move to Pick", disabled: noneTicked("prepped"), loading: mutations.deprepMutation.isPending, run: done("prepped", () => stageActions.handleDeprep(new Set(keysOf("prepped")))) },
  ];
  const outActions: StageAction[] = [
    (() => { const f = forward("out", "Receive"); return { key: "receive", label: f.label, disabled: f.disabled, primary: true, loading: mutations.checkInMutation.isPending, run: () => deps.onReturn(f.sc.keys()) } satisfies StageAction; })(),
    { key: "to-prepped", label: "Move to Prepped", when: "ticked", loading: mutations.undeployMutation.isPending || mutations.undeployKitsMutation.isPending, run: done("out", () => stageActions.handleUndeploy(new Set(keysOf("out")))) },
    { key: "move", label: "Move to case…", when: "ticked", run: () => { move.setSelectedIn(new Set(keysOf("out"))); move.setMoveDialogFor("return"); } },
    ...(selection.out.count === 1 ? [{ key: "report", label: "Report issue", when: "ticked" as const, run: () => { const li = lineItems.find((l) => selection.out.selected.has(l.id)); if (li) deps.onReportIssue(li); } } satisfies StageAction] : []),
  ];
  /** A Prepped case head's ⋯ (J18): the builder over the existing deploy / seal / label / unpack / remove writes. Loose has none. */
  const preppedCaseMenu = (s: JobSection): ActionMenuSpec | undefined => {
    const c = cases.realContainers.find((x) => x.id === s.key);
    if (s.key === "loose" || !c) return undefined;
    const ref = { id: c.id, label: c.label };
    return buildWarehouseCaseActions(
      { label: c.label, sealed: c.sealedAt != null, active: cases.activeContainerId === c.id },
      {
        onDeploy: () => deploy.handleDeployContainer(items.deployContainerGroups.find((g) => g.container === s.section.title)?.entries ?? []),
        onSeal: () => void caseWrites.seal(ref),
        onUnseal: () => void caseWrites.unseal(ref),
        onMakeActive: () => cases.handleSelectContainer(c.id),
        onPrintLabel: () => caseWrites.printLabel(ref),
        onUnpack: () => deps.clearContainer(s.section.title),
        onRemove: () => void caseWrites.remove({ ...ref, kind: c.kind }),
      },
    );
  };
  /** `Sealed` / `Packing` and `Active` words on a Prepped case head (J18). */
  const preppedCaseFlags = (s: JobSection): RowFlag[] => {
    const c = cases.realContainers.find((x) => x.id === s.key);
    if (!c) return [];
    return [
      c.sealedAt != null ? { label: "Sealed", tone: "success" } : { label: "Packing", tone: "warning" },
      ...(cases.activeContainerId === c.id ? [{ label: "Active", tone: "info" as const }] : []),
    ];
  };
  /** Drop on a case head / Loose (J19): the dialog's own move write, resolved for Prepped. */
  const preppedDnd: JobTableDnd = { onDrop: (ids, to) => void move.dropOnCase(new Set(keysForRowIds(lineItems, ids, "prepped")), to).then(() => selection.prepped.clear()) };

  // De-prep by scan: validated on the server, never against a client list.
  const stash = useState<Stash>(() => new Map())[0];
  const runPlan = (r: DeprepScanResult | undefined): ScanActOutcome => {
    if (!r) return { text: "Asset not found", tone: "warning" };
    const plan = planDeprepScan(r);
    if (plan.kind === "keys") stageActions.handleDeprep(new Set(plan.keys), plan.assetId);
    else if (plan.kind === "accessoryUnit") stageActions.stageAccessories([plan.unitId], "DEPREP");
    else if (plan.kind === "askCount") setBinCount({ lineItemId: plan.lineItemId, name: plan.name, remaining: plan.remaining });
    return plan.kind === "refuse" ? { text: plan.text, tone: plan.tone } : { text: plan.text, ...(plan.kind === "askCount" ? { tone: "neutral" as const } : {}) };
  };
  const confirmBinCount = (count: number) => {
    if (!binCount) return;
    stageActions.handleDeprep(new Set(bulkDeprepKeys(binCount.lineItemId, count)));
    setBinCount(null);
  };
  const returnedScan = useWarehouseScan({
    stage: "returned",
    mode: dockMode === "check" ? "check" : "prep",
    lookup: async (raw) => toLookup(await lookupDeprepScan(projectId, raw), stash),
    context: () => ({ containersByTag: new Map() }),
    setCase: () => {},
    verifyKitMember: () => {},
    actKit: async (p) => runPlan(stash.get(stashKey(p.lineItemId, null))),
    act: async (p) => runPlan(stash.get(stashKey(p.lineItemId, p.assetId))),
    borrow: async (p) => ({ text: `${p.name}: not a pick-stage scan`, tone: "warning" }),
    describe: (p) => ({ text: `${p.name}: back from the job (check only, nothing de-prepped)`, tone: "neutral" }),
    addAndAct: async (o) => ({ text: `${o.name} is not on this job`, tone: "warning" }),
    isOffline,
    play: (kind) => scanFeedback.play(kind),
  });

  /** Prepped / Out dock: a write goes through the durable intake; check mode only looks the tag up. */
  const movingScan = async (raw: string) => {
    if (dockMode !== "check") { if (stage === "prepped") deps.captureDeployScan(raw); else deps.captureReturnScan(raw); return; }
    try {
      const r = (await lookupAssetForScan(projectId, raw.trim(), stage === "out" ? "checkin" : "checkout")) as ScanLookup;
      toast.info("found" in r && r.found ? `${raw.trim()}: on this job (check only, nothing changed)` : `${raw.trim()} is not on this job`);
    } catch (e) { showError(e); }
  };

  return { sections, selection, preppedActions, outActions, returnedActions, depreppedActions, preppedCaseMenu, preppedCaseFlags, preppedDnd, returnedScan, movingScan, binCount, setBinCount, confirmBinCount };
}
