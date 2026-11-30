import { describe, expect, it } from "vitest";

import { addContent, contentsPayload, removeContent, searchContents, setContentQuantity, type ContentCandidate } from "./kit-contents";

const C: ContentCandidate[] = [
  { kind: "asset", id: "a1", tag: "ULXD-01", label: "Shure ULXD4Q receiver" },
  { kind: "asset", id: "a2", tag: "SK-0012", label: "Sennheiser EW-DX SK beltpack" },
  { kind: "bulk", id: "b1", tag: "ANT-10", label: "Paddle antenna", available: 4 },
];

describe("searchContents", () => {
  it("is search-first: a blank query lists nothing", () => {
    expect(searchContents(C, [], "  ")).toEqual([]);
  });
  it("matches every typed word against the tag or the model, and skips what is already added", () => {
    expect(searchContents(C, [], "beltpack sk").map((c) => c.id)).toEqual(["a2"]);
    expect(searchContents(C, [{ ...C[0], quantity: 1 }], "ulxd")).toEqual([]);
  });
  it("puts an exact tag first (a scanned label)", () => {
    const more: ContentCandidate[] = [...C, { kind: "asset", id: "a3", tag: "SK-00120", label: "Beltpack" }];
    expect(searchContents(more, [], "SK-0012")[0].id).toBe("a2");
  });
});

describe("the contents list", () => {
  it("adds once, bulk starts at 1, quantity is whole and capped by the shelf, an asset stays 1", () => {
    let items = addContent([], C[2]);
    items = addContent(items, C[2]);
    expect(items).toHaveLength(1);
    expect(setContentQuantity(items, "bulk", "b1", 9)[0].quantity).toBe(4);
    expect(setContentQuantity(items, "bulk", "b1", 0)[0].quantity).toBe(1);
    expect(setContentQuantity(items, "bulk", "b1", 2.7)[0].quantity).toBe(2);
    const withAsset = addContent(items, C[0]);
    expect(setContentQuantity(withAsset, "asset", "a1", 5).find((i) => i.id === "a1")?.quantity).toBe(1);
  });
  it("builds the write payload and removes by kind and id", () => {
    const items = setContentQuantity(addContent(addContent([], C[0]), C[2]), "bulk", "b1", 3);
    expect(contentsPayload(items)).toEqual({ serialized: [{ assetId: "a1" }], bulk: [{ bulkAssetId: "b1", quantity: 3 }] });
    expect(removeContent(items, "asset", "a1").map((i) => i.id)).toEqual(["b1"]);
  });
});
