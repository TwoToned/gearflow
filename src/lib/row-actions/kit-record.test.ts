import { describe, expect, it } from "vitest";

import { buildKitMemberActions, buildKitMemberBulkActions, buildKitPageActions } from "./kit-record";

const noop = () => {};
const handlers = { onPrintLabel: noop, onMarkComplete: noop, onDuplicate: noop, onForceReturn: noop, onRetire: noop, onReinstate: noop, onDelete: noop };
const keys = (s: { items: { key: string }[] }) => s.items.map((i) => i.key);
const page = (over: Partial<Parameters<typeof buildKitPageActions>[0]> = {}) => buildKitPageActions({ label: "K-42", retired: false, isOut: false, reportedMissing: false, ...handlers, ...over });

describe("kit page menu", () => {
  it("an available kit: Retire is red and confirmed, Delete last, no Mark complete or Force return", () => {
    const spec = page();
    expect(keys(spec)).toEqual(["print", "duplicate", "retire", "delete"]);
    expect(spec.items.find((i) => i.key === "retire")).toMatchObject({ danger: true });
    expect(spec.items.find((i) => i.key === "retire")?.confirm).toBeTruthy();
    expect(spec.items.at(-1)?.key).toBe("delete");
  });
  it("Book a repair sits after Print label and is absent without its handler", () => {
    expect(keys(page({ onBookRepair: noop }))).toEqual(["print", "book-repair", "duplicate", "retire", "delete"]);
    expect(keys(page())).not.toContain("book-repair");
  });
  it("Mark complete shows only for the reported-missing marker", () => {
    expect(keys(page({ reportedMissing: true }))[0]).toBe("complete");
  });
  it("an out kit offers Force return but not Retire; a retired kit offers Reinstate not Retire", () => {
    expect(keys(page({ isOut: true }))).toContain("force");
    expect(keys(page({ isOut: true }))).not.toContain("retire");
    const retired = keys(page({ retired: true }));
    expect(retired).toContain("reinstate");
    expect(retired).not.toContain("retire");
  });
  it("omitted handlers are absent", () => {
    expect(keys(buildKitPageActions({ label: "K", retired: false, isOut: false, reportedMissing: false }))).toEqual([]);
  });
});

describe("kit member menus", () => {
  it("Remove from kit is last and confirmed", () => {
    const spec = buildKitMemberActions({ kind: "asset", tag: "A1", onOpen: noop, onRemove: noop });
    expect(keys(spec)).toEqual(["open", "remove"]);
    expect(spec.items[1].confirm).toBeTruthy();
  });
  it("bulk Remove carries the count and is absent without a handler", () => {
    expect((buildKitMemberBulkActions(noop)[0].label as (n: number) => string)(2)).toBe("Remove 2 from kit");
    expect(buildKitMemberBulkActions()).toEqual([]);
  });
});
