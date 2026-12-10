import { describe, expect, it } from "vitest";

import { defaultJobTypeKey, jobTypeLabel, jobTypeLabelProblem, normaliseJobTypeLabel, resolveJobTypes } from "./jobTypes";

describe("resolveJobTypes", () => {
  it("no rows = the nine built-ins in shipped order", () => {
    const types = resolveJobTypes([]);
    expect(types).toHaveLength(9);
    expect(types[0]).toEqual({ key: "DRY_HIRE", label: "Dry hire", archived: false, builtin: true });
    expect(types.at(-1)?.key).toBe("OTHER");
  });

  it("applies an override in place, and lists custom types after the built-ins, oldest first", () => {
    const types = resolveJobTypes([
      { key: "custom_b1234567", label: "Gala", createdAt: 2 },
      { key: "TOUR", label: "Touring", archived: true },
      { key: "custom_a1234567", label: "Wedding", createdAt: 1 },
      { key: "custom_c1234567" }, // a custom row with no name is never an option
    ]);
    expect(types.find((t) => t.key === "TOUR")).toEqual({ key: "TOUR", label: "Touring", archived: true, builtin: true });
    expect(types.slice(9).map((t) => t.label)).toEqual(["Wedding", "Gala"]);
  });
});

describe("jobTypeLabel", () => {
  it("reads the org's label, else the built-in default, never a raw custom key", () => {
    const types = resolveJobTypes([{ key: "DRY_HIRE", label: "Dry" }]);
    expect(jobTypeLabel("DRY_HIRE", types)).toBe("Dry");
    expect(jobTypeLabel("WET_HIRE")).toBe("Wet hire");
    expect(jobTypeLabel("custom_zzzzzzzzzz")).toBe("Custom type");
    expect(jobTypeLabel(undefined)).toBeUndefined();
  });
});

describe("defaultJobTypeKey", () => {
  it("is Other while it is in the list, else the first type still in it", () => {
    expect(defaultJobTypeKey(resolveJobTypes([]))).toBe("OTHER");
    expect(defaultJobTypeKey(resolveJobTypes([{ key: "OTHER", archived: true }, { key: "DRY_HIRE", archived: true }]))).toBe("WET_HIRE");
  });
});

describe("labels", () => {
  it("normalises whitespace and refuses empty, long or duplicate (case-insensitive) names; a removed type's name is free", () => {
    const types = resolveJobTypes([{ key: "TOUR", archived: true }]);
    expect(normaliseJobTypeLabel("  Big   gig ")).toBe("Big gig");
    expect(jobTypeLabelProblem("", types)).toMatch(/needs a name/);
    expect(jobTypeLabelProblem("x".repeat(41), types)).toMatch(/at most/);
    expect(jobTypeLabelProblem("dry hire", types)).toMatch(/already a type called Dry hire/);
    expect(jobTypeLabelProblem("Dry hire", types, "DRY_HIRE")).toBeNull();
    expect(jobTypeLabelProblem("Tour", types)).toBeNull();
  });
});
