import { describe, expect, it } from "vitest";

import { collapseRecent, readableSummary } from "./recent-activity";

describe("readableSummary", () => {
  it("reads status enums as labels, never raw keys", () => {
    expect(readableSummary("Changed project 260201 status from CONFIRMED to CHECKED_OUT")).toBe("Changed project 260201 status from Confirmed to Out");
  });
  it("pluralises `(s)` words", () => {
    expect(readableSummary("Marked 1 line(s) Internal")).toBe("Marked 1 line Internal");
    expect(readableSummary("Marked 3 line(s) Internal")).toBe("Marked 3 lines Internal");
  });
  it("on the record's own page, the job is `the job`", () => {
    const self = { number: "261203", name: "Brag NYE Console Hire" };
    expect(readableSummary("Updated project 261203 - Brag NYE Console Hire", self)).toBe("Updated the job");
    expect(readableSummary("Changed project 261203 status from QUOTED to CONFIRMED", self)).toBe("Changed the job status from Quoted to Confirmed");
    expect(readableSummary("Updated line item on project", self)).toBe("Updated line item on the job");
    expect(readableSummary("Updated project 999999 - Other")).toBe("Updated project 999999 - Other");
  });
  it("leaves acronyms that are not a from/to status alone", () => {
    expect(readableSummary("Sent quote PDF to Brag")).toBe("Sent quote PDF to Brag");
  });
});

describe("collapseRecent", () => {
  it("folds consecutive identical rows into one with a count, and caps the lines", () => {
    const row = (id: string, userName: string, summary: string) => ({ id, userName, summary });
    const lines = collapseRecent([
      row("1", "Peter", "Updated line item on project"),
      row("2", "Peter", "Updated line item on project"),
      row("3", "Peter", "Updated line item on project"),
      row("4", "Jayden", "Updated line item on project"),
      row("5", "Peter", "Created project"),
      row("6", "Peter", "Created project"),
    ], 3);
    expect(lines.map((l) => [l.row.id, l.times])).toEqual([["1", 3], ["4", 1], ["5", 2]]);
  });
});
