"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { SubHireShortfallDialog } from "@/components/overbookings/sub-hire-shortfall-dialog";
import { SubHireShortDialog } from "@/components/schedule/sub-hire-short-dialog";
import type { PeakShort } from "@/lib/schedule-gear-short";
import { gearListSwitchMenu } from "@/lib/list-views/gear-lists";
import { ListPage } from "@/components/ui/list-page";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { JobLink } from "@/components/ui/list-cells";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useNativeOverbookingBoard, useOverbookingWindowCounts } from "@/hooks/use-native-overbooking-board";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { downloadCsv } from "@/lib/download-csv";
import {
  OVERBOOKINGS_SPEC,
  OVERBOOKING_COLUMNS,
  OVERBOOKING_ITEM_HEADER,
  OVERBOOKING_ITEM_SORT_KEY,
  daysForSegment,
  flattenBoard,
  jobOptions,
  overbookingFilters,
  overbookingsCsv,
  overbookingRowOf,
  overbookingSegments,
  pageRows,
  rowsForState,
  segFromDays,
  shortModelsOf,
  uncoveredGearRows,
  type OverbookingRowSource,
} from "@/lib/list-views/overbookings";
import { buildOverbookingActions, buildOverbookingBulkActions, buildOverbookingPageMenu } from "@/lib/row-actions/overbooking";

/** Keyed by org: an org switch never leaves the previous org's open dialog behind. */
export function OverbookingsList() {
  const { data: activeOrg } = useActiveOrganization();
  return <OverbookingsListInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

/** The old `?days=` link (and nothing else) becomes the strip word, once, and is dropped from the URL. */
function useDaysAlias(hasSeg: boolean, setSeg: (seg: string) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const alias = segFromDays(params.get("days"));
  React.useEffect(() => {
    if (params.get("days") == null) return;
    const next = new URLSearchParams(params.toString());
    next.delete("days");
    if (!hasSeg && alias) next.set("seg", alias);
    router.replace(next.size ? `/overbookings?${next.toString()}` : "/overbookings");
    if (!hasSeg && alias) setSeg(alias);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per arrival of the alias param
  }, [params.get("days")]);
}

function OverbookingsListInner({ orgId }: { orgId: string | undefined }) {
  const router = useRouter();
  const params = useSearchParams();
  const { state, setState } = useListUrlState(OVERBOOKINGS_SPEC);
  useDaysAlias(params.get("seg") != null, (seg) => setState({ ...state, seg, page: 1 }, "replace"));
  const { data, isLoading } = useNativeOverbookingBoard(orgId, daysForSegment(state.seg));
  const windowCounts = useOverbookingWindowCounts(orgId);
  const [subHire, setSubHire] = React.useState<OverbookingRowSource["subHire"] | null>(null);
  // `Sub-hire n short` (primary: every uncovered hard row; bulk: the selected ones): the shared batch dialog.
  const [batch, setBatch] = React.useState<PeakShort[] | null>(null);
  // A verb the caller cannot use is ABSENT, never disabled: each follows what its target page asks for
  // (Sub-hire writes a sub-hire order; Open model and Reorder land on pages gated by `model:read`).
  const canSubHire = useCanDo("subHire", "create");
  const canReadModels = useCanDo("model", "read");
  const canSchedule = useCanDo("asset", "read");
  const canPlanner = useCanDo("crew", "read");

  const all = React.useMemo(() => (data ? flattenBoard(data) : []), [data]);
  const shown = React.useMemo(() => rowsForState(all, state), [all, state]);
  const shortRows = uncoveredGearRows(all);
  const jobs = React.useMemo(() => jobOptions(all), [all]);
  // `Sub-hire n short`: ONE all-or-nothing write over the uncovered hard rows (`coverShortfallManyNative`, one Undo).
  const primary = canSubHire && shortRows.length > 0
    ? { label: `Sub-hire ${shortRows.length} short`, onSelect: () => setBatch(shortModelsOf(shortRows)) }
    : undefined;
  const byId = React.useMemo(() => new Map(all.map((r) => [r.id, r])), [all]);
  const bulk = (ids: string[]) => {
    const picked = ids.flatMap((id) => byId.get(id) ?? []);
    const short = uncoveredGearRows(picked);
    const jobIds = [...new Set(picked.flatMap((r) => r.jobs.map((j) => j.id)))];
    return buildOverbookingBulkActions({
      shortCount: short.length,
      onSubHire: canSubHire ? () => setBatch(shortModelsOf(short)) : undefined,
      jobCount: jobIds.length,
      onOpenJobs: () => jobIds.forEach((id) => window.open(`/projects/${id}`, "_blank", "noopener")),
    });
  };
  const rows = pageRows(shown, state.page).map((r) => ({
    ...overbookingRowOf(
      r,
      buildOverbookingActions({
        jobs: r.jobs,
        onOpenJob: (id) => router.push(`/projects/${id}`),
        onOpenModel: r.modelId && canReadModels ? () => router.push(`/assets/models/${r.modelId}`) : undefined,
        onSubHire: r.subHire && canSubHire ? () => setSubHire(r.subHire) : undefined,
        onReorder: r.group === "sale" && canReadModels ? () => router.push(`/assets/sales-stock?q=${encodeURIComponent(r.title)}`) : undefined,
      }),
    ),
    cells: r.jobs.length
      ? { jobs: <span className="flex flex-wrap gap-x-3">{r.jobs.map((j) => <JobLink key={j.id} id={j.id} number={j.projectNumber} />)}</span> }
      : undefined,
  }));

  return (
    <>
      <ListPage
        spec={OVERBOOKINGS_SPEC}
        title="Overbookings"
        titleMenu={gearListSwitchMenu("overbookings", router.push)}
        subline="Gear over capacity, and what covers it"
        noun="issues"
        bulkNoun="issue"
        searchPlaceholder="Search gear, job or crew"
        segments={overbookingSegments(state.seg, data ? all.length : undefined, windowCounts)}
        filters={overbookingFilters(jobs)}
        columns={OVERBOOKING_COLUMNS}
        primary={primary}
        pageMenu={buildOverbookingPageMenu({
          onSchedule: canSchedule ? () => router.push("/availability") : undefined,
          onPlanner: canPlanner ? () => router.push("/crew/planner") : undefined,
          onExport: () => downloadCsv(overbookingsCsv(shown), "overbookings-view.csv"),
          onPrint: () => window.print(),
        })}
        bulk={bulk}
        segmentEmpty={{ week: { title: "Nothing short this week", description: "No overbookings, crew gaps or pencilled clashes in the next 7 days." } }}
        rows={rows}
        total={shown.length}
        loading={isLoading}
        itemHeader={OVERBOOKING_ITEM_HEADER}
        itemSortKey={OVERBOOKING_ITEM_SORT_KEY}
        empty={{ title: "All clear", description: "No overbookings, no crew gaps, nothing pencilled that would collide in this window." }}
        toolbarExtra={<UrlSavedViewsMenu tableId="overbookings" spec={OVERBOOKINGS_SPEC} state={state} setState={setState} />}
      />
      <SubHireShortDialog models={batch} onClose={() => setBatch(null)} />
      {subHire && (
        <SubHireShortfallDialog
          open
          onOpenChange={(open) => !open && setSubHire(null)}
          modelName={subHire.modelName}
          shortfallQty={subHire.qty}
          projects={subHire.projects}
        />
      )}
    </>
  );
}
