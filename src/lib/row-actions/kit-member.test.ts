import { describe, it, expect, vi } from "vitest";

import { buildKitMemberActions, kitMemberEditable, kitMemberHasQuantity, type KitMemberRow } from "./kit-member";

const row: KitMemberRow = { title: "Cable", status: "CONFIRMED", bulkAssetId: "b1" };
const keys = (r: KitMemberRow, onRemove?: () => void) => buildKitMemberActions(r, { onRemove }).items.map((i) => i.key);

describe("buildKitMemberActions", () => {
  it("offers one confirmed, red, last Remove verb, absent without the handler", () => {
    const spec = buildKitMemberActions(row, { onRemove: vi.fn() });
    expect(spec.items.map((i) => i.key)).toEqual(["remove-from-kit"]);
    expect(spec.items[0]).toMatchObject({ danger: true, group: "danger" });
    expect(spec.items[0].confirm?.title).toContain("Cable");
    expect(keys(row)).toEqual([]);
  });

  it("is absent, never disabled, once the member has started in the warehouse", () => {
    for (const started of [{ status: "CHECKED_OUT" }, { status: "PREPPED" }, { prepStatus: "PACKED" }, { checkedOutQuantity: 1 }, { units: [{ containerId: "c1" }] }]) {
      expect(keys({ ...row, ...started }, vi.fn())).toEqual([]);
      expect(kitMemberEditable({ ...row, ...started })).toBe(false);
    }
  });

  it("only a bulk member has a quantity to change", () => {
    expect(kitMemberHasQuantity(row)).toBe(true);
    expect(kitMemberHasQuantity({ ...row, bulkAssetId: null })).toBe(false);
    expect(kitMemberHasQuantity({ ...row, status: "CHECKED_OUT" })).toBe(false);
  });
});
