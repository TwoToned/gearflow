import { describe, expect, it } from "vitest";
import { ownerText } from "./asset-owner";

const names = new Map([["u1", "Sam Okafor"]]);

describe("ownerText", () => {
  it("is Owned when neither is set", () => {
    expect(ownerText({}, names)).toBe("Owned");
    expect(ownerText({ ownerName: "  " }, names)).toBe("Owned");
  });
  it("prints the free text", () => expect(ownerText({ ownerName: "Sub-hire (Chameleon)" }, names)).toBe("Sub-hire (Chameleon)"));
  it("prefers a member and falls back when the roster has not loaded", () => {
    expect(ownerText({ ownerUserId: "u1", ownerName: "x" }, names)).toBe("Sam Okafor");
    expect(ownerText({ ownerUserId: "u9" }, names)).toBe("A team member");
  });
});
