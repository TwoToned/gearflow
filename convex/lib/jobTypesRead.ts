import { ConvexError } from "convex/values";
import type { DatabaseReader } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { MAX_JOB_TYPE_ROWS, resolveJobTypes, type JobType } from "./jobTypes";

/**
 * The ctx side of job types (`convex/lib/jobTypes.ts` is the pure side): the org's rows, its resolved list,
 * and THE gate every write that sets a job's type goes through.
 */

/** The org's `jobTypes` rows (bounded: the write refuses past `MAX_JOB_TYPE_ROWS`). */
export async function loadJobTypeRows(ctx: { db: DatabaseReader }, orgId: string): Promise<Doc<"jobTypes">[]> {
  const rows = await ctx.db.query("jobTypes").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).take(MAX_JOB_TYPE_ROWS + 1);
  return rows.filter((r) => r.organizationId === orgId);
}

/** The org's whole list (built-ins with overrides, then its own types). */
export async function loadJobTypes(ctx: { db: DatabaseReader }, orgId: string): Promise<JobType[]> {
  return resolveJobTypes(await loadJobTypeRows(ctx, orgId));
}

/** The org's row for one key (an override or a custom type), or `null`. */
export async function loadJobTypeRow(ctx: { db: DatabaseReader }, orgId: string, key: string): Promise<Doc<"jobTypes"> | null> {
  const row = await ctx.db
    .query("jobTypes")
    .withIndex("by_organizationId_key", (q) => q.eq("organizationId", orgId).eq("key", key))
    .first();
  return row && row.organizationId === orgId ? row : null;
}

/** A key in the org's list (in it now or removed), else `JOB_TYPE_UNKNOWN`. */
export async function assertJobTypeKnown(ctx: { db: DatabaseReader }, orgId: string, key: string): Promise<JobType> {
  const found = (await loadJobTypes(ctx, orgId)).find((t) => t.key === key);
  if (!found) throw new ConvexError({ code: "JOB_TYPE_UNKNOWN", message: "That job type isn't in this organization's list." });
  return found;
}

/**
 * THE gate for setting a job's type (create, edit, API/MCP, Mira): the key must be in the org's list, and a
 * REMOVED type may only stay on a job that already has it (`current`), never be newly given to one.
 * `type` absent = no change, nothing to check.
 */
export async function assertJobTypeAssignable(
  ctx: { db: DatabaseReader },
  orgId: string,
  type: unknown,
  current?: string | null,
): Promise<void> {
  if (type === undefined || type === null) return;
  if (typeof type !== "string") throw new ConvexError({ code: "INVALID_FIELD", message: "A job's type must be text." });
  if (type === current) return;
  const found = await assertJobTypeKnown(ctx, orgId, type);
  if (found.archived) {
    throw new ConvexError({ code: "JOB_TYPE_REMOVED", message: `${found.label} was removed from the job types, so it can't be given to a job.` });
  }
}
