"use server";

import { getConvexClient } from "@/lib/convex-client";
import { parseListState } from "@/lib/list-url-state";
import { requirePermission } from "@/lib/org-context";
import { walkPages, type Page, type ViewExport } from "@/lib/list-export-walk";
import { KITS_SPEC, kitsQueryArgs, kitsViewCsv, type KitSource } from "@/lib/list-views/kits";
import { MODELS_SPEC, modelsQueryArgs, modelsViewCsv, type ModelSource } from "@/lib/list-views/models";
import { EXPORT_PAGE_SIZE, listViewExportSchema, type ListViewExportInput } from "@/lib/validations/list-export";
import { api } from "../../convex/_generated/api";

/**
 * `Export this view (CSV)` for the gear lists (lists run 3), the same shape as `list-export.ts`: the server
 * rebuilds the filters from the list's own URL query string through the SAME spec and query-args builder the
 * page used, walks the list's own paginated Convex read (its gate and redaction apply), and puts every cell
 * through `toCsv`, the one formula guard. Read-only. Cost never leaves: no export carries a cost column.
 */
export async function exportModelsView(input: ListViewExportInput): Promise<ViewExport> {
  const { query, now } = listViewExportSchema.parse(input);
  const { organizationId } = await requirePermission("model", "read");
  const args = modelsQueryArgs(parseListState(new URLSearchParams(query), MODELS_SPEC), now);
  const convex = await getConvexClient();
  const { rows, truncated } = await walkPages<ModelSource>(
    async (page) => (await convex.query(api.modelsList.listPage, { orgId: organizationId, ...args, page, pageSize: EXPORT_PAGE_SIZE })) as unknown as Page<ModelSource>,
  );
  return { csv: modelsViewCsv(rows), count: rows.length, truncated };
}

export async function exportKitsView(input: ListViewExportInput): Promise<ViewExport> {
  const { query, now } = listViewExportSchema.parse(input);
  const { organizationId } = await requirePermission("kit", "read");
  const args = kitsQueryArgs(parseListState(new URLSearchParams(query), KITS_SPEC), now);
  const convex = await getConvexClient();
  const { rows, truncated } = await walkPages<KitSource>(
    async (page) => (await convex.query(api.kitsList.listPage, { orgId: organizationId, ...args, page, pageSize: EXPORT_PAGE_SIZE })) as unknown as Page<KitSource>,
  );
  return { csv: kitsViewCsv(rows), count: rows.length, truncated };
}
