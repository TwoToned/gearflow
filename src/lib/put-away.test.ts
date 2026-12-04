import { describe, expect, it } from "vitest";
import { putAwayTarget } from "./put-away";

describe("putAwayTarget", () => {
  it("a serialised unit is put away by its id", () => {
    expect(putAwayTarget({ url: "/assets/registry/a1", label: "AURA-01" }, "AURA-01")).toEqual({ kind: "unit", assetId: "a1", label: "AURA-01" });
  });
  it("an unknown tag, a bulk bin, a kit and a kit member or accessory each say why", () => {
    expect(putAwayTarget({ url: null, label: null }, " ZZ-1 ")).toEqual({ kind: "refuse", message: "No asset has the tag ZZ-1" });
    expect(putAwayTarget({ url: "/assets/registry/b1?type=bulk", label: "CAB-1" }, "CAB-1")).toMatchObject({ kind: "refuse" });
    expect(putAwayTarget({ url: "/kits/k1", label: "K-1" }, "K-1")).toMatchObject({ kind: "refuse" });
    expect(putAwayTarget({ url: "/assets/registry/a2", label: "A-2", guard: { kind: "kit_member", kitTag: "K-1" } }, "A-2")).toEqual({ kind: "refuse", message: "A-2 is in kit K-1: scan the kit instead" });
    expect(putAwayTarget({ url: "/assets/registry/a3", label: "A-3", guard: { kind: "accessory_child", parentTag: "A-9" } }, "A-3")).toMatchObject({ kind: "refuse" });
  });
});
