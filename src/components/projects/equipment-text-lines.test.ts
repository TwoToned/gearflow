import { describe, it, expect, vi } from "vitest";

import { visibleRowIds } from "@/components/ui/line-row";
import { lineMatches, lineMatchesFilter, EQUIPMENT_FILTERS } from "@/lib/equipment-filter";
import { isUnpricedLine, rowKind } from "@/lib/equipment-row-model";
import { buildCategoryActions } from "@/lib/row-actions/category";
import { buildGroupActions } from "@/lib/row-actions/group";
import { buildTextLineActions } from "@/lib/row-actions/text-line";
import type { RowSelection } from "@/lib/primitives/types";
import { indexSelectableLines } from "./equipment-bulk";
import type { CategoryData, GroupData, LineItemData } from "./equipment-row-types";
import { buildEquipmentSections, withSectionSelection, type EquipmentHandlers, type EquipmentSectionsInput } from "./equipment-sections";
import { summarizeBucket, summarizeJob } from "./equipment-summary";
import { groupMembers, sectionLines, wizardSections } from "./new-job/wizard-sections";

/**
 * Text lines (FEATUREDOCS/10): words, never a line. Every count, flag, filter and bulk index on the Equipment tab
 * leaves them out; the sections render them as `kind: "text"` rows with a words-only ⋯.
 */

const line = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, description: `Line ${id}`, quantity: 1, unitPrice: 10, lineTotal: 10, type: "EQUIPMENT", modelId: "m", model: { name: "M" }, ...over }) as unknown as LineItemData;
// As `mapLineItemDoc` maps one: quantity 0, no price, an empty status.
const text = (id: string, words = `Note ${id}`) =>
  ({ id, description: words, quantity: 0, unitPrice: null, lineTotal: null, type: "TEXT", status: "" }) as unknown as LineItemData;
const group = (id: string, items: LineItemData[]) =>
  ({ id, title: `Group ${id}`, quantity: 1, price: 100, sortOrder: 0, lineItems: items }) as unknown as GroupData;

const cat = {
  id: "c1",
  name: "Audio",
  subtitle: "All mics with clips",
  sortOrder: 0,
  groups: [group("g1", [line("m1"), text("gt")])],
  lineItems: [text("t1", "Stage left"), line("a")],
  mixedGroups: [
    { kind: "lineItem", sortOrder: 0, lineItemId: "t1" },
    { kind: "lineItem", sortOrder: 1, lineItemId: "a" },
    { kind: "project", sortOrder: 2, projectGroupId: "g1" },
  ],
} as unknown as CategoryData;

function input(over: Partial<EquipmentSectionsInput> = {}): EquipmentSectionsInput {
  return {
    categories: [cat],
    uncategorizedItems: [text("u1", "Delivered Friday")],
    orphanProjectGroups: [],
    orphanSubHireGroups: [],
    collapsedCategories: new Set(),
    expandedGroups: new Set(["g1"]),
    pendingRemovalIds: new Set(),
    overbookedMap: {},
    draftSubHireIds: new Set(),
    moneyLocked: false,
    canDrag: true,
    showCost: false,
    handlers: { moveLineToCategory: vi.fn(), moveLineToGroup: vi.fn() } as unknown as EquipmentHandlers,
    ...over,
  };
}

const handlers = () =>
  ({
    moveLineToCategory: vi.fn(),
    moveLineToGroup: vi.fn(),
    editTextInline: vi.fn(),
    openTextLine: vi.fn(),
    removeTextLine: vi.fn(),
    addTextLine: vi.fn(),
    editCategorySubtitle: vi.fn(),
    addToTarget: vi.fn(),
    renameCategory: vi.fn(),
  }) as unknown as EquipmentHandlers;

