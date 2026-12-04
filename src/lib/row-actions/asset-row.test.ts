import { describe, expect, it, vi } from "vitest";

import { buildAssetActions } from "./asset";

const keys = (spec: { items: { key: string }[] }) => spec.items.map((i) => i.key);
const all = {
  onOpen: vi.fn(),
  onEdit: vi.fn(),
  job: { number: "2341", onOpen: vi.fn() },
  onMove: vi.fn(),
  onScheduleService: vi.fn(),
  onPrintLabel: vi.fn(),
  onDuplicate: vi.fn(),
  onForceReturn: vi.fn(),
  onRetire: vi.fn(),
  onReinstate: vi.fn(),
};

describe("buildAssetActions (registry row)", () => {
  it("an available unit: Open, Edit, Move, Schedule, Duplicate, Print label, Retire last (red, confirmed)", () => {
    const spec = buildAssetActions({ id: "a", title: "AV-1", kind: "serialized", status: "AVAILABLE" }, { ...all, job: undefined });
    expect(keys(spec)).toEqual(["open", "edit", "move", "schedule", "duplicate", "print", "retire"]);
    const retire = spec.items.at(-1)!;
    expect(retire.danger).toBe(true);
    expect(retire.confirm).toBeDefined();
  });

  it("a unit that is out offers its Job and Force return, and no Retire", () => {
    const spec = buildAssetActions({ id: "a", title: "AV-1", kind: "serialized", status: "CHECKED_OUT" }, all);
    expect(keys(spec)).toContain("job");
    expect(spec.items.find((i) => i.key === "job")!.label).toBe("Job #2341");
    expect(keys(spec)).toContain("force");
    expect(keys(spec)).not.toContain("retire");
  });

  it("a retired unit offers Reinstate and never Retire or Force return", () => {
    const k = keys(buildAssetActions({ id: "a", title: "AV-1", kind: "serialized", status: "RETIRED" }, all));
    expect(k).toContain("reinstate");
    expect(k).not.toContain("retire");
    expect(k).not.toContain("force");
  });

  it("a bulk row offers Open, Edit, Print label and Retire (Reinstate once retired); an omitted handler is absent", () => {
    expect(keys(buildAssetActions({ id: "a", title: "XLR", kind: "bulk", status: "ACTIVE" }, all))).toEqual(["open", "edit", "print", "retire"]);
    expect(keys(buildAssetActions({ id: "a", title: "XLR", kind: "bulk", status: "RETIRED" }, all))).toEqual(["open", "edit", "reinstate", "print"]);
    expect(keys(buildAssetActions({ id: "a", title: "AV-1", kind: "serialized", status: "AVAILABLE" }, { onOpen: vi.fn() }))).toEqual(["open"]);
  });
});
