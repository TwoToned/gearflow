import { describe, test, expect } from "vitest";
import { buildInternalIndex, canBeMarkedInternal, isInternalFlag, mayLiveInInternalSection } from "./internalLine";

describe("buildInternalIndex", () => {
  test("line flag alone", () => {
    const index = buildInternalIndex([{ id: "a", internal: true }], [], []);
    expect(index.line("a")).toEqual({ internal: true, source: "line" });
  });
  test("group flag makes members internal", () => {
    const index = buildInternalIndex([{ id: "m", groupId: "g" }], [{ id: "g", internal: true }], []);
    expect(index.line("m")).toEqual({ internal: true, source: "group" });
    expect(index.group("g")).toEqual({ internal: true, source: "group" });
  });
  test("category flag reaches a grouped line through the group's category", () => {
    const index = buildInternalIndex([{ id: "m", groupId: "g" }], [{ id: "g", categoryId: "c" }], [{ id: "c", internal: true }]);
    expect(index.line("m")).toEqual({ internal: true, source: "category" });
    expect(index.group("g")).toEqual({ internal: true, source: "category" });
    expect(index.category("c")).toBe(true);
  });
  test("kit member and accessory-of-member inherit from the parent", () => {
    const index = buildInternalIndex(
      [
        { id: "kit", internal: true },
        { id: "member", parentLineItemId: "kit" },
        { id: "acc", parentLineItemId: "member" },
      ],
      [],
      [],
    );
    expect(index.line("member")).toEqual({ internal: true, source: "parent" });
    expect(index.line("acc")).toEqual({ internal: true, source: "parent" });
  });
  test("nearest source wins: line flag reported before category", () => {
    const index = buildInternalIndex([{ id: "a", internal: true, categoryId: "c" }], [], [{ id: "c", internal: true }]);
    expect(index.line("a").source).toBe("line");
  });
  test("absent / false / null are all not internal", () => {
    const index = buildInternalIndex(
      [{ id: "a" }, { id: "b", internal: false }, { id: "c", internal: null }, { id: "d", groupId: "g", categoryId: "k" }],
      [{ id: "g", internal: false }],
      [{ id: "k", internal: null }],
    );
    for (const id of ["a", "b", "c", "d", "missing"]) expect(index.line(id)).toEqual({ internal: false, source: null });
    expect(index.category("k")).toBe(false);
    expect(isInternalFlag(undefined) || isInternalFlag(false) || isInternalFlag(null)).toBe(false);
  });
  test("internalLineIds and internalGroupIds list exactly the internal rows", () => {
    const index = buildInternalIndex(
      [{ id: "a", internal: true }, { id: "b", groupId: "g" }, { id: "c" }, { id: "d", groupId: "g2" }],
      [{ id: "g", internal: true }, { id: "g2" }],
      [],
    );
    expect([...index.internalLineIds].sort()).toEqual(["a", "b"]);
    expect([...index.internalGroupIds]).toEqual(["g"]);
  });
  test("a parent cycle terminates", () => {
    const index = buildInternalIndex([{ id: "a", parentLineItemId: "b" }, { id: "b", parentLineItemId: "a" }], [], []);
    expect(index.line("a").internal).toBe(false);
  });
});

describe("canBeMarkedInternal", () => {
  const code = (r: ReturnType<typeof canBeMarkedInternal>) => (r.ok ? "ok" : r.code);
  test("types", () => {
    expect(code(canBeMarkedInternal({ type: "SALE" }))).toBe("INTERNAL_TYPE_NOT_ALLOWED");
    expect(code(canBeMarkedInternal({ type: "SERVICE" }))).toBe("INTERNAL_TYPE_NOT_ALLOWED");
    expect(code(canBeMarkedInternal({ type: "EQUIPMENT", subHireId: "s" }))).toBe("INTERNAL_TYPE_NOT_ALLOWED");
    expect(code(canBeMarkedInternal({ type: "EQUIPMENT" }))).toBe("ok");
    expect(code(canBeMarkedInternal({}))).toBe("ok");
    expect(code(canBeMarkedInternal({ type: "MISC", isCustomItem: true }))).toBe("ok");
  });
  test("optional / extra conflict", () => {
    expect(code(canBeMarkedInternal({ isOptional: true }))).toBe("INTERNAL_OPTIONAL_CONFLICT");
    expect(code(canBeMarkedInternal({ chargeAsExtra: true }))).toBe("INTERNAL_OPTIONAL_CONFLICT");
  });
  test("children inherit", () => {
    expect(code(canBeMarkedInternal({ isKitChild: true }))).toBe("INTERNAL_INHERITED");
    expect(code(canBeMarkedInternal({ type: "SALE", parentLineItemId: "p" }))).toBe("INTERNAL_INHERITED");
  });
});

describe("mayLiveInInternalSection", () => {
  test("allowed and refused", () => {
    expect(mayLiveInInternalSection({ type: "EQUIPMENT" })).toBe(true);
    expect(mayLiveInInternalSection({ type: "TEXT" })).toBe(true);
    expect(mayLiveInInternalSection({ type: "SALE", isKitChild: true })).toBe(true);
    expect(mayLiveInInternalSection({ type: "EQUIPMENT", subHireId: "s", internal: true })).toBe(true);
    expect(mayLiveInInternalSection({ type: "EQUIPMENT", subHireId: "s" })).toBe(false);
    expect(mayLiveInInternalSection({ type: "SALE" })).toBe(false);
    expect(mayLiveInInternalSection({ type: "SERVICE" })).toBe(false);
    expect(mayLiveInInternalSection({ type: "EQUIPMENT", isOptional: true })).toBe(false);
    expect(mayLiveInInternalSection({ type: "EQUIPMENT", chargeAsExtra: true })).toBe(false);
  });
});
