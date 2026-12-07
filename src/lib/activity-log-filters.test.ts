import { describe, expect, it } from "vitest";
import { activityLogDescription, activityScopeLabel } from "./activity-log-filters";

const fmt = (n: number) => n.toLocaleString("en-AU");
const base = { total: 10_000, capped: false, scopeLabel: null, filtered: false };

describe("activityLogDescription", () => {
  it("never prints a capped window as a confident total", () => {
    expect(activityLogDescription({ ...base, capped: true }, fmt)).toBe("The newest 10,000 events across your workspace");
    expect(activityLogDescription({ ...base, total: 42, capped: true, filtered: true }, fmt)).toBe("at least 42 events match");
    expect(activityLogDescription({ ...base, total: 3, capped: true, scopeLabel: "Job 1a2b…" }, fmt)).toBe(
      "Filtered to Job 1a2b… · at least 3 events",
    );
  });

  it("prints the plain count when the whole log fits", () => {
    expect(activityLogDescription({ ...base, total: 812 }, fmt)).toBe("812 events recorded across your workspace");
    expect(activityLogDescription({ ...base, total: 1, filtered: true }, fmt)).toBe("1 event matches");
    expect(activityLogDescription({ ...base, total: 0, filtered: true }, fmt)).toBe("No events match");
    expect(activityLogDescription({ ...base, total: 0 }, fmt)).toBe("Audit trail of every action taken by your team.");
  });
});

describe("activityScopeLabel", () => {
  it("names the record from its own rows, never a raw id", () => {
    expect(activityScopeLabel("Job", [{ entityId: "other", entityName: "X" }, { entityId: "d9ps", entityName: "261201 The Romeos Band" }], "d9ps")).toBe(
      "Job 261201 The Romeos Band",
    );
    expect(activityScopeLabel("Job", [], "d9ps")).toBe("this job");
  });
});
