import { describe, expect, it, vi } from "vitest";

import { buildKitActions, buildKitBulkActions } from "./kit";

const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);

describe("buildKitActions (list row)", () => {
  const all = {
    onOpen: vi.fn(),
    onEdit: vi.fn(),
    job: { number: "2341", onOpen: vi.fn() },
    onDuplicate: vi.fn(),
    onPrintList: vi.fn(),
    onMarkComplete: vi.fn(),
    onForceReturn: vi.fn(),
    onArchive: vi.fn(),
    onReinstate: vi.fn(),
  };

  it("offers Job #n and Print list, with Archive… last, red and confirmed", () => {
    const spec = buildKitActions("K-1", all);
    expect(keys(spec)).toEqual(["open", "edit", "job", "duplicate", "print-list", "mark-complete", "reinstate", "force-return", "archive"]);
    expect(spec.items.find((i) => i.key === "job")!.label).toBe("Job #2341");
    const archive = spec.items.at(-1)!;
    expect(archive.danger).toBe(true);
    expect(archive.confirm?.confirmLabel).toBe("Archive kit");
  });

  it("an omitted handler is absent, never disabled", () => {
    expect(keys(buildKitActions("K-1", { onOpen: vi.fn() }))).toEqual(["open"]);
    expect(keys(buildKitActions("K-1", { onOpen: vi.fn(), onReinstate: vi.fn() }))).toEqual(["open", "reinstate"]);
  });
});

describe("buildKitBulkActions", () => {
  it("Print list, Force return n (only when a selected kit is out), then Archive last (red, confirmed)", () => {
    const actions = buildKitBulkActions({ onPrintList: vi.fn(), forceReturnCount: 1, onForceReturn: vi.fn(), onArchive: vi.fn() });
    expect(actions.map((a) => a.key)).toEqual(["print-list", "force-return", "archive"]);
    expect(actions.at(-1)!.danger).toBe(true);
    expect(actions.at(-1)!.confirm?.confirmLabel).toBe("Archive kits");
    expect(buildKitBulkActions({ onPrintList: vi.fn(), forceReturnCount: 0, onForceReturn: vi.fn() }).map((a) => a.key)).toEqual(["print-list"]);
  });
});
