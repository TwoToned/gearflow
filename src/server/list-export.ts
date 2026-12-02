"use server";

import { getConvexClient } from "@/lib/convex-client";
import { callerSeesJobCost, jobCostSortAllowed } from "@/lib/crew-pay-caller";
import { parseListState } from "@/lib/list-url-state";
import { requirePermission } from "@/lib/org-context";
import { assetLabels, assetsQueryArgs, assetsViewCsv, ASSETS_SPEC, type AssetSource } from "@/lib/list-views/assets";
import { JOBS_SPEC, jobsCsv, jobsQueryArgs, type JobSource } from "@/lib/list-views/jobs";
import type { ModelLabel } from "@/lib/model-labels";
import { EXPORT_PAGE_SIZE, EXPORT_ROW_CAP, LABEL_ROW_CAP, listViewExportSchema, type ListViewExportInput } from "@/lib/validations/list-export";
import { api } from "../../convex/_generated/api";

/**
 * `Export this view (CSV)` for the Jobs and Assets lists (list-pages run 2): EVERY row matching the list's
 * current filters, not just the page on screen. The server rebuilds the filters from the list's own URL query
 * string through the SAME spec and query-args builder the page used, so the export and the list cannot disagree,
 * and walks the list's own paginated Convex read (the same gate, the same redaction). Every cell goes through
 * `toCsv`, the one formula-injection guard. Read-only: nothing is written and nothing is logged.
 *
 * `truncated` is set when the view holds more than EXPORT_ROW_CAP rows; the file then holds the first
 * EXPORT_ROW_CAP and the caller says so, never a silently short file.
 */
export interface ViewExport {
  csv: string;
  count: number;
  truncated: boolean;
}

/** A `Print labels for this view` result: the labels to print, and whether the view held more than the sheet cap. */
export interface ViewLabels {
  labels: ModelLabel[];
  truncated: boolean;
}

interface Page<T> {
  items: T[];
  total: number;
}

async function walk<T>(fetchPage: (page: number) => Promise<Page<T>>): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 1; rows.length < EXPORT_ROW_CAP; page++) {
    const r = await fetchPage(page);
    rows.push(...r.items);
    if (r.items.length === 0 || rows.length >= r.total) return { rows, truncated: false };
  }
  return { rows: rows.slice(0, EXPORT_ROW_CAP), truncated: true };
}

export async function exportJobsView(input: ListViewExportInput): Promise<ViewExport> {
  const { query, now } = listViewExportSchema.parse(input);
  const { organizationId } = await requirePermission("project", "read");
  const state = parseListState(new URLSearchParams(query), JOBS_SPEC);
  const args = jobsQueryArgs(state, now);
  const seesCost = await callerSeesJobCost();
  // A job-cost field is not a sort key for a caller who cannot see it (the Convex read applies the same rule).
  const sortBy = jobCostSortAllowed(args.sortBy, seesCost) ? args.sortBy : "rentalStartDate";
  const convex = await getConvexClient();
  const { rows, truncated } = await walk<JobSource>(
    async (page) => (await convex.query(api.projects.listPage, { orgId: organizationId, ...args, sortBy, page, pageSize: EXPORT_PAGE_SIZE })) as unknown as Page<JobSource>,
  );
  return { csv: jobsCsv(rows), count: rows.length, truncated };
}

/** Every row of the Assets table's current view (the mixed read, walked page by page). */
async function walkAssetsView(input: ListViewExportInput, cap = EXPORT_ROW_CAP) {
  const { query, now } = listViewExportSchema.parse(input);
  const { organizationId } = await requirePermission("asset", "read");
  const state = parseListState(new URLSearchParams(query), ASSETS_SPEC);
  const args = assetsQueryArgs(state, now);
  const convex = await getConvexClient();
  const out = await walk<AssetSource>(async (page) => {
    const r = await convex.query(api.assetsMixed.listPage, { orgId: organizationId, ...args, page, pageSize: EXPORT_PAGE_SIZE });
    return { items: r.rows as unknown as AssetSource[], total: r.total };
  });
  return { rows: out.rows.slice(0, cap), truncated: out.truncated || out.rows.length > cap };
}

export async function exportAssetsView(input: ListViewExportInput): Promise<ViewExport> {
  const { rows, truncated } = await walkAssetsView(input);
  return { csv: assetsViewCsv(rows), count: rows.length, truncated };
}

/** `Print labels for this view`: the tag and caption of every row in the view (capped at LABEL_ROW_CAP). */
export async function labelsAssetsView(input: ListViewExportInput): Promise<ViewLabels> {
  const { rows, truncated } = await walkAssetsView(input, LABEL_ROW_CAP);
  return { labels: assetLabels(rows), truncated };
}
