// @vitest-environment node
import { describe, expect, test } from "vitest";

import { countsOnItsOwn, isUnpricedGroup, isUnpricedLine, priceOrNull } from "./unpricedLine";

describe("unpricedLine (the one rule the Equipment tab and readiness share)", () => {
  test("blank is missing, $0 is a price", () => {
    expect(priceOrNull(undefined)).toBeNull();
    expect(priceOrNull(null)).toBeNull();
    expect(priceOrNull("")).toBeNull();
    expect(priceOrNull(0)).toBe(0);
    expect(isUnpricedLine({})).toBe(true);
    expect(isUnpricedLine({ unitPrice: 0 })).toBe(false);
    expect(isUnpricedLine({ unitPrice: 25 })).toBe(false);
  });

  test("forced to $0 under a lock is unpriced whatever its price", () => {
    expect(isUnpricedLine({ unitPrice: 0, pricedUnderLock: true })).toBe(true);
    expect(isUnpricedGroup({ price: 0, pricedUnderLock: true })).toBe(true);
  });

  test("never unpriced: text, Internal, kit/accessory/sub-hire children, containers", () => {
    expect(isUnpricedLine({ type: "TEXT" })).toBe(false);
    expect(isUnpricedLine({ internal: true, pricedUnderLock: true })).toBe(false);
    expect(isUnpricedLine({ isKitChild: true })).toBe(false);
    expect(isUnpricedLine({ isContainerLineItem: true })).toBe(false);
    expect(isUnpricedGroup({ internal: true })).toBe(false);
  });

  test("a group is unpriced by its bundle price; its members never count on their own", () => {
    expect(isUnpricedGroup({})).toBe(true);
    expect(isUnpricedGroup({ price: 900 })).toBe(false);
    expect(countsOnItsOwn({ groupId: "g1" })).toBe(false);
    expect(countsOnItsOwn({ isKitChild: true })).toBe(false);
    expect(countsOnItsOwn({ status: "CANCELLED" })).toBe(false);
    expect(countsOnItsOwn({ subHireGroupId: "sh1" })).toBe(false);
    expect(countsOnItsOwn({})).toBe(true);
  });
});
