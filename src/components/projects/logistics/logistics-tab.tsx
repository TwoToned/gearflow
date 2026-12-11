"use client";

/**
 * Job > Logistics (direction A, "One card per day", 2026-12): ONE headline that says whether the run
 * is sorted, one quiet line for where and the money, `Crew n`, the page ⋯ and `+ Add`; then every day
 * of the job as a card of its services (crew folded under each), the same cards on a phone, stacked.
 * One data set, one rendering; every write goes through `useLogisticsWrites`, every verb is wired in
 * `logistics-actions`, every sheet lives in `logistics-dialogs`.
 */
import * as React from "react";
import { useSearchParams } from "next/navigation";

import { CanDo } from "@/components/auth/permission-gate";
import { ActionMenu } from "@/components/ui/action-menu";
import { BulkBar } from "@/components/ui/bulk-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { useFormatters } from "@/components/providers/format-provider";
import { useCrewRoles } from "@/hooks/use-crew";
import { useLocations } from "@/hooks/use-locations";
import { counterLocation, dayLabel, defaultServiceDay, groupByDay, inLane, matchesQuery, totalsOf, warehouseRoleId, type LogisticsService } from "@/lib/logistics-model";
import { mergeStops } from "@/lib/logistics-transport";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { withFindAndFilter } from "@/lib/row-actions/logistics-page";
import { useCanDo } from "@/lib/use-permissions";
import { AddCrewButton, LogisticsAdd } from "./add-service";
import { crewRow } from "./crew-view";
import type { CrewPanelDeps } from "./crew-panel";
import { directionsTo, logisticsHeadline } from "./day-card-model";
import { LogisticsContent } from "./logistics-content";
import { LogisticsDialogs } from "./logistics-dialogs";
import { buildBulk, buildCrewMenu, buildPageMenu, buildServiceMenu, dayTargetsOf, offerRowsFor, type ActionsCtx } from "./logistics-actions";
import { FilterNote, FindField, LogisticsHeader, ViewToggle } from "./logistics-header";
import { useLogisticsState, useServiceExpansion, type LogisticsState } from "./logistics-state";
import { PrintRunsheet } from "./print-runsheet";
import { scheduleFromProject, siteFromProject } from "./schedule-from-project";
import type { ServiceRowDeps } from "./service-day-row";
import { logisticsCostView, logisticsTotalLines } from "./service-rows";
import { useLogisticsData } from "./use-logistics-data";
import { useLogisticsWrites } from "./use-logistics-writes";
import { useQuickAdd } from "./use-quick-add";

/** `?print=1` (the old runsheet link, redirected here) opens the print dialog once, when data is in. */
function usePrintOnArrival(ready: boolean) {
  const searchParams = useSearchParams();
  const printed = React.useRef(false);
  React.useEffect(() => {
    if (searchParams.get("print") === "1" && ready && !printed.current) {
      printed.current = true;
      window.print();
    }
  }, [searchParams, ready]);
}

type Data = ReturnType<typeof useLogisticsData>;
type Can = ActionsCtx["can"];
type Writes = ReturnType<typeof useLogisticsWrites>;

/** What the view, lane and search show: the day groups, the crew and the ids the selection covers. */
function visibleModel(data: Data, ui: LogisticsState) {
  // Sub-hire stops are transport: they ride the All and Transport lanes only, and a search hides them.
  const stops = (ui.lane === "all" || ui.lane === "transport") && !ui.q.trim() ? data.stops : [];
  const groups = mergeStops(groupByDay(data.services.filter((s) => inLane(s, ui.lane) && matchesQuery(s, ui.q))), stops);
  const crewShown = ui.heldOnly ? data.crew.filter((a) => a.status === "CONFIRMED" || a.status === "OFFERED") : data.crew;
  const visibleIds = ui.view === "people" ? crewShown.map((a) => a.id) : groups.flatMap((g) => g.services.map((s) => s.id));
  return { groups, crewShown, visibleIds };
}

