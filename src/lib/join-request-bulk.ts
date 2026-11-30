/**
 * Bulk Approve / Reject over join requests (spec §9k.5). No new write: it loops the existing per-request
 * server action, keeps going past a failure, and reports exactly what happened so the toast can name the rest.
 */
export interface BulkOutcome {
  done: string[];
  failed: { id: string; message: string }[];
}

export async function runJoinBulk(ids: string[], write: (id: string) => Promise<unknown>): Promise<BulkOutcome> {
  const out: BulkOutcome = { done: [], failed: [] };
  for (const id of ids) {
    try {
      await write(id);
      out.done.push(id);
    } catch (e) {
      out.failed.push({ id, message: e instanceof Error ? e.message : "Failed" });
    }
  }
  return out;
}

/** `Approved 3 requests` / `Approved 2 of 3 requests · 1 failed`. */
export function joinBulkSummary(verb: "Approved" | "Rejected", total: number, o: BulkOutcome): string {
  const noun = total === 1 ? "request" : "requests";
  return o.failed.length === 0 ? `${verb} ${o.done.length} ${noun}` : `${verb} ${o.done.length} of ${total} ${noun} · ${o.failed.length} failed`;
}
