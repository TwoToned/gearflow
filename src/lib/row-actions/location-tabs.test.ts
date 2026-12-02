import { describe, expect, it } from "vitest";

import { buildBinActions, buildContentsActions, buildContentsBulkActions, buildLocationPageActions } from "./location-tabs";

const noop = () => {};
const keys = (s: { items: { key: string }[] }) => s.items.map((i) => i.key);

describe("location page menu", () => {
  const all = { title: "Warehouse A", isBin: false, isDefault: false, onEdit: noop, onPutAway: noop, onAddBin: noop, onStartCount: noop, onMoveContents: noop, onPrintLabels: noop, onSetDefault: noop, onDelete: noop };
  it("orders the verbs and puts Delete last, red and confirmed", () => {
    const spec = buildLocationPageActions(all);
    expect(keys(spec)).toEqual(["edit", "putaway", "print", "move", "addbin", "count", "default", "delete"]);
    const del = spec.items.at(-1)!;
    expect(del.danger).toBe(true);
    expect(del.confirm).toBeTruthy();
  });
  it("hides Set as default once it is the default, and on a bin; omitted handlers are absent", () => {
    expect(keys(buildLocationPageActions({ ...all, isDefault: true }))).not.toContain("default");
    const bin = buildLocationPageActions({ ...all, isBin: true });
    expect(keys(bin)).not.toContain("default");
    expect(keys(bin)).not.toContain("addbin"); // a bin holds no bins
    expect(bin.items.find((i) => i.key === "delete")?.label).toBe("Delete bin…");
    expect(keys(buildLocationPageActions({ title: "x", isBin: false, isDefault: false }))).toEqual([]);
  });
});

describe("contents and bins", () => {
  it("only a serialised unit offers Move, and a kit has no label", () => {
    expect(keys(buildContentsActions({ kind: "asset", onOpen: noop, onMove: noop, onPrintLabel: noop }))).toEqual(["open", "move", "print"]);
    expect(keys(buildContentsActions({ kind: "bulk", onOpen: noop, onMove: noop, onPrintLabel: noop }))).toEqual(["open", "print"]);
    expect(keys(buildContentsActions({ kind: "kit", onOpen: noop, onMove: noop, onPrintLabel: noop }))).toEqual(["open"]);
  });
  it("bulk labels carry the count", () => {
    const [move, labels] = buildContentsBulkActions({ onMove: noop, onPrintLabels: noop });
    expect((move.label as (n: number) => string)(3)).toBe("Move 3 to…");
    expect((labels.label as (n: number) => string)(3)).toBe("Print 3 labels");
  });
  it("a bin row deletes last with a confirm", () => {
    const spec = buildBinActions({ title: "B2", onOpen: noop, onMoveContents: noop, onPrintLabel: noop, onDelete: noop });
    expect(keys(spec)).toEqual(["open", "move", "print", "delete"]);
    expect(spec.items.at(-1)!.confirm).toBeTruthy();
  });
});
