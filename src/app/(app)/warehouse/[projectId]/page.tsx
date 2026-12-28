"use client";
// use-client: live Convex data via client subscription (useQuery) (R-8.1.1)
import { use, useState, useEffect, useRef, useCallback, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useConvexAuth } from "convex/react";
import { OUT_LABEL } from "@/lib/vocabulary";
import { useNativeWarehouseProject } from "@/hooks/use-native-warehouse";
import { DetailHeader } from "@/components/ui/detail-header";
import { warehouseHeaderProps } from "@/lib/warehouse-job-header";
import { prepSelectionInfo } from "@/lib/warehouse-job-keys";
import { useLabelIndex, openLabel } from "@/components/documents/label-submenu";
import { labelActionItems } from "@/lib/warehouse-label-items";
import { useFormatters } from "@/components/providers/format-provider";
import { projectScheduleRows } from "@/lib/project-context";
import { useCanDo, useCurrentRole } from "@/lib/use-permissions";
import { intakeToStripEntries } from "@/lib/durable-scan-strip";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { useWarehouseWrites } from "@/hooks/use-warehouse-writes";
import { useWarehouseOverbooked } from "@/hooks/use-warehouse-overbooked";
import { useScanFeedback } from "@/hooks/use-scan-feedback";
import type { SaleItemToPrep } from "@/lib/warehouse-detail-reconstruct";
import type { ActionItem } from "@/lib/primitives/types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { RequirePermission } from "@/components/auth/require-permission";
import { FadeIn } from "@/components/ui/motion";
import { StageCard, CHECK_ONLY_MODE, stageFromParams, type JobStageKey } from "@/components/warehouse/job/stage-card";
import { JobCard } from "@/components/warehouse/job/job-card";
import { PickStage } from "@/components/warehouse/job/pick-stage";
import { MovingStage } from "@/components/warehouse/job/moving-stage";
import { JobToolbar } from "@/components/warehouse/job/job-toolbar";
import { PackIntoContext } from "@/components/warehouse/job/case-chips";
import { JobFooter } from "@/components/warehouse/job/job-footer";
import { jobFooterText } from "@/lib/warehouse-job-footer";
import { truckLine } from "@/lib/warehouse-job-header";
import { useRowVerbs } from "@/components/warehouse/job/use-row-verbs";
import { needsYouIds } from "@/lib/warehouse-job-needs";
import { CheckFlowSheet } from "@/components/warehouse/job/check-flow-sheet";
import { GateHost } from "@/components/warehouse/job/gate-host";
import { useLeaveScope } from "@/components/warehouse/job/use-leave-scope";
import { useScanRunSettings } from "@/components/warehouse/job/use-scan-run-settings";
import { AddInternalDialog } from "@/components/warehouse/job/add-internal-dialog";
import { useAddInternal, useRemoveInternal } from "@/components/warehouse/job/use-add-internal";
import { AssetPickerDialog } from "@/components/warehouse/job/asset-picker-dialog";
import { ReturnCheckDialog, type ReturnCheckResult } from "@/components/warehouse/job/return-check-dialog";
import { BinCountDialog } from "@/components/warehouse/job/bin-count-dialog";
import { returnSplitTarget } from "@/lib/warehouse-return-split";
import { useStageMutations } from "@/components/warehouse/job/use-stage-mutations";
import { useCheckQueue } from "@/components/warehouse/job/use-check-queue";
import { useCaseSelection } from "@/components/warehouse/job/use-case-selection";
import { useJobGates } from "@/components/warehouse/job/use-job-gates";
import { useMoveToCase } from "@/components/warehouse/job/use-move-to-case";
import { useStageActions } from "@/components/warehouse/job/use-stage-actions";
import { stageInUrl, useOpeningStage } from "@/components/warehouse/job/use-opening-stage";
import { useAssetPicker } from "@/components/warehouse/job/use-asset-picker";
import { usePrepActions } from "@/components/warehouse/job/use-prep-actions";
import { useDeployGate } from "@/components/warehouse/job/use-deploy-gate";
import { useDurableScans } from "@/components/warehouse/job/use-durable-scans";
import { useScanPrep } from "@/components/warehouse/job/use-scan-prep";
import { useJobItems } from "@/components/warehouse/job/use-job-items";
import { useJobStages } from "@/components/warehouse/job/use-job-stages";
import { usePickStage } from "@/components/warehouse/job/use-pick-stage";
import { useSmartScanner } from "@/components/warehouse/job/smart-scan/use-smart-scanner";
import { usePickExtras } from "@/components/warehouse/job/use-pick-extras";
import { modelDisplayName, type LineItem } from "@/components/warehouse/warehouse-types";
import { stageQuantity, type JobStage } from "@/lib/warehouse-job-rows";
import { relocateAccessories } from "@/components/warehouse/relocate-accessories";
import { ReportIssueDialog } from "@/components/warehouse/report-issue-dialog";
import { PullSheetDialog } from "@/components/warehouse/pull-sheet-dialog";
import { useJobDocs } from "@/components/warehouse/job/use-job-docs";
import { useScanPrompts } from "@/components/warehouse/job/use-scan-prompts";
import { useCaseScan } from "@/components/warehouse/job/use-case-scan";
import { useNewCaseByScan } from "@/components/warehouse/job/use-new-case-by-scan";
import { ScanPromptHost } from "@/components/warehouse/job/scan-prompt-host";
import { RepackRunBar, ReturnRunBar, ScanRunBar } from "@/components/warehouse/job/smart-scan/scan-run-bar";
import { useRepack } from "@/components/warehouse/job/use-repack";
import { pauseWords } from "@/lib/scan-prompt-queue";
import { CloseOutTab } from "@/components/warehouse/close-out-tab";
import { NewContainerSheet } from "@/components/warehouse/new-container-sheet";
import { MoveToContainerDialog } from "@/components/warehouse/move-to-container-dialog";

