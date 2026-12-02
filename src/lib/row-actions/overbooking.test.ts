// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildOverbookingBulkActions } from "./overbooking";

describe("buildOverbookingBulkActions", () => {
  it("Sub-hire n short and Open n jobs carry their counts; each is absent when it has nothing to act on", () => {
    const onSubHire = vi.fn();
    const onOpenJobs = vi.fn();
    const full = buildOverbookingBulkActions({ shortCount: 2, onSubHire, jobCount: 3, onOpenJobs });
    expect(full.map((a) => a.label(0))).toEqual(["Sub-hire 2 short", "Open 3 jobs"]);
    full[0].onSelect();
    expect(onSubHire).toHaveBeenCalledOnce();
    expect(buildOverbookingBulkActions({ shortCount: 0, onSubHire, jobCount: 1, onOpenJobs }).map((a) => a.label(0))).toEqual(["Open 1 job"]);
  });

  it("a caller who cannot sub-hire never gets the verb", () => {
    expect(buildOverbookingBulkActions({ shortCount: 2, jobCount: 2, onOpenJobs: vi.fn() }).map((a) => a.key)).toEqual(["open-jobs"]);
  });
});
