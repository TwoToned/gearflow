import { mutation } from "./_generated/server";
import type { AgentOpsAnnotations } from "./lib/agentOps";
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
 */
export const coverShortfallManyNative = mutation({
  returns: coverBatchReturns,
  args: coverBatchArgs,
  handler: (ctx, a) => coverShortfallBatch(ctx, a),
});

export const undoShortfallManyNative = mutation({
  returns: undoBatchReturns,
  args: undoBatchArgs,
  handler: (ctx, a) => undoShortfallBatch(ctx, a),
});

export const agentOps: AgentOpsAnnotations = {
  // Composite of `coverShortfallNative` per job: trims stock lines AND creates supplier orders.
  coverShortfallManyNative: { danger: "high" },
  // Deletes items (and the orders the covers created) and raises line quantities back.
  undoShortfallManyNative: { danger: "high" },
};
