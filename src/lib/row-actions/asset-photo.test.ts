import { describe, expect, it } from "vitest";
import { buildAssetPhotoActions, buildAssetPhotoBulkActions } from "./asset-photo";

const noop = () => {};
const keys = (s: { items: { key: string }[] }) => s.items.map((i) => i.key);

describe("asset photo menu", () => {
  it("Open, Set as photo, Download, then Remove last, red and confirmed", () => {
    const spec = buildAssetPhotoActions({ name: "a.jpg", isPrimary: false }, { onOpen: noop, onDownload: noop, onSetPhoto: noop, onRemove: noop });
    expect(keys(spec)).toEqual(["open", "set", "download", "remove"]);
    expect(spec.items.at(-1)).toMatchObject({ danger: true });
    expect(spec.items.at(-1)?.confirm).toBeTruthy();
  });
  it("the current photo has no Set as photo; a viewer has Open and Download only", () => {
    expect(keys(buildAssetPhotoActions({ name: "a", isPrimary: true }, { onOpen: noop, onDownload: noop, onSetPhoto: noop }))).toEqual(["open", "download"]);
    expect(keys(buildAssetPhotoActions({ name: "a", isPrimary: false }, { onOpen: noop, onDownload: noop }))).toEqual(["open", "download"]);
  });
});

describe("asset photo bulk", () => {
  it("Set as photo only for one selected photo; Download and Remove carry the count", () => {
    const h = { onSetPhoto: noop, onDownload: noop, onRemove: noop };
    expect(buildAssetPhotoBulkActions(h, 1).map((a) => a.key)).toEqual(["set", "download", "remove"]);
    const many = buildAssetPhotoBulkActions(h, 3);
    expect(many.map((a) => a.key)).toEqual(["download", "remove"]);
    expect(many.map((a) => a.label(3))).toEqual(["Download 3", "Remove 3"]);
    expect(many[1].confirm).toBeTruthy();
  });
  it("without the write handlers only Download remains", () => {
    expect(buildAssetPhotoBulkActions({ onDownload: noop }, 2).map((a) => a.key)).toEqual(["download"]);
  });
});
