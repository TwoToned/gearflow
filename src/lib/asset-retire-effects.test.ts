import { describe, expect, it } from "vitest";
import { retireEffects, type RetireBooking } from "./asset-retire-effects";

const b = (n: number, start: string, projectId = `p${n}`): RetireBooking => ({
  projectId, projectNumber: `#${2340 + n}`, projectName: `Job ${n}`, rentalStartDate: start, rentalEndDate: "2026-11-14T00:00:00.000Z",
});

const formatDay = (d: Date) => `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;

describe("retireEffects", () => {
  it("lists each job once, soonest first, and never claims services or accessories change", () => {
    const e = retireEffects([b(2, "2026-12-01T00:00:00.000Z"), b(1, "2026-11-11T00:00:00.000Z"), b(1, "2026-11-12T00:00:00.000Z", "p1")], { formatDay });
    expect(e.jobs.map((j) => j.label)).toEqual(["#2341 Job 1", "#2342 Job 2"]);
    expect(e.jobs[0].dates).toBe("11/11 to 14/11");
    expect(e.moreJobs).toBe(0);
    expect(e.kept.join(" ")).not.toMatch(/cancel|detach/i);
  });
  it("caps the list and counts the rest", () => {
    const e = retireEffects(Array.from({ length: 8 }, (_, i) => b(i + 1, `2026-12-0${i + 1}T00:00:00.000Z`)), { limit: 5, formatDay });
    expect(e.jobs).toHaveLength(5);
    expect(e.moreJobs).toBe(3);
  });
  it("has no jobs while the read has not landed or when there are none", () => {
    expect(retireEffects(undefined, { formatDay }).jobs).toEqual([]);
    expect(retireEffects([], { formatDay }).moreJobs).toBe(0);
  });
});
