/**
 * Paperwork readiness, server side (owner decision 2026-12-02): each job TYPE lists the
 * FILE categories it needs on file (`jobTypePaperwork`); a job is paperwork-ready when its
 * Files hold at least one file in each. The list is stored, the verdict is DERIVED on read
 * (`projectReadiness.forProject`) and never kept anywhere else (R-3.1).
 *
 * The categories are the existing `ProjectMediaType` values a person can give an uploaded
 * file (`src/lib/file-category.ts`). `OTHER` is not a requirement anyone can mean, and
 * `QUOTE` / `INVOICE` are the Finance documents' own stored bytes, not uploads.
 */
import type { QueryCtx } from "../_generated/server";

export const PAPERWORK_CATEGORIES = ["FLOOR_PLAN", "SITE_MAP", "CLIENT_BRIEF", "RISK_ASSESSMENT", "CONTRACT", "CAD", "PHOTO"] as const;
export type PaperworkCategory = (typeof PAPERWORK_CATEGORIES)[number];

/** The most media rows one readiness read scans; a cut makes the row `unknown`, never a pass. */
export const PAPERWORK_SCAN_CAP = 200;

const isCategory = (c: string): c is PaperworkCategory => (PAPERWORK_CATEGORIES as readonly string[]).includes(c);

/** The allow-listed categories, de-duplicated, in the ONE canonical order (so equal sets compare equal). */
export function canonicalCategories(input: readonly string[]): { ok: PaperworkCategory[]; rejected: string[] } {
  const rejected = [...new Set(input.filter((c) => !isCategory(c)))];
  const ok = PAPERWORK_CATEGORIES.filter((c) => input.includes(c));
  return { ok, rejected };
}

/** What a job's paperwork row needs: the type's required categories and which of them the job's Files already cover. */
export interface PaperworkReadiness {
  required: string[];
  /** The required categories with at least one real file on this job. */
  onFile: string[];
  /** The scan hit its cap; a missing category may be further back. */
  truncated: boolean;
}

const NONE: PaperworkReadiness = { required: [], onFile: [], truncated: false };

/** The org's required categories for one job type (empty = no requirement). */
export async function requiredForType(ctx: QueryCtx, orgId: string, projectType: string): Promise<string[]> {
  const row = await ctx.db
    .query("jobTypePaperwork")
    .withIndex("by_organizationId_projectType", (q) => q.eq("organizationId", orgId).eq("projectType", projectType as never))
    .first();
  return row?.categories ?? [];
}

/**
 * The paperwork row's input for ONE job. Org-checked row by row (`by_projectId` and `by_cuid` are
 * global). A media row whose stored file is gone does not count, exactly as the Files list drops it.
 */
export async function readPaperwork(ctx: QueryCtx, orgId: string, project: { id: string; type?: string }): Promise<PaperworkReadiness> {
  if (!project.type) return NONE;
  const required = await requiredForType(ctx, orgId, project.type);
  if (required.length === 0) return NONE;

  const media = await ctx.db.query("projectMedia").withIndex("by_projectId", (q) => q.eq("projectId", project.id)).take(PAPERWORK_SCAN_CAP + 1);
  const onFile = new Set<string>();
  for (const m of media.slice(0, PAPERWORK_SCAN_CAP)) {
    const type = m.type ?? "OTHER";
    if (m.organizationId !== orgId || !required.includes(type) || onFile.has(type)) continue;
    const file = await ctx.db.query("fileUploads").withIndex("by_cuid", (q) => q.eq("id", m.fileId)).first();
    if (file && file.organizationId === orgId) onFile.add(type);
  }
  return { required, onFile: required.filter((c) => onFile.has(c)), truncated: media.length > PAPERWORK_SCAN_CAP };
}
