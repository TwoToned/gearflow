"use client";

import { useFormatters } from "@/components/providers/format-provider";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Eye, EyeOff, FileStack, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import { ConfirmStatusImpactDialog } from "@/components/projects/confirm-status-impact-dialog";
import { DuplicateProjectDialog } from "@/components/projects/duplicate-project-dialog";
import { ProjectBoard } from "@/components/projects/project-board";
import { ProjectLockGlyph } from "@/components/projects/project-lock-glyph";
import { useJobListWrites } from "@/components/projects/use-job-list-writes";
import { PackerDialog } from "@/components/warehouse/floor/packer-dialog";
import { ListPage } from "@/components/ui/list-page";
import { ToneText } from "@/components/ui/list-cells";
import { factText } from "@/lib/primitives/facts";
import type { ListFilterDef, ListPrimary } from "@/components/ui/list-page-parts";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { StatusWord } from "@/components/ui/status-word";
import { TagPromptDialog } from "@/components/ui/tag-prompt-dialog";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useClients } from "@/hooks/use-clients";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMemberRoster } from "@/hooks/use-member-roster";
import { usePaginatedTableResult } from "@/hooks/use-paginated-table-result";
import { useServerQuery } from "@/hooks/use-server-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useJobTypes } from "@/hooks/use-job-types";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import {
  JOB_COLUMNS,
  JOB_ITEM_HEADER,
  JOB_ITEM_SORT_KEY,
  JOBS_SPEC,
  jobFilters,
  jobRowOf,
  jobSegments,
  JOB_SEGMENT_EMPTY,
  jobsQueryArgs,
  jobsBuiltInViews,
  type JobSource,
} from "@/lib/list-views/jobs";
import { setFilter, type ListUrlState } from "@/lib/list-url-state";
import type { LeadColumn } from "@/components/ui/line-row";
import type { ActionItem, ActionMenuSpec, LineRowData } from "@/lib/primitives/types";
import { buildJobActions, buildJobBulkActions, type JobActionCtx } from "@/lib/row-actions/job";
import { useCanDo } from "@/lib/use-permissions";
import { downloadCsv } from "@/lib/download-csv";
import { plural } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";
import { getProjectIssueFlags } from "@/server/projects";
import { exportJobsView } from "@/server/list-export";

type Dialog = { mode: "duplicate" | "template"; project: JobSource } | null;

/** The page-scoped derived flags (overbooking, blocking comments): same queries the old table used. */
function useJobExtras(orgId: string | undefined, items: JobSource[]) {
  const ids = React.useMemo(() => items.map((p) => p.id), [items]);
  const { data: issues } = useServerQuery({
    queryKey: ["project-issues", ids],
    queryFn: () => getProjectIssueFlags(ids),
    enabled: ids.length > 0,
  });
  const blocking = useAuthedQuery(
    api.collaboration.listBlockingForProjects,
    orgId && ids.length > 0 ? { orgId, projectIds: ids } : "skip",
  ) as Record<string, number> | undefined;
  return { issues, blocking };
}

function useJobsPage(orgId: string | undefined, now: number, args: ReturnType<typeof jobsQueryArgs>) {
  const page = useAuthedQuery(api.projects.listPage, orgId ? { orgId, ...args } : "skip");
  const counts = useAuthedQuery(api.projects.segmentCounts, orgId ? { orgId, now } : "skip");
  const { data, total, isLoading } = usePaginatedTableResult(page);
  return { items: data as JobSource[], total, isLoading, counts };
}

/** The page ⋯'s two counts: templates (`projects.listTemplates`) and overbookings (`overbookingBoard.counts`, the board's 30-day horizon). */
function usePageMenuCounts(orgId: string | undefined, now: number) {
  const templates = useAuthedQuery(api.projects.listTemplates, orgId ? { orgId } : "skip") as { total: number } | undefined;
  const board = useAuthedQuery(api.overbookingBoard.counts, orgId ? { orgId, rangeStart: now, rangeEnd: now + 30 * 86_400_000 } : "skip") as
    | { hardCount: number; pencilledCount: number }
    | undefined;
  return { templates: templates?.total, overbookings: board ? board.hardCount + board.pencilledCount : undefined };
}