describe("text lines on the Equipment tab", () => {
  it("render as quiet `text` rows in their place: loose, in a group, uncategorised; never selectable", () => {
    const { sections, rowMeta } = buildEquipmentSections(input());
    const byId = Object.fromEntries(sections.flatMap((s) => s.rows).map((r) => [r.id, r]));
    for (const id of ["t1", "gt", "u1"]) {
      expect(byId[id]).toMatchObject({ kind: "text", selectable: false, facts: {} });
      expect(byId[id].cells).toBeUndefined();
      expect(byId[id].kindTag).toBeUndefined();
      expect(byId[id].flags).toBeUndefined();
      // Sortable like any line.
      expect(rowMeta.has(id)).toBe(true);
    }
    expect(byId.t1.title).toBe("Stage left");
    expect(sections[0].rows.map((r) => r.id)).toEqual(["t1", "a"]);
    // Never in the selection's visible ids, and the tick-all box never covers one.
    const visible = visibleRowIds(sections);
    expect(visible).toEqual(["a", "m1"]);
    const picked = new Set<string>();
    const sel = { isSelected: (id: string) => picked.has(id), toggle: (id: string) => picked.add(id) } as unknown as RowSelection;
    withSectionSelection(sections, sel)[0].section.onToggleSelect?.();
    expect([...picked].sort()).toEqual(["a", "m1"]);
  });

  it("the ⋯ holds only the words verbs, each absent without the handler", () => {
    const withH = buildEquipmentSections(input({ handlers: handlers() })).sections[0].rows[0];
    expect(withH.menu?.items.map((i) => i.label)).toEqual(["Edit text…", "Move to category…", "Move to group…", "Delete"]);
    expect(withH.titleNode).toBeTruthy();
    expect(withH.onOpen).toBeTypeOf("function");
    const without = buildEquipmentSections(input()).sections[0].rows[0];
    expect(without.menu?.items).toEqual([]);
    expect(without.titleNode).toBeUndefined();
    expect(without.onOpen).toBeUndefined();
  });

  it("never counts: the category head's n, the group's `Group · n`, the Uncategorised count", () => {
    const { sections } = buildEquipmentSections(input());
    const head = sections[0].section;
    // a + group g1 (the text line t1 is not a line)
    expect(head.count).toBe(2);
    expect(head.flags).toEqual([]);
    const grp = sections.find((s) => s.section.id === "grp-g1")!.section;
    expect(grp.kindTag?.label).toBe("Group · 1");
    expect(grp.phoneSubtitle).toBe("$100"); // the desktop prints it in the Unit cell
    expect(sections.find((s) => s.section.id === "uncat-zone")!.section.count).toBe(0);
  });

  it("the category head shows its subtitle, and its ⋯ offers Add a text line / Add or Edit subtitle", () => {
    const h = handlers();
    const head = buildEquipmentSections(input({ handlers: h })).sections[0].section;
    expect(head.subtitle).toBe("All mics with clips");
    const labels = head.menu?.items.map((i) => i.label) ?? [];
    expect(labels).toContain("Add a text line…");
    expect(labels).toContain("Edit subtitle…");
    head.menu?.items.find((i) => i.key === "subtitle")?.onSelect();
    expect(h.editCategorySubtitle).toHaveBeenCalledWith(cat);
    const bare = buildCategoryActions({ name: "Video" }, { onEditSubtitle: vi.fn() });
    expect(bare.items.map((i) => i.label)).toEqual(["Add a subtitle…"]);
    expect(buildCategoryActions({ name: "Video" }, {}).items).toEqual([]);
    // A group's ⋯ adds a text member.
    const grp = buildGroupActions({ title: "G" }, { onAddText: vi.fn() });
    expect(grp.items.map((i) => i.label)).toEqual(["Add a text line…"]);
  });

  it("Delete confirms, red and last; the moves are the ordinary line moves", () => {
    const spec = buildTextLineActions({ text: "Stage left" }, { onEditText: vi.fn(), onMoveToCategory: vi.fn(), onRemove: vi.fn() });
    const last = spec.items[spec.items.length - 1];
    expect(last).toMatchObject({ key: "delete", danger: true });
    expect(last.confirm?.title).toBe('Delete "Stage left"?');
    for (const i of spec.items) expect("disabled" in i).toBe(false);
  });
});

describe("text lines never count, flag or filter", () => {
  it("summary: not a line, not unpriced, adds nothing to the subtotal", () => {
    const s = summarizeBucket([line("a"), text("t")], [group("g", [line("m"), text("gt")])], [], {});
    expect(s.lines).toBe(2);
    expect(s.unpriced).toBe(0);
    expect(s.amount).toBe(110);
    const blank = summarizeBucket([text("t")], [], [], {});
    expect(blank).toMatchObject({ lines: 0, unpriced: 0, amount: null });
    const job = summarizeJob({ categories: [cat], uncategorizedItems: [text("u")], orphanProjectGroups: [], orphanSubHireGroups: [], overbookedMap: {} });
    expect(job.lines).toBe(2);
    expect(job.unpriced).toBe(0);
  });

  it("row model: kind `text`, never Unpriced", () => {
    expect(rowKind(text("t"))).toBe("text");
    expect(isUnpricedLine(text("t"))).toBe(false);
    expect(isUnpricedLine(line("x", { unitPrice: null }))).toBe(true);
  });

  it("filter: only `All` keeps a text line; Find matches its words", () => {
    const ctx = { inRollup: true, hasOpenMarker: true, over: { overBy: 2 } as never };
    for (const f of EQUIPMENT_FILTERS) expect(lineMatchesFilter(text("t"), f, ctx)).toBe(f === "all");
    expect(lineMatches(text("t", "Stage left"), { q: "stage", filter: "all" }, ctx)).toBe(true);
    expect(lineMatches(text("t", "Stage left"), { q: "rig", filter: "all" }, ctx)).toBe(false);
    const sections = buildEquipmentSections(input({ filter: { q: "", filter: "unpriced" } })).sections;
    expect(sections.flatMap((s) => s.rows).some((r) => r.kind === "text")).toBe(false);
  });

  it("bulk: a text line is never a selectable line", () => {
    const index = indexSelectableLines({ categories: [cat], uncategorizedItems: [text("u")], orphanProjectGroups: [], orphanSubHireGroups: [] });
    expect([...index.keys()].sort()).toEqual(["a", "m1"]);
  });

  it("the new-job wizard's What step neither lists nor counts one", () => {
    const sections = wizardSections([cat], [text("u")], []);
    expect(sections.map((s) => s.id)).toEqual(["c1"]);
    expect(sectionLines(sections).map((l) => l.id)).toEqual(["a", "m1"]);
    expect(groupMembers(cat.groups[0]).map((l) => l.id)).toEqual(["m1"]);
  });
});
