import type { PeakShort } from "@/lib/schedule-gear-short";

/** What the operator typed for ONE short model in the bulk `Sub-hire n short` dialog (strings, as the inputs hold them). */
export interface ModelCoverDraft {
  supplierId: string;
  unitCost: string;
  pricingType: "FLAT" | "PER_DAY" | "PER_WEEK" | "PER_HOUR";
  duration: string;
}

const num = (s: string): number | null => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));

/** A model is ready when it has a supplier, a non-negative cost, a whole duration >= 1 and at least one job to cover. */
export function isDraftReady(d: ModelCoverDraft, m: PeakShort): boolean {
  const cost = num(d.unitCost);
  const dur = num(d.duration);
  return !!d.supplierId && cost != null && cost >= 0 && dur != null && Number.isInteger(dur) && dur >= 1 && m.jobs.some((j) => j.qty > 0);
}

/**
 * The write's `models` argument: one entry per short model, its jobs each carrying that job's own shortfall
 * (the board's sweep, never the model's peak). A job with nothing short is not sent.
 */
export function coverPayload(models: PeakShort[], draftOf: (modelId: string) => ModelCoverDraft) {
  return models.map((m) => {
    const d = draftOf(m.modelId);
    return {
      modelId: m.modelId,
      supplierId: d.supplierId,
      pricingType: d.pricingType,
      unitCost: num(d.unitCost) ?? 0,
      duration: num(d.duration) ?? 1,
      jobs: m.jobs.filter((j) => j.qty > 0).map((j) => ({ projectId: j.id, quantity: j.qty })),
    };
  });
}
