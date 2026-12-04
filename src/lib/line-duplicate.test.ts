import { describe, expect, it } from "vitest";

import { duplicateRefusal } from "../../convex/lineItemDuplicateWrites";
import { canDuplicateLine } from "./line-duplicate";

describe("canDuplicateLine agrees with the server's duplicateRefusal", () => {
  const cases: Record<string, unknown>[] = [
    { modelId: "m" },
    { modelId: "m", type: "EQUIPMENT" },
    { modelId: "m", type: "SALE" },
    { modelId: "m", type: "SERVICE" },
    { modelId: "m", isKitChild: true },
    { modelId: "m", kitId: "k" },
    { modelId: "m", assetId: "a" },
    { modelId: "m", isCustomItem: true },
    { modelId: "m", isContainerLineItem: true },
    { modelId: "m", subHireId: "s" },
    { modelId: "m", subHireItemId: "s" },
    { modelId: "m", subHireGroupId: "s" },
    { modelId: "m", supplierOrderId: "s" },
    {},
  ];
  for (const c of cases) {
    it(JSON.stringify(c), () => {
      expect(canDuplicateLine(c)).toBe(duplicateRefusal(c as never) === null);
    });
  }
});
