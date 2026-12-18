"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDateLong } from "@/lib/formatters";
import { ExternalLink, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ActionMenu } from "@/components/ui/action-menu";
import { BulkBar } from "@/components/ui/bulk-bar";
import { EmptyState } from "@/components/ui/empty-state";
import { ScanDock } from "@/components/ui/scan-dock";
import { ScanStrip, type ScanStripEntry } from "@/components/ui/scan-strip";
import { Skeleton } from "@/components/ui/skeleton";
import { HeadCount, ListSegments } from "@/components/ui/list-page-parts";
import { StageFilter } from "@/components/ui/stage-filter";
import { useNativeWarehouseList } from "@/hooks/use-native-warehouse";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStableNow } from "@/hooks/use-stable-now";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { buildFloorBulkActions, buildFloorJobActions, type FloorDocType } from "@/lib/row-actions/floor-job";
import { useCanDo } from "@/lib/use-permissions";
import { FLOOR_STAGE_LABELS, MODULE_NAMES } from "@/lib/vocabulary";
import {
  FLOOR_SCOPES, inScope, matchesFilters, matchesQuery, nextOutText, overdueDays, returningOutWord, type FloorJob, type FloorScope,
} from "@/lib/warehouse-floor";
import { FLOOR_STAGE_KEYS } from "../../../../convex/lib/warehouseStage";
import { FloorBoard, FloorPhoneList } from "./floor-board";
import { useFloorScan, type FloorScanEntry } from "./use-floor-scan";
import { useFloorUrl } from "./use-floor-url";
import { useFloorWrites } from "./use-floor-writes";
import { FLOOR_DOCK_MODES, ReturningMode } from "./returning-mode";
import { FloorFilters } from "./floor-filters";
import { PackerDialog } from "./packer-dialog";
import { PullSheetDialog } from "@/components/warehouse/pull-sheet-dialog";
import { useMemberRoster } from "@/hooks/use-member-roster";
import { useLiveScanPanel } from "@/components/scanner/use-live-scan-panel";
import { LiveScanList } from "@/components/scanner/live-scan-list";
import type { FloorUrlState } from "@/lib/warehouse-floor";
import { plural } from "@/lib/plural";

const SCOPE_LABELS: Record<FloorScope, string> = { today: "Today", week: "This week", mine: "Mine", all: "All" };

function stripEntry(e: FloorScanEntry, dismiss: (id: string) => void): ScanStripEntry {
  return {
    id: e.id,
    tone: e.tone,
    text: e.text,
    trailing: (
      <>
        {e.openHref ? <Button size="sm" variant="ghost" asChild><Link href={e.openHref}>Open</Link></Button> : null}
        <Button size="sm" variant="ghost" aria-label="Dismiss" onClick={() => dismiss(e.id)}>✕</Button>
      </>
    ),
  };
}

function useFloorData(now: number) {
  const { data: activeOrg } = useActiveOrganization();
  const { data: session } = useSession();
  const orgId = activeOrg?.id;
  const { projects, closedOut, isLoading } = useNativeWarehouseList(orgId);
  const jobs = useMemo(() => projects ?? [], [projects]);
  const userId = session?.user.id;
  // Absent while the floor loads, so the strip prints no `0` the data would contradict a moment later.
  const scopeCounts = useMemo(
    () => (isLoading ? undefined : (Object.fromEntries(FLOOR_SCOPES.map((s) => [s, jobs.filter((j) => inScope(j, s, { now, userId })).length])) as Record<FloorScope, number>)),
    [jobs, now, userId, isLoading],
  );
  const returningWord = useMemo(() => returningOutWord(projects, closedOut), [projects, closedOut]);
  return { orgId, userId, jobs, isLoading, scopeCounts, returningWord };
}

/** The phone's stage chips: All plus one per stage, with no counts while the floor loads. */
function stageOptions(visible: readonly FloorJob[], isLoading: boolean) {
  const count = (n: number) => (isLoading ? undefined : n);
  return [
    { key: "all", label: "All", count: count(visible.length) },
    ...FLOOR_STAGE_KEYS.map((k) => ({ key: k, label: FLOOR_STAGE_LABELS[k], count: count(visible.filter((j) => j.stage === k).length) })),
  ];
}

/** `count` is absent while the floor loads: the head prints no `· 0` the data would contradict a moment later. */
function FloorHead({ count, overdue, nextOut, now, onScan, menu, isMobile }: {
  count: number | undefined; overdue: number; nextOut: string | null; now: number; onScan: () => void; menu: ActionMenuSpec; isMobile: boolean;
}) {
  const late = overdue ? `${overdue} overdue` : null;
  const sub = isMobile ? [count == null ? null : plural(count, "job"), late] : [formatDateLong(new Date(now)), nextOut, late];
  return (
    <header className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="t-page-title text-ink">
          {MODULE_NAMES.floor}
          {isMobile || count == null ? null : <HeadCount count={count} />}
        </h1>
        <p className="text-caption text-muted">{sub.filter(Boolean).join(" · ")}</p>
      </div>
      {isMobile ? null : <Button onClick={onScan}>Scan</Button>}
      <ActionMenu spec={menu} label="Floor actions" />
    </header>
  );
}

