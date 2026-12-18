/**
 * A scan on the offline job screen (FEATUREDOCS/87): check the tag against this device's copy of the job,
 * then hand it to the SAME durable scan intake the online job page uses (`src/lib/scan-intake.ts`). The
 * intake replays it through `scanIntake.commit` when the job page is next open online, where every server
 * gate runs again; this check only stops scans that would certainly be refused.
 */

import { findLineByTag, type OfflineJob, type OfflineLine } from "./jobs";
import type { SavedScan } from "@/lib/scan-intake";

export type OfflineScanMode = SavedScan["operation"];

export const OFFLINE_MODE_WORDS: Record<OfflineScanMode, string> = {
  prep: "Pick",
  deploy: "Check out",
  return: "Check in",
};

export type OfflineScanCheck = { ok: true; line: OfflineLine } | { ok: false; message: string };

export function checkOfflineScan(job: OfflineJob, raw: string, mode: OfflineScanMode): OfflineScanCheck {
  const tag = raw.trim();
  if (!tag) return { ok: false, message: "Scan or type a barcode." };
  if (!job.liveVersionId) return { ok: false, message: "This job has no live version yet. Scan it when you're back online." };
  const line = findLineByTag(job, tag);
  if (!line) return { ok: false, message: `${tag} isn't on this job.` };
  if (line.isKitChild && mode !== "prep") return { ok: false, message: `${tag} is in a kit. Scan the kit's own barcode.` };
  return { ok: true, line };
}

/** The scope a saved scan carries: the device copy's user and org, this job and its live version. */
export function offlineScanScope(vaultScope: string, job: OfflineJob) {
  const [userId, orgId] = vaultScope.split(":");
  return { orgId: orgId ?? "", userId: userId ?? "", projectId: job.id, expectedVersionId: job.liveVersionId ?? undefined };
}