function whereOf(project: Data["project"], site: { address: string }) {
  const loc = (project?.location ?? null) as { latitude?: number | null; longitude?: number | null } | null;
  return { address: site.address, latitude: loc?.latitude ?? null, longitude: loc?.longitude ?? null };
}

/** The crew panel's wiring: each verb absent for a caller who cannot edit crew. */
function crewPanelDeps(data: Data, actions: ActionsCtx): CrewPanelDeps {
  const { can, w, ui } = actions;
  return {
    crewById: new Map(data.crew.map((a) => [a.id, a])),
    conflicts: data.conflicts,
    menuFor: (a) => buildCrewMenu(a, actions),
    onSetStatus: can.crew ? (a, st) => void w.setCrewStatus([a], st) : undefined,
    onAddCrew: can.crew ? (serviceId) => ui.setAddCrew({ serviceId }) : undefined,
    onSendOffers: can.crew ? (ids) => ui.setOfferIds(ids) : undefined,
    onRequestAvailability: can.crew ? () => ui.setAvailOpen(true) : undefined,
  };
}

function rowDepsFor(
  data: Data,
  actions: ActionsCtx,
  opts: { venueAddress: string; showCost: boolean; selection?: ServiceRowDeps["selection"]; expansion: ReturnType<typeof useServiceExpansion>["expansion"] },
): ServiceRowDeps {
  const { can, w, ui } = actions;
  const { expansion } = opts;
  return {
    venueAddress: opts.venueAddress,
    showCost: opts.showCost,
    selection: opts.selection,
    isOpen: (id) => expansion.open.has(id),
    onToggle: (id) => expansion.onChange(id, !expansion.open.has(id)),
    menuFor: (s) => buildServiceMenu(s, actions),
    onOpen: (s) => ui.setEditId(s.id),
    onSetStatus: can.project ? (s, st) => void w.setServiceStatus([s], st) : undefined,
    crew: crewPanelDeps(data, actions),
  };
}

function useCan(): Can {
  return {
    project: useCanDo("project", "update"),
    crew: useCanDo("crew", "update"),
    deleteCrew: useCanDo("crew", "delete"),
  };
}

function useCounter(orgId: string | undefined) {
  const loc = counterLocation(useLocations(orgId));
  return loc ? { address: loc.address ?? "", latitude: loc.latitude ?? null, longitude: loc.longitude ?? null } : null;
}

function usePageMenu(projectId: string, data: Data, a: { can: Can; w: Writes; ui: LogisticsState; canSeeCost: boolean; hasWindow: boolean; expandAll: ReturnType<typeof useServiceExpansion>["expandAll"] }) {
  const { ui } = a;
  const menu = buildPageMenu({
    projectId, services: data.services, crew: data.crew, conflicts: data.conflicts, hasWindow: a.hasWindow,
    showCost: ui.showCost, can: a.can, canSeeCost: a.canSeeCost, w: a.w, ui,
    expand: ui.view === "days" && data.services.length > 0 ? a.expandAll : undefined,
  });
  return withFindAndFilter(menu, { lane: ui.lane, onLane: ui.setLane, onFind: () => ui.setFindOpen(true), showFilter: ui.view === "days" });
}

