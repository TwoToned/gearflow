"use server";

import type { BinLabel } from "@/components/locations/bin-labels-dialog";
import { callerSeesJobCost } from "@/lib/crew-pay-caller";
import { getConvexClient } from "@/lib/convex-client";
import { parseListState, type ListUrlSpec, type ListUrlState } from "@/lib/list-url-state";
import { requirePermission } from "@/lib/org-context";
import { walkPages, type Page, type ViewExport } from "@/lib/list-export-walk";
import { KITS_SPEC, kitsQueryArgs, kitsViewCsv, type KitSource } from "@/lib/list-views/kits";
import { LOCATIONS_SPEC, locationsQueryArgs, locationsViewCsv, type LocationSource } from "@/lib/list-views/locations";
import { MAINTENANCE_MONEY_SORTS, MAINTENANCE_SPEC, maintenanceQueryArgs, maintenanceViewCsv, withoutMaintenanceCost, type MaintenanceSource } from "@/lib/list-views/maintenance";
import { TEST_TAG_SPEC, testTagQueryArgs, testTagViewCsv, type TestTagSource } from "@/lib/list-views/test-tag";
import { SALES_STOCK_SPEC, salesStockQueryArgs, salesStockViewCsv, type SaleStockSource } from "@/lib/list-views/sales-stock";
import { CLIENTS_SPEC, CLIENT_MONEY_SORTS, SUPPLIERS_SPEC, SUPPLIER_MONEY_SORTS, clientQueryArgs, clientsCsv, supplierQueryArgs, suppliersCsv, withoutClientMoney, withoutSupplierMoney, type ClientSource, type SupplierSource } from "@/lib/list-views/people";
import { MODELS_SPEC, modelsQueryArgs, modelsViewCsv, type ModelSource } from "@/lib/list-views/models";
import { LABEL_ROW_CAP, EXPORT_PAGE_SIZE, listViewExportSchema, type ListViewExportInput } from "@/lib/validations/list-export";
import { api } from "../../convex/_generated/api";

/**
 * `Export this view (CSV)` for the gear lists (lists run 3), the same shape as `list-export.ts`: the server
 * rebuilds the filters from the list's own URL query string through the SAME spec and query-args builder the
 * page used, walks the list's own paginated Convex read (its gate and redaction apply), and puts every cell
 * through `toCsv`, the one formula guard. Read-only. Cost never leaves: no export carries a cost column.
 */

/** Parses the caller's input (R-8.6.2), checks the list's read permission and the view's state, then walks the whole view. */
async function walkView<T>(
  input: ListViewExportInput,
  resource: Parameters<typeof requirePermission>[0],
  spec: ListUrlSpec,
  read: (orgId: string, state: ListUrlState, now: number, page: number) => Promise<Page<T>>,
  cap?: number,
): Promise<{ rows: T[]; truncated: boolean; now: number }> {
  const { query, now } = listViewExportSchema.parse(input);
  const { organizationId } = await requirePermission(resource, "read");
  const state = parseListState(new URLSearchParams(query), spec);
  const out = await walkPages<T>((page) => read(organizationId, state, now, page), cap);
  return { ...out, now };
}

/**
 * These reads run with the SERVICE identity, which always sees money, so each export decides for its REAL caller
 * (`callerSeesJobCost`, THE job-cost rule): a money sort key is replaced by the list's default order (asc and desc
 * identical, so the order leaks nothing), a money-only segment reads as `all`, and money fields are stripped from
 * the rows before the CSV is formatted (ABSENT, never zero). Never trust the Convex-side redaction under this token.
 */
function moneySafeArgs<A extends { sortBy?: string; sortOrder?: "asc" | "desc"; segment?: string }>(args: A, shown: boolean, o: { sorts: readonly string[]; defaultSort: string; segment?: string }): A {
  if (shown) return args;
  const sortHidden = args.sortBy != null && o.sorts.includes(args.sortBy);
  return {
    ...args,
    ...(sortHidden ? { sortBy: o.defaultSort, sortOrder: "asc" as const } : {}),
    ...(o.segment && args.segment === o.segment ? { segment: undefined } : {}),
  };
}

const asPage = <T>(r: unknown) => r as Page<T>;

