import { mutation } from "./_generated/server";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { requireOrgPermission } from "./lib/auth";
import {
  coverBatchArgs,
  coverBatchReturns,
  coverShortfallBatch,
  undoBatchArgs,
  undoBatchReturns,
  undoShortfallBatch,
} from "./lib/subHireCoverBatch";

/**
 * Bulk `Sub-hire n short` from the Schedule (UX Phase 18, spec §9o.5): ONE write that covers every
 * short model's shortfall on every job that causes it. A thin wrapper over the shared batch core in
 * `convex/lib/subHireCoverBatch.ts` (which the Overbookings batch will reuse), itself a composition
 * of `coverShortfallNative` / `undoShortfallNative`.
 *
 * The permission calls below repeat the core's on purpose: the API registry derives an operation's
 * scopes by reading the guards in THIS file, so a guard that lives only in the lib would leave the
 * operation scope-less (and unreachable). Each is idempotent and cheap.
 */
export const coverShortfallManyNative = mutation({
  returns: coverBatchReturns,
  args: coverBatchArgs,
  handler: async (ctx, a) => {
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "subHire", "create");
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    return coverShortfallBatch(ctx, a);
  },
});

export const undoShortfallManyNative = mutation({
  returns: undoBatchReturns,
  args: undoBatchArgs,
  handler: async (ctx, a) => {
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    return undoShortfallBatch(ctx, a);
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Composite of `coverShortfallNative` per job: trims stock lines AND creates supplier orders.
  coverShortfallManyNative: { danger: "high" },
  // Deletes items (and the orders the covers created) and raises line quantities back.
  undoShortfallManyNative: { danger: "high" },
};