function useBodyModel(projectId: string, data: Data) {
  const can = useCan();
  const w = useLogisticsWrites(projectId);
  const ui = useLogisticsState();
  const isMobile = useIsMobile();
  const { expansion, expandAll } = useServiceExpansion(data.services);
  // What the server sent decides the cost view (job cost for the headline, pay for the rows).
  const cost = logisticsCostView(data.summary, data.services, ui.showCost);
  const schedule = scheduleFromProject(data.project);
  const site = siteFromProject(data.project);
  const loadInDay = schedule.loadIn || schedule.rentalStart;
  const loadOutDay = schedule.loadOut || schedule.rentalEnd;
  const where = whereOf(data.project, site);
  const roles = useCrewRoles(data.orgId);
  const counter = useCounter(data.orgId);

  const { groups, crewShown, visibleIds } = visibleModel(data, ui);
  const selection = useRowSelection(visibleIds);
  const { clear, selected } = selection;
  const { view, lane } = ui;
  React.useEffect(() => clear(), [view, lane, clear]);

  const actions: ActionsCtx = {
    can, w, ui, clear,
    selectedServices: data.services.filter((s) => selected.has(s.id)),
    selectedCrew: data.crew.filter((a) => selected.has(a.id)),
    dayTargets: dayTargetsOf(groups),
  };
  const quick = useQuickAdd(
    { projectId, ...where, window: { start: loadInDay, end: loadOutDay }, templates: data.templates, counter, warehouseRoleId: warehouseRoleId(roles) },
    (id) => ui.setEditId(id),
  );
  const pageMenu = usePageMenu(projectId, data, { can, w, ui, canSeeCost: cost.canSeeCost, hasWindow: !!(loadInDay || loadOutDay), expandAll });
  usePrintOnArrival(true);
  const jobWindow = React.useMemo(() => ({ start: loadInDay, end: loadOutDay }), [loadInDay, loadOutDay]);
  const dayFor = React.useCallback((t: LogisticsService["type"]) => dayLabel(defaultServiceDay(t, jobWindow)), [jobWindow]);
  const rowDeps = rowDepsFor(data, actions, { venueAddress: site.address, showCost: cost.rows, selection: isMobile ? undefined : selection, expansion });
  return {
    dayFor, crewShown, can, w, ui, schedule, site, loadInDay, where, groups, selection, actions, quick, pageMenu, rowDeps,
    showFooterCost: cost.footer,
  };
}

type Model = ReturnType<typeof useBodyModel>;

/** The header's verbs: `Crew n` / `By day`, the page ⋯, and on a desktop `+ Add` (a service, or crew in the Crew view). */
function HeaderActions({ m, data }: { m: Model; data: Data }) {
  const isMobile = useIsMobile();
  const { ui } = m;
  return (
    <>
      <ViewToggle view={ui.view} crewCount={data.crew.length} onView={(v) => { ui.setHeldOnly(false); ui.setView(v); }} />
      <ActionMenu spec={m.pageMenu} label="Logistics options" />
      {!isMobile && ui.view === "days" && (
        <CanDo resource="project" action="update">
          <LogisticsAdd templates={data.templates} onAdd={m.quick.add} dayFor={m.dayFor} />
        </CanDo>
      )}
      {!isMobile && ui.view === "people" && m.can.crew && <AddCrewButton onClick={() => ui.setAddCrew({ serviceId: null })} />}
    </>
  );
}

function Top({ m, data }: { m: Model; data: Data }) {
  const { ui } = m;
  const hasAny = data.services.length > 0;
  return (
    <>
      <LogisticsHeader
        headline={hasAny ? logisticsHeadline(data.services, totalsOf(data.services)) : undefined}
        onNeeds={() => { ui.setView("days"); ui.setLane("needs"); }}
        site={{ venue: m.site.venue, address: m.site.address, directions: directionsTo(m.where.latitude, m.where.longitude) }}
        totals={logisticsTotalLines(data.summary, m.showFooterCost)}
        actions={<HeaderActions m={m} data={data} />}
      />
      {(ui.findOpen || ui.q) && <FindField q={ui.q} onQ={ui.setQ} autoFocus={ui.findOpen && !ui.q} onDone={() => ui.setFindOpen(false)} />}
      <FilterNote lane={ui.view === "days" ? ui.lane : "all"} q={ui.q} onClear={() => { ui.setLane("all"); ui.setQ(""); ui.setFindOpen(false); }} />
    </>
  );
}

