/**
 * Ctx-side reads for Internal lines (the pure rule is `internalLine.ts`). The version's rows are loaded
 * org + project checked (`by_versionId` is not org-scoped), then handed to `buildInternalIndex`.
 */
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { versionRows } from "./versionScope";
import { buildInternalIndex } from "./internalLine";

export interface VersionRows {
  lines: Doc<"projectLineItems">[];
  groups: Doc<"projectGroups">[];
  categories: Doc<"projectCategories">[];
}

export async function loadVersionRows(ctx: QueryCtx | MutationCtx, versionId: string, orgId: string, projectId: string): Promise<VersionRows> {
  const mine = <T extends { organizationId: string; projectId: string }>(r: T) => r.organizationId === orgId && r.projectId === projectId;
  const [lines, groups, categories] = await Promise.all([
    versionRows(ctx, "projectLineItems", versionId),
    versionRows(ctx, "projectGroups", versionId),
    versionRows(ctx, "projectCategories", versionId),
  ]);
  return { lines: lines.filter(mine), groups: groups.filter(mine), categories: categories.filter(mine) };
}

export const internalIndexOf = (r: VersionRows) => buildInternalIndex(r.lines, r.groups, r.categories);

/** Is this line Internal by ANY source (own flag, group, category, kit parent)? Reads the line's version. */
export async function isLineEffectivelyInternal(ctx: QueryCtx | MutationCtx, line: Doc<"projectLineItems">): Promise<boolean> {
  if (line.internal === true) return true;
  if (!line.versionId) return false;
  const rows = await loadVersionRows(ctx, line.versionId, line.organizationId, line.projectId);
  return internalIndexOf(rows).line(line.id).internal;
}

/** An Optional line is offered to the client, so it can't be Internal (one refusal, `INTERNAL_OPTIONAL_CONFLICT`). */
export async function assertMayBeOptional(ctx: QueryCtx | MutationCtx, line: Doc<"projectLineItems">): Promise<void> {
  if (!(await isLineEffectivelyInternal(ctx, line))) return;
  throw new ConvexError({
    code: "INTERNAL_OPTIONAL_CONFLICT",
    message: "An Internal item is never offered to the client, so it can't be Optional. Make it client-facing first.",
  });
}
