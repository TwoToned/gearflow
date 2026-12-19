import { describe, it, expect } from "vitest";
import { classifyReplay, type ReplayUnit } from "./scanReplay";

const unit = (u: Partial<ReplayUnit>): ReplayUnit => ({ status: "PENDING", prepStatus: null, returnCondition: null, byName: "Sam", at: 5, ...u });

describe("saved scan meets the server", () => {
  it("goes through when nothing clashes, or the unit isn't found here", () => {
    expect(classifyReplay("deploy", "GOOD", unit({ status: "PENDING" }))).toEqual({ kind: "clear" });
    expect(classifyReplay("return", "GOOD", unit({ status: "CHECKED_OUT" }))).toEqual({ kind: "clear" });
    expect(classifyReplay("prep", "GOOD", unit({ prepStatus: null }))).toEqual({ kind: "clear" });
    expect(classifyReplay("deploy", "GOOD", null)).toEqual({ kind: "clear" });
  });

  it("confirms a check-out someone already did online, naming them", () => {
    expect(classifyReplay("deploy", "GOOD", unit({ status: "CHECKED_OUT" }))).toEqual({ kind: "already", words: "Already checked out by Sam", at: 5 });
  });

  it("confirms a check-in already done with the same condition", () => {
    expect(classifyReplay("return", "DAMAGED", unit({ status: "RETURNED", returnCondition: "DAMAGED" }))).toMatchObject({ kind: "already", words: "Already checked in by Sam" });
    // An old return with no recorded condition counts as Good.
    expect(classifyReplay("return", "GOOD", unit({ status: "RETURNED", returnCondition: null })).kind).toBe("already");
  });

  it("holds a check-in whose condition differs from the online one, showing both", () => {
    expect(classifyReplay("return", "DAMAGED", unit({ status: "RETURNED", returnCondition: "GOOD" }))).toEqual({
      kind: "conflict", words: "Checked in online as Good by Sam. This scan says Damaged.", at: 5,
    });
  });

  it("confirms a pick already packed", () => {
    expect(classifyReplay("prep", "GOOD", unit({ prepStatus: "PACKED" })).kind).toBe("already");
  });

  it("leaves out the name when nobody is recorded", () => {
    expect(classifyReplay("deploy", "GOOD", unit({ status: "CHECKED_OUT", byName: null })).kind === "already" &&
      (classifyReplay("deploy", "GOOD", unit({ status: "CHECKED_OUT", byName: null })) as { words: string }).words).toBe("Already checked out");
  });
});
