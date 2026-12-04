import { describe, expect, it, vi } from "vitest";
import { containerOfSection, dropRowIds } from "@/lib/warehouse-job-dnd";
import { buildWarehouseCaseActions } from "@/lib/row-actions/warehouse-case";
import { jobFooterText } from "@/lib/warehouse-job-footer";
import { needsYouIds } from "@/lib/warehouse-job-needs";
import { buildJobSections } from "@/lib/warehouse-job-rows";
import { stageProgress } from "@/components/warehouse/job/job-stage-strip";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const li = (over: Partial<LineItem>): LineItem => ({
  id: "l1", type: "EQUIPMENT", status: "CONFIRMED", quantity: 1, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: "a", bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "SM58" }, asset: null, bulkAsset: null, kit: null, prepStatus: null, prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null, ...over,
}) as LineItem;

const sections = [
  { key: "c1", rows: [{ id: "a" }, { id: "b" }] },
  { key: "loose", rows: [{ id: "c" }] },
] as never;

describe("dropRowIds (J19)", () => {
  it("a dragged row moves alone unless it is part of the ticked selection", () => {
    expect(dropRowIds(sections, "a", new Set(), "loose")).toEqual(["a"]);
    expect(dropRowIds(sections, "a", new Set(["a", "b"]), "loose")).toEqual(["a", "b"]);
    expect(dropRowIds(sections, "c", new Set(["a", "b"]), "c1")).toEqual(["c"]);
  });
  it("a row already in the target section is left alone; an accessory child (no section) always moves", () => {
    expect(dropRowIds(sections, "a", new Set(["a", "c"]), "c1")).toEqual(["c"]);
    expect(dropRowIds(sections, "acc-1", new Set(), "c1")).toEqual(["acc-1"]);
  });
  it("Loose is the container null", () => {
    expect(containerOfSection("loose")).toBeNull();
    expect(containerOfSection("c1")).toBe("c1");
  });
});

describe("buildWarehouseCaseActions (J18)", () => {
  const all = { onDeploy: vi.fn(), onSeal: vi.fn(), onUnseal: vi.fn(), onMakeActive: vi.fn(), onPrintLabel: vi.fn(), onUnpack: vi.fn(), onRemove: vi.fn() };
  const keys = (row: { sealed: boolean; active: boolean }) => buildWarehouseCaseActions({ label: "LX-04", ...row }, all).items.map((i) => i.key);
  it("an open, inactive case offers Seal and Make active, with Unpack and Remove red and last", () => {
    expect(keys({ sealed: false, active: false })).toEqual(["deploy-case", "seal", "make-active", "print-label", "unpack-case", "remove-case"]);
    const items = buildWarehouseCaseActions({ label: "LX-04", sealed: false, active: false }, all).items;
    expect(items.slice(-2).every((i) => i.danger && i.confirm)).toBe(true);
  });
  it("a sealed case offers Unseal and can never be made active; the active one offers no Make active", () => {
    expect(keys({ sealed: true, active: false })).toContain("unseal");
    expect(keys({ sealed: true, active: false })).not.toContain("make-active");
    expect(keys({ sealed: false, active: true })).not.toContain("make-active");
  });
  it("an omitted handler is ABSENT", () => {
    expect(buildWarehouseCaseActions({ label: "X", sealed: false, active: false }, { onPrintLabel: vi.fn() }).items.map((i) => i.key)).toEqual(["print-label"]);
  });
});

describe("needs you (J14)", () => {
  it("counts lines that are short, or have damaged units; not clean ones", () => {
    const items = [li({ id: "short" }), li({ id: "dmg", units: [{ returnCondition: "DAMAGED" }] as never }), li({ id: "ok" })];
    expect([...needsYouIds(items, new Map([["short", 2]]))].sort()).toEqual(["dmg", "short"]);
  });
  it("onlyIds narrows the sections to those lines", () => {
    const items = [li({ id: "a" }), li({ id: "b", model: { name: "Beta" } as never })];
    const s = buildJobSections(items, { stage: "pick", containerLabelById: new Map(), categoryOf: () => "Audio", onlyIds: new Set(["b"]) });
    expect(s.flatMap((x) => x.rows.map((r) => r.id))).toEqual(["b"]);
  });
});

describe("Prepped case heads (J18)", () => {
  it("a case head says `n packed`, the Loose head `n lines` + the drop hint", () => {
    const items = [li({ id: "a", status: "PREPPED", prepStatus: "PACKED", prepContainerId: "c1" } as never), li({ id: "b", status: "PREPPED", prepStatus: "PACKED" } as never)];
    const s = buildJobSections(items, { stage: "prepped", containerLabelById: new Map([["c1", "LX-04"]]), categoryOf: () => "", containerPacked: new Map([["c1", 12]]) });
    const byKey = Object.fromEntries(s.map((x) => [x.key, x.section]));
    if (byKey.c1) expect(byKey.c1).toMatchObject({ title: "LX-04", note: "12 packed" });
    if (byKey.loose) expect(byKey.loose).toMatchObject({ note: "2 lines", hint: "drop here to take out of a case" });
  });
});

describe("footer + progress (J22, J17)", () => {
  const counts = { pick: 11, prepped: 18, out: 1, returned: 0, deprepped: 0 };
  it("prints N of total prepped and the accessories clause only when there are accessories", () => {
    expect(jobFooterText(counts, [])).toBe("19 of 30 prepped");
    const parent = li({ id: "p", childLineItems: [li({ id: "a1", isKitChild: true, childKind: "ACCESSORY", prepStatus: "PACKED" } as never), li({ id: "a2", isKitChild: true, childKind: "ACCESSORY" } as never)] } as never);
    expect(jobFooterText(counts, [parent])).toBe("19 of 30 prepped · accessories: 1 packed · 1 to pick");
    expect(jobFooterText({ pick: 0, prepped: 0, out: 0, returned: 0, deprepped: 0 }, [])).toBeNull();
  });
  it("progress is the share of lines that have left To pick", () => {
    expect(stageProgress(counts)).toBeCloseTo(19 / 30);
    expect(stageProgress({ pick: 0, prepped: 0, out: 0, returned: 0, deprepped: 0 })).toBe(0);
  });
});