function ScopeStrip({ scope, counts, returningWord, onScope, onReturning, filters }: {
  scope: FloorScope; counts: Record<FloorScope, number> | undefined; returningWord: string | null; onScope: (s: FloorScope) => void; onReturning: () => void;
  filters: React.ReactNode;
}) {
  return (
    <div className="no-scrollbar flex items-center gap-4 overflow-x-auto md:flex-wrap md:overflow-visible">
      {/* A scope is a segment, so it is the list pages' strip (ink underline, sans counts); StageFilter is for STAGE counts. */}
      <div className="shrink-0">
        <ListSegments segments={FLOOR_SCOPES.map((s) => ({ key: s, label: SCOPE_LABELS[s], count: counts?.[s] }))} value={scope} onChange={(k) => onScope(k as FloorScope)} />
      </div>
      {filters}
      <button type="button" onClick={onReturning} className="ml-auto inline-flex min-h-11 shrink-0 items-center whitespace-nowrap gap-1.5 text-caption font-medium text-ink [@media(pointer:fine)]:min-h-8">
        {/* The count is UNITS still out, next to a Returning column that counts JOBS: name the noun so the two never read as one number. */}
        Returning {returningWord ? <span className="font-mono text-muted tabular-nums">{returningWord}</span> : null}
      </button>
    </div>
  );
}

/**
 * The floor (spec §9c): `/warehouse`. Its mode lives in the URL (D11):
 * the board by default, Returning mode at `?mode=returning` (D26). Each mode
 * owns its dock and registers its own ScanTarget, so the phone's raised Scan
 * lands in whichever mode is open.
 */
export function FloorPage() {
  const now = useStableNow();
  const isMobile = useIsMobile();
  const { state, update } = useFloorUrl();
  const { data: activeOrg } = useActiveOrganization();
  if (state.mode === "returning") {
    return <ReturningMode orgId={activeOrg?.id} now={now} isMobile={isMobile} state={state} update={update} />;
  }
  return <FloorBoardMode now={now} isMobile={isMobile} state={state} update={update} />;
}

