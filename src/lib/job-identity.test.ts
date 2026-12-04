import { describe, expect, it } from "vitest";

import { jobIdentityLine } from "./job-identity";

describe("jobIdentityLine", () => {
  it("joins tab, status and dates with middots", () => {
    expect(jobIdentityLine({ tab: "Equipment", status: "Confirmed", dates: "12 – 14 Nov" })).toBe("Equipment · Confirmed · 12 – 14 Nov");
  });
  it("drops a missing date rather than printing a placeholder", () => {
    expect(jobIdentityLine({ tab: "Overview", status: "Quoted", dates: null })).toBe("Overview · Quoted");
  });
});