const statusLabels: Record<string, string> = {
  ENQUIRY: "Enquiry", QUOTING: "Quoting", QUOTED: "Quoted", CONFIRMED: "Confirmed", PREPPING: "Prepping",
  CHECKED_OUT: OUT_LABEL, ON_SITE: "On site", RETURNED: "Returned", COMPLETED: "Completed", INVOICED: "Invoiced", CANCELLED: "Cancelled",
};

/** The legacy tab each stage still renders (strangler; the stage strip replaced the tab list). */
const TAB_FOR_STAGE: Record<JobStageKey, string> = {
  pick: "pick-prep", prepped: "check-out", out: "check-in", returned: "deprep", deprepped: "deprepped", closeout: "close-out",
};

export default function WarehouseProjectPageWrapper({ params }: { params: Promise<{ projectId: string }> }) {
  return (
    <Suspense>
      <WarehouseProjectPage params={params} />
    </Suspense>
  );
}

function WarehouseProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const searchParams = useSearchParams();
  const router = useRouter();
  const { formatDateDayMonth } = useFormatters();
  const formatDay = useCallback((ms: number) => formatDateDayMonth(new Date(ms)), [formatDateDayMonth]);
  // The job's stage (spec §9.2): `?stage=` wins, the old `?tab=` deep links alias onto it.
  const [stage, setStageState] = useState<JobStageKey>(() => stageFromParams(searchParams));
  const setStage = useCallback((next: JobStageKey) => {
    setStageState(next);
    const url = new URL(window.location.href);
    url.searchParams.delete("tab");
    url.searchParams.set("stage", next);
    window.history.replaceState(null, "", url);
  }, []);
  const [dockMode, setDockMode] = useState("prep");
  const scanInputRef = useRef<HTMLInputElement>(null);
  const deployScanInputRef = useRef<HTMLInputElement>(null);
  const returnScanInputRef = useRef<HTMLInputElement>(null);
  // What Return / the dock's received scans are saved as (the durable payload's condition + notes).
  const [returnCheck, setReturnCheck] = useState<ReturnCheckResult>({ condition: "GOOD", notes: "" });
  const [returnDialog, setReturnDialog] = useState<{ keys: string[] } | "scan" | null>(null);
  const [reportIssueTarget, setReportIssueTarget] = useState<LineItem | null>(null);
  const { data: activeOrg } = useActiveOrganization();
  const { data: scanSession } = useSession();
  const orgId = activeOrg?.id;
  // The run's remembered chips (§6b): check timing and Accessories (what a pick scan packs and what the deploy gate
  // pre-decides), per user; the accessory default per org.
  const runSettings = useScanRunSettings(orgId);
  const accessoryChoice = runSettings.accessoryChoice;
  const accessoriesControl = {
    choice: accessoryChoice, onChoose: runSettings.setAccessoryChoice,
    office: { choice: runSettings.officeDefault, onUse: runSettings.ownAccessoryChoice ? runSettings.useOfficeDefault : undefined },
  };
  const { isAuthenticated: authed } = useConvexAuth();
  const canUndoPrep = useCanDo("warehouse", "check_out"); // de-prep (the reverse of a prep) needs check_out
  const { role: currentRole } = useCurrentRole();
  const isManagerTier = currentRole === "owner" || currentRole === "admin" || currentRole === "manager";
  const scanFeedback = useScanFeedback();
  const warehouseWrites = useWarehouseWrites();

  // ONE live `warehouseDetail.bundle` subscription reconstructs the whole warehouse shape client-side.
  const native = useNativeWarehouseProject(projectId, orgId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const project = native.data as any;
  const lineItems = project ? (project.lineItems || []) as unknown as LineItem[] : [];
  const saleItemsToPrep = project ? (project.saleItemsToPrep || []) as SaleItemToPrep[] : [];
  // Accessory units packed into a different case than their parent are lifted into their own lines so every stage sees them.
  const placed = relocateAccessories(lineItems);

  const move = useMoveToCase(placed);
  const cases = useCaseSelection({ projectId, orgId, authed, lineItems, warehouseWrites });
  const gates = useJobGates(lineItems, `${orgId}|${projectId}|${scanSession?.user.id}|${project?.liveVersionId}`);
  const mutations = useStageMutations({ projectId, lineItems, warehouseWrites, invalidate: move.invalidate });
  const checkFlow = useCheckQueue({
    projectId, lineItems, selectedContainer: cases.selectedContainer, activeContainerId: cases.activeContainerId,
    kitCheckInMutation: mutations.kitCheckInMutation, checkInMutation: mutations.checkInMutation,
    clearAccessoryVerification: gates.clearAccessoryVerification, invalidate: move.invalidate, closeKitConfirm: gates.closeKitConfirm,
    hasKitConfirmBacklog: () => gates.kitConfirmBacklogRef.current.length > 0,
    setReturnNotes: (notes) => setReturnCheck((c) => ({ ...c, notes })),
    scanInputRef, deployScanInputRef, returnScanInputRef,
  });
  const stageActions = useStageActions({
    projectId, lineItems, placed, warehouseWrites, mutations, checkFlow, verifiedKitItems: gates.verifiedKitItems, setKitConfirm: gates.setKitConfirm, clear: move.clear,
  });
  const picker = useAssetPicker({
    projectId, lineItems, cases, checkFlow, clearAccessoryVerification: gates.clearAccessoryVerification, invalidate: move.invalidate, scanFeedback,
  });
  const prep = usePrepActions({ projectId, lineItems, cases, gates, checkFlow, picker, invalidate: move.invalidate });
  const durableRef = useRef<ReturnType<typeof useDurableScans>["durable"] | null>(null);
  const deploy = useDeployGate({
    projectId, lineItems, gates, mutations, warehouseWrites, stageActions, isManagerTier,
    packAccessories: prep.handlePrepAccessoriesOnly, durableRef, setSelectedOut: move.setSelectedOut, accessoryChoice,
  });
  const leaveScope = useLeaveScope(lineItems);
  const { durable, captureDeployScan, captureReturnScan, capturePrepScan } = useDurableScans({
    orgId, userId: scanSession?.user.id, projectId, versionId: project?.liveVersionId || "", lineItems, gates, scanFeedback,
    openAccessoryGateIfNeeded: deploy.openAccessoryGateIfNeeded, returnCheck,
  });
  useEffect(() => { durableRef.current = durable; });
  // The page's ONE prompt queue: every question a scan raises waits here (a dialog, or a card in the scanner's panel).
  const prompts = useScanPrompts();
  // Prepped re-pack: its own switch (the run bar's Scans chip), never the To pick case.
  const repack = useRepack({ stage, lineItems, cases, prompts, checkOnly: dockMode === CHECK_ONLY_MODE, play: (kind) => scanFeedback.play(kind) });
  const caseScan = useCaseScan(cases, prompts, repack.setTarget);
  const newCase = useNewCaseByScan(projectId, cases, (id) => void caseScan.setCaseByScan(id));
  const removeInternal = useRemoveInternal(move.invalidate);
  const scanPrep = useScanPrep({
    projectId, lineItems, cases, checkFlow, warehouseWrites, scanFeedback, canUndoPrep, invalidate: move.invalidate,
    clearAccessoryVerification: gates.clearAccessoryVerification, scanInputRef, prompts, accessoryChoice,
    checkTiming: { mode: runSettings.checkMode, onChange: runSettings.setCheckMode },
    removeInternalLine: removeInternal.canRemove ? removeInternal.removeLine : undefined,
  });
  const addInternal = useAddInternal(projectId, move.invalidate);
  const overbookedMap = useWarehouseOverbooked(orgId, projectId, lineItems);
  const extras = usePickExtras(projectId, warehouseWrites);
  const items = useJobItems(placed, cases.containerLabelById);
  const stageCounts = { pick: items.pickPrepItems.length, prepped: items.preppedItems.length, out: items.checkedOutItems.length, returned: items.returnedItems.length, deprepped: items.deprepedItems.length };
  // A link with no stage opens on the first stage holding lines: an out job opens on Out, never an empty To pick.
  useOpeningStage(stageInUrl(searchParams), native.isLoading || !project ? null : stageCounts, setStageState);
  // `n need you` + Find (J14): ONE filter pair feeds every stage's sections.
  const [find, setFind] = useState("");
  const [onlyNeeds, setOnlyNeeds] = useState(false);
  // Derived row facts (shelf, PO due, failed checks, skipped accessories) + the verbs / overlays built over them.
  const rowVerbs = useRowVerbs(orgId, projectId, formatDay);
  const needsIds = needsYouIds(items.equipmentItems, new Map(Object.entries(overbookedMap).map(([id, o]) => [id, o.overBy])), rowVerbs.extras.facts);
  const filter = { query: find, onlyIds: onlyNeeds ? needsIds : undefined };
  const pick = usePickStage({
    projectId, dockMode, lineItems, equipmentItems: items.equipmentItems, overbookedMap, cases, gates, checkFlow, prep, scanPrep, stageActions,
    scanFeedback, invalidate: move.invalidate, move, onReportIssue: setReportIssueTarget, filter, extras: rowVerbs.extras, capturePrepScan,
    setCase: caseScan.setCaseByScan,
  });
  const stages = useJobStages({
    projectId, stage, dockMode, lineItems, items, cases, gates, move, mutations, stageActions, deploy, scanFeedback,
    captureDeployScan, captureReturnScan, onReportIssue: setReportIssueTarget, onReturn: (keys) => setReturnDialog({ keys }),
    clearContainer: (label) => mutations.clearContainerMutation.mutate(label), prep, filter, extras: rowVerbs.extras,
  });
  const caseChips = cases.realContainers.map((c) => ({ id: c.id, label: c.label, packed: c.unitCount, sealed: c.sealedAt != null }));
  // The phone row sheet's `Pack into` chips read the SAME choice the toolbar sets (To pick and Prepped only).
  const packInto = stage === "pick" || stage === "prepped"
    ? { cases: caseChips, choice: cases.activeContainerId, onChoose: (next: Parameters<typeof cases.handleSelectContainer>[0]) => cases.handleSelectContainer(next), onNew: () => cases.setNewContainerSheetOpen(true) }
    : null;
  const toolbar = (
    <JobToolbar
      stage={stage}
      cases={caseChips}
      choice={cases.activeContainerId}
      onChoose={(next) => cases.handleSelectContainer(next)}
      onNewCase={() => cases.setNewContainerSheetOpen(true)}
      needs={{ count: needsIds.size, on: onlyNeeds, toggle: () => setOnlyNeeds((v) => !v) }}
      find={{ value: find, onChange: setFind }}
      checks={{ mode: scanPrep.scanCheckMode, onModeChange: scanPrep.setScanCheckMode, pending: scanPrep.scanBatch.length, onRun: scanPrep.finishScanBatch }}
    />
  );
  // The scanner's check run: `Back to scanning` hands what is still to check back to the held list.
  const checkBack = checkFlow.handBackable() ? () => { const back = checkFlow.handBack(); if (back) scanPrep.holdBack(back); } : undefined;
  const checkForm = (inline: boolean) => (
    <CheckFlowSheet
      flow={checkFlow} projectId={projectId} orgId={orgId} selectedContainer={cases.selectedContainer}
      activeContainerId={cases.activeContainerId} invalidate={move.invalidate} inline={inline} onBack={inline ? checkBack : undefined}
    />
  );
  const durableStrip = intakeToStripEntries(durable.entries.filter((e) => e.operation !== "prep"), durable.retry, { error: durable.error, unsaved: durable.unsaved ? { raw: durable.unsaved } : null }, durable.discard);
  // To pick: offline Pick scans saved on this phone (op `prep`) sit above the live pipeline's own entries.
  const pickStrip = [...intakeToStripEntries(durable.entries.filter((e) => e.operation === "prep"), durable.retry, {}, durable.discard), ...pick.scan.entries];
  const stageEntries = stage === "pick" ? pickStrip : stage === "returned" ? stages.returnedScan.entries : repack.on ? repack.entries : durableStrip;
  // The deploy-side questions: dialogs with the camera closed, cards in its panel with it open.
  const gateHost = (variant: "dialog" | "card") => (
    <GateHost
      variant={variant} gates={gates} deploy={deploy} leaveScope={leaveScope} accessoryChoice={accessoryChoice} durable={durable}
      kit={{ projectId, lineItems, mutations, checkFlow, check: returnCheck, invalidate: move.invalidate }}
    />
  );
  const binCount = (variant: "dialog" | "card") => stages.binCount && (
    <BinCountDialog variant={variant} name={stages.binCount.name} remaining={stages.binCount.remaining} onConfirm={stages.confirmBinCount} onCancel={() => stages.setBinCount(null)} />
  );
  // The smart scanner: the camera's live panel over the SAME scan path the dock uses (FEATUREDOCS/12).
  const smart = useSmartScanner({
    orgId, projectId, projectNumber: project?.projectNumber ? String(project.projectNumber).replace(/^#/, "") : null,
    projectName: project?.name ?? null, stage, entries: stageEntries, saved: durable.entries, setStage,
    scan: (raw) => void (stage === "pick" ? pick.scan.scan(raw) : stage === "returned" ? stages.returnedScan.scan(raw) : repack.on ? repack.scan(raw) : stages.movingScan(raw)),
    // The run bar's Case chip is the toolbar's own choice (To pick); a sealed case asks first, as a scan of it does.
    runBar: stage === "pick"
      ? (
        <ScanRunBar
          cases={caseChips} choice={cases.activeContainerId} newCase={newCase}
          onChoose={(next) => (next ? void caseScan.setCaseByScan(next) : cases.handleSelectContainer(next))}
          accessories={accessoriesControl}
          checks={{
            mode: scanPrep.scanCheckMode, onMode: scanPrep.setScanCheckMode, toCheck: scanPrep.toCheck, held: scanPrep.scanBatch.length,
            running: checkFlow.running, onRun: scanPrep.finishScanBatch,
            checkOnly: { on: dockMode === CHECK_ONLY_MODE, toggle: () => setDockMode((m) => (m === CHECK_ONLY_MODE ? "prep" : CHECK_ONLY_MODE)) },
          }}
        />
      )
      : stage === "out" ? <ReturnRunBar control={{ value: returnCheck, onChange: setReturnCheck }} />
      : stage === "prepped" ? <RepackRunBar cases={caseChips} on={repack.on} target={repack.target} onChoose={repack.choose} accessories={accessoriesControl} /> : undefined,
    repacking: repack.on,
    // The Prepped stage's own `Deploy all` (accessory gate included): nothing new behind it.
    onDeployAll: () => stages.preppedActions.find((a) => a.key === "deploy")?.run(),
    tray: <>{checkForm(true)}{gateHost("card")}{binCount("card")}<ScanPromptHost variant="card" prompts={prompts} scanPrep={scanPrep} caseScan={caseScan} repack={repack} /></>,
    paused: pauseWords(prompts.paused, checkFlow.running ? (checkFlow.inRun ? "run" : "single") : null),
    onPausedRead: () => scanFeedback.play("info", { label: "Paused", outcome: "Answer the question to keep scanning" }),
    intercept: (raw) => stage === "pick" && newCase.takeTag(raw),
  });

  // --- Header (spec §5.9): the page computes the strings, warehouseHeaderProps shapes them ---
  // Only the job's start is fed (when gear leaves): there is no truck or packer source on the project summary.
  const jobStart = project ? projectScheduleRows(project)[0] : undefined;
  const jobDocs = useJobDocs({ orgId, projectId, status: project?.status, lineItems, initialDoc: searchParams.get("doc") });
  const baseHeader = warehouseHeaderProps({
    openPullSheet: jobDocs.openPullSheet,
    overrides: jobDocs.overrides,
    loadsOut: jobStart?.date ? `${formatDateDayMonth(jobStart.date)}${jobStart.time ? ` ${jobStart.time}` : ""}` : undefined,
    truck: truckLine(rowVerbs.extras.facts.truckLine, formatDay),
    packing: rowVerbs.extras.facts.packerName ? [rowVerbs.extras.facts.packerName] : undefined,
    name: project?.name ?? "",
    status: project?.status ?? "",
    statusLabel: statusLabels[project?.status] || project?.status || "",
    openDocument: (type) => window.open(`/api/documents/${projectId}?type=${type}`, "_blank"),
    hasContainers: cases.realContainers.length > 0,
    onViewProject: () => router.push(`/projects/${projectId}`),
    onOpenEquipment: () => router.push(`/projects/${projectId}?tab=equipment`),
    needs: { on: onlyNeeds, toggle: () => setOnlyNeeds((v) => !v) },
    checkOnly: stage === "pick" || stage === "prepped" || stage === "out" || stage === "returned"
      ? { on: dockMode === CHECK_ONLY_MODE, toggle: () => setDockMode((m) => (m === CHECK_ONLY_MODE ? "prep" : CHECK_ONLY_MODE)) }
      : undefined,
    number: project?.projectNumber ? `#${String(project.projectNumber).replace(/^#/, "")}` : undefined,
    feedback: scanFeedback,
  });
  const kitLabelIndex = useLabelIndex(projectId, "kit-label", true);
  const itemLabelIndex = useLabelIndex(projectId, "item-label", true);
  const labelItems: ActionItem[] = labelActionItems({
    containers: cases.realContainers,
    kit: kitLabelIndex.status === "ready" ? kitLabelIndex.labels : null,
    item: itemLabelIndex.status === "ready" ? itemLabelIndex.labels : null,
    open: (type, id) => openLabel(projectId, type, id),
  });
  const headerProps = { ...baseHeader, documents: { items: [...(baseHeader.documents?.items ?? []), ...labelItems] } };

  if (native.isLoading) {
    return (
      <RequirePermission resource="warehouse" action="read">
        <div className="space-y-6" aria-busy="true">
          <Skeleton className="h-12 w-72 rounded-[var(--r)]" />
          <Skeleton className="h-10 w-full max-w-md rounded-[var(--r)]" />
          <Skeleton className="h-64 rounded-[var(--r-lg)]" />
        </div>
      </RequirePermission>
    );
  }
  if (!project) {
    return (
      <RequirePermission resource="warehouse" action="read">
        <div className="rounded-[var(--r)] border-l-[3px] border-l-t-out bg-card p-4 ring-1 ring-line">
          <p className="text-ui-text font-medium text-ink">Job not found</p>
          <p className="text-caption text-muted mt-0.5">It may have been removed, or you don&apos;t have access to it.</p>
          <Button variant="line" size="sm" className="mt-3" asChild>
            <Link href="/warehouse"><ArrowLeft className="mr-2 h-4 w-4" />Back to warehouse</Link>
          </Button>
        </div>
      </RequirePermission>
    );
  }

  const { sections, selection } = stages;
  const emptyFor = {
    returned: { title: "Nothing in Returned", description: "Receive gear from Out first." },
    deprepped: { title: "Nothing in De-prepped", description: "De-prep gear from Returned first." },
    prepped: { title: "Nothing in Prepped", description: "Pick and prep items first." },
    out: { title: `Nothing in ${OUT_LABEL}`, description: "Deploy prepped gear first." },
  };
  // The progress bar weighs UNITS (a 20-unit line is 20), the strip words keep counting lines.
  const unitsIn = (list: LineItem[], s: JobStage) => list.reduce((n, li) => n + stageQuantity(li, s), 0);
  const unitCounts = {
    pick: unitsIn(items.pickPrepItems, "pick"), prepped: unitsIn(items.preppedItems, "prepped"), out: unitsIn(items.checkedOutItems, "out"),
    returned: unitsIn(items.returnedItems, "returned"), deprepped: unitsIn(items.deprepedItems, "deprepped"),
  };
  return (
    <RequirePermission resource="warehouse" action="read">
    <PackIntoContext.Provider value={packInto}>
    <FadeIn>
    <div className="space-y-6">
      <DetailHeader {...headerProps} />

      <JobCard>
      <StageCard
        stage={stage}
        counts={stageCounts}
        unitCounts={unitCounts}
        onStageChange={setStage}
        onScan={smart.onScan}
        cameraPanel={smart.panel}
        onCameraOpenChange={smart.onCameraOpenChange}
        mode={dockMode}
        onModeChange={setDockMode}
        entries={stageEntries}
        showDock={stage === "pick" || stage === "prepped" || stage === "out" || stage === "returned"}
        disabledScan={(stage === "prepped" || stage === "out") && durable.busy}
      />
      {smart.shellPanel}
      {stage === "returned" && <MovingStage sections={sections.returned} selection={selection.returned} actions={stages.returnedActions} empty={emptyFor.returned} toolbar={toolbar} />}
      {stage === "deprepped" && <MovingStage sections={sections.deprepped} selection={selection.deprepped} actions={stages.depreppedActions} empty={emptyFor.deprepped} toolbar={toolbar} />}
      {stage === "prepped" && (
        <MovingStage
          sections={sections.prepped} selection={selection.prepped} actions={stages.preppedActions} empty={emptyFor.prepped} toolbar={toolbar}
          sectionMenu={stages.preppedCaseMenu} sectionFlags={stages.preppedCaseFlags} dnd={stages.preppedDnd}
          hint={{ desktop: "drag a line onto a case to move it", phone: "tick lines to deploy some, or deploy all" }}
        />
      )}
      {stage === "out" && (
        <MovingStage sections={sections.out} selection={selection.out} actions={stages.outActions} empty={emptyFor.out} toolbar={toolbar}>
          <p className="text-caption text-muted">
            Received scans save as <span className="font-medium text-ink">{returnCheck.condition.toLowerCase()}</span>.{" "}
            <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => setReturnDialog("scan")}>Change</button>
          </p>
        </MovingStage>
      )}
      {/* Strangler: the stage strip above drives the old tabs (no TabsList); close-out is the one that remains. */}
      <Tabs value={TAB_FOR_STAGE[stage]}>
        {stage === "pick" && (
          <PickStage
            sections={pick.sections}
            toolbar={toolbar}
            selection={pick.selection}
            prepInfo={prepSelectionInfo(lineItems, pick.selection.selected)}
            prepHandlers={pick.prepHandlers}
            saleItems={{ items: saleItemsToPrep, onTogglePicked: extras.handleToggleSalePicked, pendingIds: extras.pendingSalePickIds }}
            customUnits={{
              lines: items.pickPrepItems, overbookedMap, pendingLineIds: extras.pendingCustomUnitLineIds,
              onConvert: extras.handleConvertToCustomUnit, onConvertBack: extras.handleConvertBackToInventory,
            }}
            onAddInternal={addInternal.canAdd ? () => addInternal.setOpen(true) : undefined}
            batch={{ mode: scanPrep.scanCheckMode, onModeChange: scanPrep.setScanCheckMode, names: scanPrep.scanBatch.map((b) => b.assetName), onFinish: scanPrep.finishScanBatch, onClear: () => scanPrep.setScanBatch([]) }}
          />
        )}
        <NewContainerSheet
          open={cases.newContainerSheetOpen}
          onOpenChange={cases.setNewContainerSheetOpen}
          projectId={projectId}
          existingContainers={cases.realContainers.map((c) => ({ id: c.id, label: c.label }))}
          onCreated={cases.handleContainerCreated}
        />
        <MoveToContainerDialog
          open={move.moveDialogFor !== null}
          onOpenChange={(open) => !open && move.setMoveDialogFor(null)}
          unitCount={move.moveDialogUnitIds.length}
          containers={cases.realContainers}
          onConfirm={move.handleConfirmMove}
          pending={move.moveIsPending}
        />
        <TabsContent value="close-out">
          <CloseOutTab projectId={projectId} counts={stageCounts} onChanged={() => {}} />
        </TabsContent>
      </Tabs>
      {stage !== "closeout" && (
        <JobFooter
          text={jobFooterText(stageCounts, items.equipmentItems, rowVerbs.extras.facts.skippedTotal)}
          onPullSlip={() => window.open(`/api/documents/${projectId}?type=pull-slip`, "_blank")}
          onCaseLabels={cases.realContainers.length > 0 ? () => window.open(`/api/documents/${projectId}?type=container-label`, "_blank") : undefined}
        />
      )}
      </JobCard>

      {!smart.cameraOpen && gateHost("dialog")}
      {/* With the camera open the same question is a card in its panel (`smart.tray`), never a dialog over it. */}
      {!smart.cameraOpen && <ScanPromptHost variant="dialog" prompts={prompts} scanPrep={scanPrep} caseScan={caseScan} repack={repack} />}
      <AddInternalDialog
        open={addInternal.open} onOpenChange={addInternal.setOpen} categories={project.internalCategories ?? []}
        search={addInternal.search} pending={addInternal.pending} onSubmit={async (input) => { await addInternal.submit(input); }}
      />
      <AssetPickerDialog picker={picker} />
      {returnDialog && (
        <ReturnCheckDialog
          count={returnDialog === "scan" ? 0 : returnDialog.keys.length}
          scanDefault={returnDialog === "scan"}
          initial={returnCheck}
          split={returnDialog === "scan" ? null : returnSplitTarget(lineItems, returnDialog.keys)}
          onConfirmSplit={(counts, notes) => {
            const target = returnDialog !== "scan" && returnSplitTarget(lineItems, returnDialog.keys);
            if (target) { stageActions.handleReturnSplit(target, counts, notes); selection.out.clear(); }
            setReturnDialog(null);
          }}
          onCancel={() => setReturnDialog(null)}
          onConfirm={(check) => {
            setReturnCheck(check);
            if (returnDialog !== "scan") { stageActions.handleReturnSelected(returnDialog.keys, check); selection.out.clear(); }
            setReturnDialog(null);
          }}
        />
      )}
      {!smart.cameraOpen && binCount("dialog")}
      {/* With the camera open the check form is in its panel (`checkForm(true)` in the tray). */}
      {!smart.cameraOpen && checkForm(false)}
      <ReportIssueDialog
        open={reportIssueTarget !== null}
        onOpenChange={(open) => { if (!open) setReportIssueTarget(null); }}
        targetLabel={reportIssueTarget?.asset?.assetTag ?? reportIssueTarget?.bulkAsset?.assetTag ?? (reportIssueTarget ? modelDisplayName(reportIssueTarget) : "item")}
        projectId={projectId}
        lineItemId={reportIssueTarget?.id}
        assetId={reportIssueTarget?.assetId ?? undefined}
      />
      <PullSheetDialog projectIds={jobDocs.pullSheetIds} onClose={jobDocs.closePullSheet} />
      {rowVerbs.overlays}
    </div>
    </FadeIn>
    </PackIntoContext.Provider>
    </RequirePermission>
  );
}
