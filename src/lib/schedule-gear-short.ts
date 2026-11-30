import { shortfallsOn, type GearData, type GearRow } from "@/lib/schedule-gear";

/** A model's worst hard shortfall in the grid and the jobs that cause it (the Gear row ⋯ and the bulk bar read this). */
export interface PeakShort {
  modelId: string;
  name: string;
  qty: number;
  dayStart: number;
  /** Each job the board's sweep leaves short on that day, with its own shortfall. */
  jobs: { id: string; name: string; projectNumber: string; qty: number }[];
}

/** Null when no readable day of the model is hard-short (an unchecked cell is never counted). */
export function peakShort(row: GearRow, data: Pick<GearData, "dayStarts">): PeakShort | null {
  let best = -1;
  let bestQty = 0;
  row.cells.forEach((c, i) => {
    if (!c.unknown && c.short > bestQty) {
      bestQty = c.short;
      best = i;
    }
  });
  if (best < 0) return null;
  const dayStart = data.dayStarts[best];
  const byId = new Map(row.claims.map((c) => [c.projectId, c]));
  const jobs = shortfallsOn(row, dayStart).flatMap((o) => {
    const c = byId.get(o.projectId);
    return c ? [{ id: c.projectId, name: c.name, projectNumber: c.projectNumber, qty: o.qty }] : [];
  });
  return { modelId: row.modelId, name: row.name, qty: bestQty, dayStart, jobs };
}