/** Project managers by user id, from the org roster the members page already reads (no new query). */
const usePmRoster = useMemberRoster;

interface Perms {
  update: boolean;
  create: boolean;
  remove: boolean;
  warehouse: boolean;
}

/** Statuses before a job is booked have nothing to pick: no Warehouse page entry for them. */
const PRE_BOOKING = new Set(["ENQUIRY", "QUOTING", "QUOTED", "CANCELLED"]);

function rowCtxFor(
  p: JobSource,
  perms: Perms,
  w: ReturnType<typeof useJobListWrites>,
  setDialog: (d: Dialog) => void,
  push: (href: string) => void,
): JobActionCtx {
  return {
    onOpen: () => push(`/projects/${p.id}`),
    onOpenWarehouse: perms.warehouse && !PRE_BOOKING.has(p.status ?? "ENQUIRY") ? () => push(`/warehouse/${p.id}`) : undefined,
    onSetStatus: perms.update ? (s) => w.setStatusOne(p.id, s) : undefined,
    onDuplicate: perms.create ? () => setDialog({ mode: "duplicate", project: p }) : undefined,
    onSaveAsTemplate: perms.create ? () => setDialog({ mode: "template", project: p }) : undefined,
    onCancel: perms.update ? () => void w.cancelOne(p.id) : undefined,
    onDelete: perms.remove ? () => void w.deleteOne(p.id) : undefined,
  };
}

/** The job number as its own first column: mono, fixed width (desktop; the phone prints it in the sub line). */
function jobNumberColumn(numbers: ReadonlyMap<string, string>): LeadColumn {
  return {
    header: "#",
    // `whitespace-nowrap`: a number like `BCNSW-2701` widens the column past 88px rather than breaking at the hyphen.
    className: "w-[88px] whitespace-nowrap",
    cell: (row) => <span className="t-mono whitespace-nowrap tabular-nums text-ui-text text-muted">{numbers.get(row.id)}</span>,
  };
}

function statusCell(row: LineRowData, p: JobSource) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {row.status && <StatusWord status={row.status} />}
      <ProjectLockGlyph status={p.status} />
    </span>
  );
}

/**
 * Keyed by the active org: switching org remounts the list, so the seen-row cache and
 * the bulk selection from the previous org can never be acted on in the new one.
 */
