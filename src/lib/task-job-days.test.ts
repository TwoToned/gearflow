import { describe, expect, it } from "vitest";

import { dueChoiceDate, jobDayEntries, jobDaysFromProject, jobDayTag } from "@/lib/task-job-days";

describe("jobDaysFromProject", () => {
  it("load in / load out are the project window, the show day is the first rental day", () => {
    expect(
      jobDaysFromProject({ projectStartDate: "2026-11-11", projectEndDate: "2026-11-16", rentalStartDate: "2026-11-12", rentalEndDate: "2026-11-14" }),
    ).toEqual({ loadIn: "2026-11-11", show: "2026-11-12", loadOut: "2026-11-16" });
  });

  it("with no window the rental dates stand in, and a repeated day is offered once", () => {
    expect(jobDaysFromProject({ rentalStartDate: "2026-11-12", rentalEndDate: "2026-11-14" })).toEqual({
      loadIn: "2026-11-12",
      show: undefined,
      loadOut: "2026-11-14",
    });
    expect(jobDayEntries(jobDaysFromProject({ rentalStartDate: "2026-11-12", rentalEndDate: "2026-11-12" })).map((e) => e.label)).toEqual(["Load in"]);
  });

  it("a job with no dates offers no job days", () => {
    expect(jobDayEntries(jobDaysFromProject({}))).toEqual([]);
    expect(jobDayEntries(undefined)).toEqual([]);
  });
});

describe("job day words and choices", () => {
  const jobDays = { loadIn: "2026-11-11", show: "2026-11-12", loadOut: "2026-11-16" };

  it("tags a due day that is a job day", () => {
    expect(jobDayTag("2026-11-11", jobDays)).toBe("load in");
    expect(jobDayTag("2026-11-16", jobDays)).toBe("load out");
    expect(jobDayTag("2026-11-13", jobDays)).toBeNull();
  });

  it("resolves a job-day choice to its day, clear to null and pick to undefined", () => {
    const ctx = { now: Date.UTC(2026, 10, 7, 3), timezone: "UTC", jobDays };
    expect(dueChoiceDate("show", ctx)).toBe("2026-11-12");
    expect(dueChoiceDate("loadOut", ctx)).toBe("2026-11-16");
    expect(dueChoiceDate("today", ctx)).toBe("2026-11-07");
    expect(dueChoiceDate("clear", ctx)).toBeNull();
    expect(dueChoiceDate("pick", ctx)).toBeUndefined();
    expect(dueChoiceDate("loadIn", { ...ctx, jobDays: undefined })).toBeNull();
  });
});
