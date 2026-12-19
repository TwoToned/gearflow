/**
 * Sync down for offline warehouse mode (FEATUREDOCS/87): copy the warehouse jobs in the sync window onto the
 * device, through the SAME reads the warehouse screens use online (`warehouseList.bundle` for the list,
 * `warehouseDetail.bundle` per job). Those reads run the org check, the permission guard and the cost
 * redaction, so nothing the user can't see online reaches the disk; `toOfflineJob` then keeps only what the
 * offline screens show.
 *
 * v1 takes a fresh copy of each job (a snapshot), not a delta stream: the warehouse pipeline is tens of jobs,
 * and a snapshot can't drift from the live read. A job that leaves the window or the pipeline is removed from
 * the device on the next sync (the tombstone).
 */

import { inSyncWindow, OFFLINE_MAX_JOBS, startMs } from "./policy";
import { toOfflineJob, toOfflineSummary, type OfflineJobIndex } from "./jobs";
import type { OfflineVault } from "./vault";
import type { FloorJob } from "@/lib/warehouse-floor";
import type { NativeWarehouseProject } from "@/lib/warehouse-detail-reconstruct";

export const JOB_INDEX = "jobs";
export const jobRecord = (id: string) => `job:${id}`;

export interface SyncDeps {
  vault: OfflineVault;
  /** The warehouse list (`warehouseList.bundle`); null when the read was refused. */
  fetchList: () => Promise<FloorJob[] | null>;
  /** One job's warehouse read, reconstructed; null when missing or not permitted. */
  fetchJob: (id: string) => Promise<NativeWarehouseProject | null>;
  now?: number;
  concurrency?: number;
}

export interface SyncResult {
  jobs: number;
  removed: number;
  failed: number;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

export async function syncWarehouseDown({ vault, fetchList, fetchJob, now = Date.now(), concurrency = 3 }: SyncDeps): Promise<SyncResult> {
  const list = await fetchList();
  if (!list) throw new Error("The warehouse list could not be read.");
  const summaries = list
    .map(toOfflineSummary)
    .filter((s) => inSyncWindow(s.start, s.end, now))
    .sort((a, b) => startMs(a.start) - startMs(b.start))
    .slice(0, OFFLINE_MAX_JOBS);

  const kept = new Set<string>();
  let failed = 0;
  await mapLimit(summaries, concurrency, async (s) => {
    try {
      const p = await fetchJob(s.id);
      if (!p) return; // missing or not permitted: not kept
      await vault.write(jobRecord(s.id), toOfflineJob(p, s, now));
      kept.add(s.id);
    } catch {
      failed += 1;
      // A job that failed this time keeps its last copy, if any.
      if ((await vault.names("job:")).includes(jobRecord(s.id))) kept.add(s.id);
    }
  });

  const index: OfflineJobIndex = { jobs: summaries.filter((s) => kept.has(s.id)), syncedAt: now };
  await vault.write(JOB_INDEX, index);

  let removed = 0;
  for (const name of await vault.names("job:")) {
    if (!kept.has(name.slice("job:".length))) {
      await vault.remove(name);
      removed += 1;
    }
  }
  await vault.touchOnline(now);
  return { jobs: kept.size, removed, failed };
}