export function JobsList() {
  const { data: activeOrg } = useActiveOrganization();
  return <JobsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

function JobsListInner({ orgId }: { orgId: string | undefined }) {
  const router = useRouter();
  const now = useStableNow();
  const { state, setState } = useListUrlState(JOBS_SPEC);
  const perms: Perms = {
    update: useCanDo("project", "update"),
    create: useCanDo("project", "create"),
    remove: useCanDo("project", "delete"),
    warehouse: useCanDo("warehouse", "read"),
  };
  const isMobile = useIsMobile();

  const { items, total, isLoading, counts } = useJobsPage(orgId, now, jobsQueryArgs(state, now));
  const { issues, blocking } = useJobExtras(orgId, items);
  const clients = useClients(orgId);
  const [clientSearch, setClientSearch] = React.useState("");

  // Every job seen so far (phone pages accumulate): bulk and row handlers read the row at click time.
  const seen = React.useRef(new Map<string, JobSource>());
  React.useEffect(() => {
    for (const p of items) seen.current.set(p.id, p);
  }, [items]);

  const jobTypes = useJobTypes(orgId);
  const w = useJobListWrites(orgId, seen, jobTypes);
  const [dialog, setDialog] = React.useState<Dialog>(null);
  const [tagIds, setTagIds] = React.useState<string[] | null>(null);
  const [pmIds, setPmIds] = React.useState<string[] | null>(null);
  const menuCounts = usePageMenuCounts(orgId, now);

  const pms = usePmRoster(orgId);
  const { config } = useFormatters();
  const { data: session } = useSession();
  const userId = session?.user.id;
  const builtInViews = React.useMemo(() => jobsBuiltInViews(userId), [userId]);
  const numbers = new Map(items.map((p) => [p.id, p.projectNumber]));
  const rows = items.map((p) => {
    const menu = buildJobActions({ title: p.name, status: p.status }, rowCtxFor(p, perms, w, setDialog, router.push));
    const pmName = p.projectManagerId ? pms.nameOf.get(p.projectManagerId) : undefined;
    const row = jobRowOf(p, { issues: issues?.[p.id] ?? null, blocking: blocking?.[p.id] ?? 0, pmName, phone: isMobile, thisYear: new Date(now).getFullYear(), types: jobTypes }, menu, config);
    const dates = row.facts.dates;
    return { ...row, cells: { status: statusCell(row, p), ...(dates ? { dates: <ToneText mono>{factText(dates)}</ToneText> } : {}) } };
  });

  // The board honours search only: in board view every segment, filter word and saved view is hidden.
  const board = state.view === "board";
  const pageMenu = jobsPageMenu({ state, setState, push: router.push, board, counts: menuCounts, now });

  const goNew = () => router.push("/projects/new");
  const primary: ListPrimary | undefined = perms.create ? { label: "+ New job", onSelect: goNew } : undefined;
  const filters: ListFilterDef[] = jobFilters(
    (clients ?? []).map((c) => ({ id: c.id, name: c.name })),
    { value: clientSearch, onChange: setClientSearch },
    pms.options,
    jobTypes ?? [],
  );

  return (
    <>
      <ListPage
        spec={JOBS_SPEC}
        title="Jobs"
        noun="jobs"
        bulkNoun="job"
        subline="Every job from enquiry to invoice"
        count={(counts as Record<string, number> | undefined)?.all}
        searchPlaceholder="Search job, number or client"
        segments={board ? [] : jobSegments(counts as Record<string, number> | undefined)}
        segmentEmpty={JOB_SEGMENT_EMPTY}
        leadColumn={jobNumberColumn(numbers)}
        filters={board ? [] : filters}
        columnsKey="jobs"
        views={[
          { key: "table", label: "Table" },
          { key: "board", label: "Board" },
        ]}
        columns={JOB_COLUMNS}
        rows={rows}
        total={total}
        loading={isLoading}
        itemHeader={JOB_ITEM_HEADER}
        itemSortKey={JOB_ITEM_SORT_KEY}
        primary={primary}
        pageMenu={pageMenu}
        bulk={(ids) => jobsBulk(ids, perms, w, setTagIds, setPmIds)}
        empty={{
          title: "No jobs yet",
          description: "Gigs, shows and events appear here from enquiry to invoice.",
          action: primary,
        }}
        toolbarExtra={
          board ? undefined : (
            <UrlSavedViewsMenu tableId="projects" spec={JOBS_SPEC} state={state} setState={setState} builtIns={builtInViews} />
          )
        }
        renderView={(view) => (view === "board" ? <ProjectBoard search={state.q} /> : null)}
      />
      <JobsDialogs w={w} dialog={dialog} setDialog={setDialog} tagIds={tagIds} setTagIds={setTagIds} />
      <PackerDialog
        role="PM"
        jobIds={pmIds}
        members={pms.options}
        current={null}
        onClose={() => setPmIds(null)}
        onPick={(userId) => pmIds && void w.bulkAssignPm(pmIds, userId, userId ? (pms.nameOf.get(userId) ?? "the PM") : "")}
      />
    </>
  );
}

function JobsDialogs({
  w,
  dialog,
  setDialog,
  tagIds,
  setTagIds,
}: {
  w: ReturnType<typeof useJobListWrites>;
  dialog: Dialog;
  setDialog: (d: Dialog) => void;
  tagIds: string[] | null;
  setTagIds: (ids: string[] | null) => void;
}) {
  return (
    <>
      <ConfirmStatusImpactDialog
        open={!!w.gate.pending}
        impact={w.gate.pending?.impact ?? null}
        pending={false}
        onConfirm={w.gate.confirmPending}
        onCancel={w.gate.cancelPending}
      />
      {dialog && (
        <DuplicateProjectDialog
          key={`${dialog.mode}-${dialog.project.id}`}
          open
          onOpenChange={(open) => !open && setDialog(null)}
          sourceProject={dialog.project}
          mode={dialog.mode}
        />
      )}
      <TagPromptDialog
        open={tagIds !== null}
        onOpenChange={(open) => !open && setTagIds(null)}
        count={tagIds?.length ?? 0}
        noun="job"
        onSubmit={(tag) => tagIds && void w.bulkTag(tagIds, tag)}
      />
    </>
  );
}

/** `Export this view (CSV)`: every job matching the current filters (the server rebuilds them from the URL), not the page on screen. */
async function exportThisView(now: number) {
  try {
    const r = await exportJobsView({ query: window.location.search.replace(/^\?/, ""), now });
    downloadCsv(r.csv, "jobs.csv");
    toast.success(r.truncated ? `Exported the first ${plural(r.count, "job")} of this view` : `Exported ${plural(r.count, "job")}`);
  } catch (e) {
    showError(e, { fallbackTitle: "Could not export" });
  }
}

interface JobsPageMenuArgs {
  state: ListUrlState;
  setState: (s: ListUrlState) => void;
  push: (href: string) => void;
  board: boolean;
  counts: { templates?: number; overbookings?: number };
  now: number;
}

/** The page ⋯: Templates n · Overbookings n, Show/Hide cancelled (the `show=cancelled` URL param), Columns, Export this view. */
function jobsPageMenu({ state, setState, push, board, counts, now }: JobsPageMenuArgs): ActionMenuSpec {
  const showCancelled = !!state.filters.show?.includes("cancelled");
  const toggleCancelled: ActionItem = {
    key: "show-cancelled",
    label: showCancelled ? "Hide cancelled" : "Show cancelled",
    group: "organise",
    icon: showCancelled ? EyeOff : Eye,
    onSelect: () => setState(setFilter(state, "show", showCancelled ? [] : ["cancelled"])),
  };
  const meta = (n: number | undefined) => (n == null ? undefined : String(n));
  return {
    items: [
      { key: "templates", label: "Templates", group: "edit", icon: FileStack, meta: meta(counts.templates), onSelect: () => push("/projects/templates") },
      { key: "overbookings", label: "Overbookings", group: "edit", icon: TriangleAlert, meta: meta(counts.overbookings), onSelect: () => push("/overbookings") },
      ...(board ? [] : [toggleCancelled]),
      ...(board ? [] : [{ key: "export-view", label: "Export this view (CSV)", group: "reporting" as const, icon: Download, onSelect: () => exportThisView(now) }]),
    ],
  };
}

function jobsBulk(ids: string[], perms: Perms, w: ReturnType<typeof useJobListWrites>, setTagIds: (ids: string[]) => void, setPmIds: (ids: string[]) => void) {
  return buildJobBulkActions({
    onSetStatus: perms.update ? (s) => void w.bulkStatus(ids, s) : undefined,
    onAssignPm: perms.update ? () => setPmIds(ids) : undefined,
    onAddTag: perms.update ? () => setTagIds(ids) : undefined,
    onExport: () => w.bulkExport(ids),
    onCancel: perms.update ? () => void w.bulkCancel(ids) : undefined,
  });
}