function FloorBoardMode({ now, isMobile, state, update }: {
  now: number; isMobile: boolean; state: FloorUrlState; update: (patch: Partial<FloorUrlState>) => void;
}) {
  const router = useRouter();
  const { orgId, userId, jobs, isLoading, scopeCounts, returningWord } = useFloorData(now);
  const canCheckOut = useCanDo("warehouse", "check_out");
  const canCloseOut = useCanDo("warehouse", "close");
  const writes = useFloorWrites(orgId);
  const roster = useMemberRoster(orgId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [ringedId, setRingedId] = useState<string | null>(null);
  const [packerFor, setPackerFor] = useState<string[] | null>(null);
  const [pullSheetFor, setPullSheetFor] = useState<string[] | null>(null);

  const visible = useMemo(
    () => jobs.filter((j) => inScope(j, state.scope, { now, userId }) && matchesQuery(j, state.q) && matchesFilters(j, state, now)),
    [jobs, state, now, userId],
  );
  const visibleIds = useMemo(() => visible.map((j) => j.id), [visible]);
  const selection = useRowSelection(visibleIds);

  const onRing = useCallback(
    (jobId: string) => {
      setRingedId(jobId);
      if (!visibleIds.includes(jobId)) update({ scope: "all", q: "" });
    },
    [visibleIds, update],
  );
  const lookup = useFloorScan({ orgId, jobs, onRing });
  // The camera's live panel is the Look up strip; the phone's raised Scan sends its decoded value to Look up while the board
  // is open (6a ScanTarget), with the same panel.
  const lookupEntries = lookup.entries.map((e) => stripEntry(e, lookup.dismiss));
  const livePanel = <LiveScanList entries={lookupEntries} />;
  const shellPanel = useLiveScanPanel((value) => void lookup.scan(value), livePanel);
  const toReturning = () => update({ mode: "returning" });

  useEffect(() => {
    if (ringedId) document.getElementById(`floor-card-${ringedId}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [ringedId, visible]);

  const menuFor = useCallback(
    (job: FloorJob) =>
      buildFloorJobActions(job, {
        canCheckOut,
        canCloseOut,
        open: (href) => router.push(href),
        openDocument: (type: FloorDocType) => window.open(`/api/documents/${job.id}?type=${type}`, "_blank"),
        setStatus: (target) => writes.setStatus(job.id, target),
        closeOut: () => writes.closeOut([job.id]),
        assignPacker: canCheckOut ? () => setPackerFor([job.id]) : undefined,
        openPullSheet: () => setPullSheetFor([job.id]),
      }),
    [canCheckOut, canCloseOut, router, writes],
  );

  const selectedJobs = visible.filter((j) => selection.isSelected(j.id));
  const bulk = buildFloorBulkActions(selectedJobs, {
    canCloseOut,
    closeOut: async (ids) => { await writes.closeOut(ids); selection.clear(); },
    assignPacker: canCheckOut ? setPackerFor : undefined,
    printPullSheets: setPullSheetFor,
  });
  const filters = <FloorFilters jobs={jobs} members={roster.options} state={state} update={update} />;

  const overdue = jobs.filter((j) => overdueDays(j, now) > 0).length;
  const pageMenu: ActionMenuSpec = {
    items: [
      { key: "returning", label: "Returning mode", group: "organise", icon: RotateCcw, onSelect: toReturning },
      { key: "all", label: "Show all jobs", group: "organise", icon: ExternalLink, onSelect: () => update({ scope: "all", q: "" }) },
    ],
  };
  const boardProps = {
    jobs: visible, now, ringedId,
    isSelected: selection.isSelected,
    onToggle: (id: string, shift: boolean) => selection.toggle(id, { shift }),
    menuFor,
    packerNames: roster.nameOf,
  };

  return (
    <div className="flex flex-col gap-4">
      <FloorHead count={isLoading ? undefined : visible.length} overdue={overdue} nextOut={nextOutText(jobs, now)} now={now} onScan={() => inputRef.current?.focus()} menu={pageMenu} isMobile={isMobile} />
      {isMobile ? (
        <StageFilter
          label="Stage"
          clearable
          options={stageOptions(visible, isLoading)}
          value={state.stage ?? "all"}
          onChange={(k) => update({ stage: !k || k === "all" ? null : (k as FloorJob["stage"]) })}
        />
      ) : (
        <ScopeStrip scope={state.scope} counts={scopeCounts} returningWord={returningWord} onScope={(scope) => update({ scope })} onReturning={toReturning} filters={filters} />
      )}
      <div className={isMobile ? "sticky top-0 z-20 -mx-4 flex flex-col gap-2 bg-paper px-4 py-2" : "flex flex-col gap-2"}>
        <ScanDock
          onScan={(raw) => void lookup.scan(raw)}
          phoneScanner
          modes={FLOOR_DOCK_MODES}
          mode="lookup"
          onModeChange={(m) => m === "receive" && toReturning()}
          placeholder="Scan a tag, or type a job or client"
          inputRef={inputRef}
          inputId="q"
          onValueChange={(q) => update({ q })}
          cameraPanel={livePanel}
        />
        <ScanStrip entries={lookupEntries} />
        {shellPanel}
      </div>
      {isMobile ? (
        <ScopeStrip scope={state.scope} counts={scopeCounts} returningWord={returningWord} onScope={(scope) => update({ scope })} onReturning={toReturning} filters={filters} />
      ) : null}
      <FloorBody isLoading={isLoading} total={jobs.length} visible={visible.length} isMobile={isMobile} onShowAll={() => update({ scope: "all", q: "" })}>
        {isMobile ? <FloorPhoneList {...boardProps} stage={state.stage} /> : <FloorBoard {...boardProps} />}
      </FloorBody>
      {visible.length > 0 ? (
        <p className="text-caption text-muted">{`${visible.length} of ${plural(jobs.length, "job")} · ${SCOPE_LABELS[state.scope]}`}</p>
      ) : null}
      <BulkBar selection={selection} actions={bulk} noun="job" />
      <PackerDialog
        jobIds={packerFor}
        members={roster.options}
        current={sharedPacker(jobs, packerFor)}
        onClose={() => setPackerFor(null)}
        onPick={(userId) => {
          if (packerFor) void writes.setPacker(packerFor, userId);
          selection.clear();
        }}
      />
      <PullSheetDialog projectIds={pullSheetFor} onClose={() => setPullSheetFor(null)} />
    </div>
  );
}

/** The packer every chosen job shares, else null (the picker highlights it). */
function sharedPacker(jobs: readonly FloorJob[], ids: string[] | null): string | null {
  const chosen = jobs.filter((j) => ids?.includes(j.id));
  const packers = new Set(chosen.map((j) => j.packerUserId ?? null));
  return packers.size === 1 ? [...packers][0] : null;
}

function FloorBody({ isLoading, total, visible, isMobile, onShowAll, children }: {
  isLoading: boolean; total: number; visible: number; isMobile: boolean; onShowAll: () => void; children: React.ReactNode;
}) {
  if (isLoading) {
    return (
      <div className={isMobile ? "flex flex-col gap-2" : "grid grid-cols-1 gap-3 md:grid-cols-5"}>
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-[var(--r)]" />)}
      </div>
    );
  }
  if (total === 0) return <EmptyState title="The floor is clear" description="Jobs land here the moment they're confirmed and ready to prep." />;
  if (visible === 0) {
    return (
      <EmptyState
        title="Nothing here"
        description="No job in this view matches."
        action={<Button variant="line" onClick={onShowAll}>Show all</Button>}
      />
    );
  }
  return <>{children}</>;
}
