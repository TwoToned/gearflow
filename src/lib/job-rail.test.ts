import { describe, it, expect } from "vitest";
import { railPanelsFor, readinessDot } from "./job-rail";
import type { ReadinessCheck } from "./project-readiness-checks";

const check = (severity: ReadinessCheck["severity"]): ReadinessCheck => ({ id: "gear", severity, title: "x" });

describe("job rail", () => {
  it("offers all five panels on a job, only Location and Team on a template", () => {
    expect(railPanelsFor(false)).toEqual(["readiness", "schedule", "location", "team", "activity"]);
    expect(railPanelsFor(true)).toEqual(["location", "team"]);
  });

  it("the red dot lights on a blocking or warning check, never for unknown, pass or an unanswered read", () => {
    expect(readinessDot([check("pass"), check("blocking")])).toBe(true);
    expect(readinessDot([check("warning")])).toBe(true);
    expect(readinessDot([check("unknown"), check("pass")])).toBe(false);
    expect(readinessDot([])).toBe(false);
    expect(readinessDot(null)).toBe(false);
  });
});
