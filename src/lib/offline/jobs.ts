/**
 * What offline warehouse mode keeps about a job: a deliberately small projection of the warehouse reads
 * (`warehouseList.bundle`, `warehouseDetail.bundle`), made on the device right after the read. The live read
 * already applies the org and permission guards and the cost redaction; this projection then drops everything
 * the offline screens don't show (prices, contacts, notes, addresses), so the disk holds only what the
 * warehouse needs to pick, check out and check in. `docs/pii-inventory.md` lists these fields.
 */

import type { FloorJob } from "@/lib/warehouse-floor";
import type { NativeWarehouseProject } from "@/lib/warehouse-detail-reconstruct";
import type { LineItem } from "@/components/warehouse/warehouse-types";

interface OfflineUnit {
  tag: string | null;
  status: string;
  prepStatus: string | null;
}

export interface OfflineLine {
  id: string;
  name: string;
  quantity: number;
  status: string;
  prepStatus: string | null;
  isKitChild: boolean;
  parentLineItemId: string | null;
  kitId: string | null;
  /** The line's own tag (a kit, a single asset or a bulk asset), when it has one. */
  tag: string | null;
  units: OfflineUnit[];
}

export interface OfflineJob {
  id: string;
  name: string;
  projectNumber: string;
  status: string;
  clientName: string | null;
  start: number | null;
  end: number | null;
  /** The version every scan saved offline carries; the server refuses a scan whose version moved. */
  liveVersionId: string | null;
  lines: OfflineLine[];
  syncedAt: number;
}

export interface OfflineJobSummary {
  id: string;
  name: string;
  projectNumber: string;
  status: string;
  clientName: string | null;
  start: number | null;
  end: number | null;
  stage: string | null;
}

export interface OfflineJobIndex {
  jobs: OfflineJobSummary[];
  syncedAt: number;
}

type DateLike = number | string | Date | null | undefined;

function ms(d: DateLike): number | null {
  if (d === null || d === undefined || d === "") return null;
  const n = d instanceof Date ? d.getTime() : typeof d === "number" ? d : Date.parse(d);
  return Number.isFinite(n) ? n : null;
}

/** The floor reads the gear-committed window first and falls back to the rental pair (project-window.ts). */
function jobWindow(j: Pick<FloorJob, "projectStartDate" | "projectEndDate" | "rentalStartDate" | "rentalEndDate">) {
  return {
    start: ms(j.projectStartDate as DateLike) ?? ms(j.rentalStartDate as DateLike),
    end: ms(j.projectEndDate as DateLike) ?? ms(j.rentalEndDate as DateLike),
  };
}

export function toOfflineSummary(j: FloorJob): OfflineJobSummary {
  const { start, end } = jobWindow(j);
  return {
    id: j.id,
    name: j.name,
    projectNumber: j.projectNumber,
    status: j.status,
    clientName: j.client?.name ?? null,
    start,
    end,
    stage: typeof j.stage === "string" ? j.stage : null,
  };
}

/** The warehouse page's own line shape (the same reconstruction it renders). */
type Line = LineItem;

function lineName(l: Line): string {
  return l.kit?.name ?? l.model?.name ?? l.description ?? "Item";
}

function flatten(lines: Line[]): Line[] {
  const out: Line[] = [];
  const walk = (ls: Line[]) => {
    for (const l of ls) {
      out.push(l);
      walk((l.childLineItems ?? []) as Line[]);
    }
  };
  walk(lines);
  return out;
}

function lineTag(l: Line): string | null {
  return l.kit?.assetTag ?? l.asset?.assetTag ?? l.bulkAsset?.assetTag ?? null;
}

function toOfflineUnit(u: NonNullable<Line["units"]>[number]): OfflineUnit {
  return { tag: u.asset?.assetTag ?? u.bulkAsset?.assetTag ?? null, status: u.status, prepStatus: u.prepStatus ?? null };
}

function toOfflineLine(l: Line): OfflineLine {
  return {
    id: l.id,
    name: lineName(l),
    quantity: l.quantity,
    status: l.status,
    prepStatus: l.prepStatus ?? null,
    isKitChild: l.isKitChild,
    parentLineItemId: l.parentLineItemId ?? null,
    kitId: l.kitId ?? null,
    tag: lineTag(l),
    units: (l.units ?? []).map(toOfflineUnit),
  };
}

export function toOfflineJob(p: NativeWarehouseProject, summary: OfflineJobSummary, syncedAt: number): OfflineJob {
  return {
    ...summary,
    liveVersionId: p.liveVersionId ?? null,
    // Gear only: sale items and services aren't picked by scan.
    lines: flatten(p.lineItems as unknown as Line[]).filter((l) => l.type === "EQUIPMENT" || !!l.kitId).map(toOfflineLine),
    syncedAt,
  };
}

/** The line a scanned tag belongs to on this job, or null. Tags compare case-insensitively, trimmed. */
export function findLineByTag(job: OfflineJob, raw: string): OfflineLine | null {
  const t = raw.trim().toUpperCase();
  if (!t) return null;
  return (
    job.lines.find((l) => l.tag?.toUpperCase() === t) ??
    job.lines.find((l) => l.units.some((u) => u.tag?.toUpperCase() === t)) ??
    null
  );
}
