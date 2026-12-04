import { describe, expect, it } from "vitest";

import type { PeakShort } from "@/lib/schedule-gear-short";
import { coverPayload, isDraftReady, type ModelCoverDraft } from "./schedule-sub-hire-batch";

const model: PeakShort = {
  modelId: "m1",
  name: "EM4",
  qty: 2,
  dayStart: 0,
  jobs: [
    { id: "p1", name: "A", projectNumber: "1", qty: 2 },
    { id: "p2", name: "B", projectNumber: "2", qty: 0 },
  ],
};
const draft = (o: Partial<ModelCoverDraft> = {}): ModelCoverDraft => ({ supplierId: "s1", unitCost: "40", pricingType: "FLAT", duration: "1", ...o });

describe("schedule bulk sub-hire", () => {
  it("is ready only with a supplier, a non-negative cost and a whole duration", () => {
    expect(isDraftReady(draft(), model)).toBe(true);
    expect(isDraftReady(draft({ supplierId: "" }), model)).toBe(false);
    expect(isDraftReady(draft({ unitCost: "" }), model)).toBe(false);
    expect(isDraftReady(draft({ unitCost: "-1" }), model)).toBe(false);
    expect(isDraftReady(draft({ duration: "1.5" }), model)).toBe(false);
    expect(isDraftReady(draft(), { ...model, jobs: [] })).toBe(false);
  });

  it("builds one entry per model with each job's own shortfall (a job with nothing short is not sent)", () => {
    expect(coverPayload([model], () => draft({ pricingType: "PER_DAY", duration: "3" }))).toEqual([
      { modelId: "m1", supplierId: "s1", pricingType: "PER_DAY", unitCost: 40, duration: 3, jobs: [{ projectId: "p1", quantity: 2 }] },
    ]);
  });
});