/**
 * The bulk bar while anything is ticked (desktop day cards, and the Crew view everywhere). Phone: the
 * pinned solid `+ Add service` takes that dock otherwise. Both are fixed on a phone, so the tab body
 * carries `max-md:pb-24` to keep its last card clear of them.
 */
function Docked({ m, data }: { m: Model; data: Data }) {
  const isMobile = useIsMobile();
  const noun = m.ui.view === "people" ? "assignment" : "service";
  if (m.selection.count > 0) return <BulkBar noun={noun} selection={m.selection} actions={buildBulk(m.actions)} />;
  if (!isMobile) return null;
  return (
    <CanDo resource="project" action="update">
      <LogisticsAdd templates={data.templates} onAdd={m.quick.add} dayFor={m.dayFor} />
    </CanDo>
  );
}

/** The Crew view's wiring: its rows (status menu, ⋯) and header verbs, each absent for a caller who cannot edit crew. */
function crewViewProps(m: Model, data: Data, config: ReturnType<typeof useFormatters>["config"]) {
  const { ui, actions, can, w } = m;
  const pendingCrewIds = data.crew.filter((a) => a.status === "PENDING").map((a) => a.id);
  return {
    crewRow: (a: Data["crew"][number]) =>
      crewRow(a, {
        config,
        conflict: data.conflicts[a.id],
        menu: buildCrewMenu(a, actions),
        onOpen: () => ui.setAssignmentId(a.id),
        onSetStatus: can.crew ? (st: string) => void w.setCrewStatus([a], st) : undefined,
      }),
    offerCount: pendingCrewIds.length,
    onOfferCrew: can.crew ? () => ui.setOfferIds(pendingCrewIds) : undefined,
    onMessageCrew: can.crew && data.crew.length > 0 ? () => ui.setMessageOpen(true) : undefined,
  };
}

function LogisticsBody({ projectId, data }: { projectId: string; data: Data }) {
  const { config } = useFormatters();
  const m = useBodyModel(projectId, data);
  const { ui } = m;
  return (
    // Phone: the tab panel already pads its top, and the fixed `+ Add service` / bulk bar needs room under the list.
    <div data-shortcut-scope="logistics" className="space-y-5 pt-4 max-md:space-y-4 max-md:pb-24 max-md:pt-0">
      <div className="space-y-5 print:hidden max-md:space-y-4">
        <Top m={m} data={data} />
        <LogisticsContent
          view={ui.view}
          hasServices={data.services.length > 0 || data.stops.length > 0}
          hasDates={!!m.loadInDay}
          groups={m.groups}
          schedule={m.schedule}
          rowDeps={m.rowDeps}
          onOpenOrder={ui.setOrderId}
          crew={m.crewShown}
          heldOnly={ui.heldOnly}
          onShowAll={() => ui.setHeldOnly(false)}
          selection={m.selection}
          {...crewViewProps(m, data, config)}
        />
      </div>
      <Docked m={m} data={data} />
      <PrintRunsheet title={String(data.project?.name ?? "Job")} services={data.services} site={m.site} crewNotes={(data.project?.crewNotes as string | null | undefined) ?? null} />
      <LogisticsDialogs
        p={{
          projectId, orgId: data.orgId, projectStatus: data.project?.status as string | undefined, schedule: m.schedule, site: m.where, contact: { name: m.site.contactName, phone: m.site.contactPhone },
          siteFacts: m.site, services: data.services, crew: data.crew, templates: data.templates, ui, w: m.w,
          offerRows: offerRowsFor(ui.offerIds ?? [], data.crew, data.conflicts),
          selectedIds: [...m.selection.selected], clear: m.selection.clear,
        }}
      />
    </div>
  );
}

export function LogisticsTab({ projectId }: { projectId: string }) {
  const data = useLogisticsData(projectId);
  if (data.isLoading) {
    return (
      <div className="space-y-3 pt-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}
      </div>
    );
  }
  return <LogisticsBody projectId={projectId} data={data} />;
}
