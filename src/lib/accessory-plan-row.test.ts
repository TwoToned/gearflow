import { describe, expect, it } from "vitest";

import {
  accessoryKeyOf,
  accessoryTierOf,
  perParentQuantity,
  planAfterPuttingBack,
  planAfterRemoving,
  removalNeedsReason,
  removedAccessoriesOf,
} from "./accessory-plan-row";

const plan = { excluded: ["b1"], added: [{ bulkAssetId: "b2" }], excludedReasons: [{ bulkAssetId: "b1", reason: "client has one" }] };

describe("accessory plan rows", () => {
  it("identity: bulk asset, else the free-text key, else none (a serial accessory)", () => {
    expect(accessoryKeyOf({ bulkAssetId: "b", customAccessoryKey: "m:1" })).toBe("b");
    expect(accessoryKeyOf({ bulkAssetId: null, customAccessoryKey: "m:1" })).toBe("m:1");
    expect(accessoryKeyOf({ bulkAssetId: null, customAccessoryKey: null })).toBeNull();
    expect(accessoryTierOf({ accessoryInclusion: "OPTIONAL" })).toBe("OPTIONAL");
    expect(accessoryTierOf({ accessoryInclusion: undefined })).toBe("DEFAULT");
  });

  it("per-parent quantity divides by the parent's quantity, never below 1", () => {
    expect(perParentQuantity({ quantity: 8 }, { quantity: 4 })).toBe(2);
    expect(perParentQuantity({ quantity: 1 }, { quantity: 4 })).toBe(1);
    expect(perParentQuantity({ quantity: 3 }, { quantity: 0 })).toBe(3);
  });

  it("removing a DEFAULT excludes it WITH the reason and keeps the rest of the plan", () => {
    const next = planAfterRemoving(plan, { bulkAssetId: "b3", customAccessoryKey: null, accessoryInclusion: "DEFAULT" }, "not needed");
    expect(next).toEqual({
      excluded: ["b1", "b3"],
      added: [{ bulkAssetId: "b2" }],
      excludedReasons: [
        { bulkAssetId: "b1", reason: "client has one" },
        { bulkAssetId: "b3", reason: "not needed" },
      ],
    });
  });

  it("taking off an added OPTIONAL un-adds it (no reason); a serial accessory is not plan-driven", () => {
    const opt = { bulkAssetId: "b2", customAccessoryKey: null, accessoryInclusion: "OPTIONAL" };
    expect(planAfterRemoving(plan, opt, "")?.added).toEqual([]);
    expect(removalNeedsReason(plan, opt)).toBe(false);
    expect(removalNeedsReason(plan, { bulkAssetId: "b3", customAccessoryKey: null, accessoryInclusion: "DEFAULT" })).toBe(true);
    expect(planAfterRemoving(plan, { bulkAssetId: null, customAccessoryKey: null, accessoryInclusion: "DEFAULT" }, "x")).toBeNull();
  });

  it("a free-text accessory for this line is dropped from `custom`, with no reason", () => {
    const withCustom = { excluded: [], added: [], custom: [{ key: "c1", name: "Gaff", quantityPerParent: 1 }] };
    const child = { bulkAssetId: null, customAccessoryKey: "c1", accessoryInclusion: "DEFAULT" };
    expect(removalNeedsReason(withCustom, child)).toBe(false);
    expect(planAfterRemoving(withCustom, child, "")).toEqual({ excluded: [], added: [], excludedReasons: [], custom: undefined });
  });

  it("putting a removed default back drops it and its reason; the removed list carries the reason", () => {
    expect(planAfterPuttingBack(plan, "b1")).toEqual({ excluded: [], added: [{ bulkAssetId: "b2" }], excludedReasons: [] });
    expect(removedAccessoriesOf(plan, (k) => `name-${k}`)).toEqual([{ key: "b1", name: "name-b1", reason: "client has one" }]);
  });
});