export async function exportModelsView(input: ListViewExportInput): Promise<ViewExport> {
  const shown = await callerSeesJobCost();
  const { rows, truncated } = await walkView<ModelSource>(input, "model", MODELS_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.modelsList.listPage, { orgId, ...moneySafeArgs(modelsQueryArgs(state, now), shown, { sorts: ["replacementCost"], defaultSort: "name" }), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: modelsViewCsv(rows), count: rows.length, truncated };
}

export async function exportKitsView(input: ListViewExportInput): Promise<ViewExport> {
  const shown = await callerSeesJobCost();
  const { rows, truncated } = await walkView<KitSource>(input, "kit", KITS_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.kitsList.listPage, { orgId, ...moneySafeArgs(kitsQueryArgs(state, now), shown, { sorts: ["purchasePrice"], defaultSort: "assetTag" }), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: kitsViewCsv(rows), count: rows.length, truncated };
}

const readLocations = async (orgId: string, state: ListUrlState, _now: number, page: number) =>
  asPage<LocationSource>(await (await getConvexClient()).query(api.locationsList.listPage, { orgId, ...locationsQueryArgs(state), page, pageSize: EXPORT_PAGE_SIZE }));

export async function exportLocationsView(input: ListViewExportInput): Promise<ViewExport> {
  const { rows, truncated, now } = await walkView<LocationSource>(input, "location", LOCATIONS_SPEC, readLocations);
  return { csv: locationsViewCsv(rows, now), count: rows.length, truncated };
}

/** `Print bin labels for this view`: every location in the view, as the bin-label dialog takes them (capped at one sheet). */
export async function labelsLocationsView(input: ListViewExportInput): Promise<{ labels: BinLabel[]; truncated: boolean }> {
  const { rows, truncated } = await walkView<LocationSource>(input, "location", LOCATIONS_SPEC, readLocations, LABEL_ROW_CAP);
  return { labels: rows.map((l) => ({ id: l.id, name: l.name, printed: l.labelState === "printed" })), truncated };
}

export async function exportMaintenanceView(input: ListViewExportInput): Promise<ViewExport> {
  const shown = await callerSeesJobCost();
  const { rows, truncated } = await walkView<MaintenanceSource>(input, "maintenance", MAINTENANCE_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.maintenanceList.listPage, { orgId, ...moneySafeArgs(maintenanceQueryArgs(state, now), shown, { sorts: MAINTENANCE_MONEY_SORTS, defaultSort: "scheduledDate" }), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: maintenanceViewCsv(shown ? rows : rows.map(withoutMaintenanceCost), shown), count: rows.length, truncated };
}

/** The export uses the server's default due-soon horizon (the org's own setting is a page-side read). */
export async function exportTestTagView(input: ListViewExportInput): Promise<ViewExport> {
  const { rows, truncated } = await walkView<TestTagSource>(input, "testTag", TEST_TAG_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.testTagList.listPage, { orgId, ...testTagQueryArgs(state, now, undefined), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: testTagViewCsv(rows), count: rows.length, truncated };
}

export async function exportSalesStockView(input: ListViewExportInput): Promise<ViewExport> {
  const { rows, truncated } = await walkView<SaleStockSource>(input, "model", SALES_STOCK_SPEC, async (orgId, state, _now, page) =>
    asPage(await (await getConvexClient()).query(api.modelsList.saleStockPage, { orgId, ...salesStockQueryArgs(state), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: salesStockViewCsv(rows), count: rows.length, truncated };
}

export async function exportClientsView(input: ListViewExportInput): Promise<ViewExport> {
  const shown = await callerSeesJobCost();
  // `Overdue invoices` is a money segment: it reads as `all` for a caller without the job-cost line.
  const { rows, truncated } = await walkView<ClientSource>(input, "client", CLIENTS_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.peopleLists.clientPage, { orgId, ...moneySafeArgs(clientQueryArgs(state, now), shown, { sorts: CLIENT_MONEY_SORTS, defaultSort: "openJobs", segment: "overdue" }), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: clientsCsv(shown ? rows : rows.map(withoutClientMoney), shown), count: rows.length, truncated };
}

export async function exportSuppliersView(input: ListViewExportInput): Promise<ViewExport> {
  const shown = await callerSeesJobCost();
  const { rows, truncated } = await walkView<SupplierSource>(input, "supplier", SUPPLIERS_SPEC, async (orgId, state, now, page) =>
    asPage(await (await getConvexClient()).query(api.peopleLists.supplierPage, { orgId, ...moneySafeArgs(supplierQueryArgs(state, now), shown, { sorts: SUPPLIER_MONEY_SORTS, defaultSort: "name" }), page, pageSize: EXPORT_PAGE_SIZE })),
  );
  return { csv: suppliersCsv(shown ? rows : rows.map(withoutSupplierMoney), shown), count: rows.length, truncated };
}
