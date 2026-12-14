import { describe, expect, test } from "vitest";
import { effectiveAccessoryChoice, effectiveCheckMode, hasOwnAccessoryChoice, officeAccessoryDefault } from "./scan-run-settings";

describe("scan run settings", () => {
  test("the office default is Ask unless the org set a known choice", () => {
    expect(officeAccessoryDefault(undefined)).toBe("ask");
    expect(officeAccessoryDefault("junk")).toBe("ask");
    expect(officeAccessoryDefault("defaults")).toBe("defaults");
  });

  test("check timing: this page's choice, then the saved one, then Ask", () => {
    expect(effectiveCheckMode(undefined, null)).toBe("ask");
    expect(effectiveCheckMode(undefined, { checkMode: "batch" })).toBe("batch");
    expect(effectiveCheckMode("inline", { checkMode: "batch" })).toBe("inline");
  });

  test("accessories: own choice wins over the office default, and clearing goes back to it", () => {
    expect(effectiveAccessoryChoice(undefined, null, "defaults")).toBe("defaults");
    expect(effectiveAccessoryChoice(undefined, { accessoryChoice: "item" }, "defaults")).toBe("item");
    expect(effectiveAccessoryChoice("all", { accessoryChoice: "item" }, "defaults")).toBe("all");
    expect(effectiveAccessoryChoice(null, { accessoryChoice: "item" }, "defaults")).toBe("defaults");
  });

  test("Use the office default is offered only when the user has their own choice", () => {
    expect(hasOwnAccessoryChoice(undefined, null)).toBe(false);
    expect(hasOwnAccessoryChoice(undefined, { accessoryChoice: "ask" })).toBe(true);
    expect(hasOwnAccessoryChoice(null, { accessoryChoice: "ask" })).toBe(false);
    expect(hasOwnAccessoryChoice("all", null)).toBe(true);
  });
});
