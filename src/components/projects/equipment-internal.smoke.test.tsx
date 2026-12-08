// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList } from "@/components/ui/line-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildEquipmentSections, equipmentColumns, type EquipmentHandlers } from "./equipment-sections";
import type { CategoryData, GroupData, LineItemData } from "./equipment-row-types";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./line-assets-indicator", () => ({ LineAssetsIndicator: () => null }));

const gear = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, description: `Speaker ${id}`, modelId: "m", quantity: 2, unitPrice: 50, lineTotal: 100, type: "EQUIPMENT", model: { name: "Speaker" }, ...over }) as unknown as LineItemData;
const group = (id: string, over: Record<string, unknown> = {}, items: LineItemData[] = []) =>
  ({ id, title: id, quantity: 1, price: 400, sortOrder: 0, lineItems: items, ...over }) as unknown as GroupData;
const category = (over: Record<string, unknown>, lines: LineItemData[], groups: GroupData[] = []) =>
  ({
    id: "c1", name: "Audio", sortOrder: 0, groups, lineItems: lines,
    mixedGroups: [
      ...lines.map((l, i) => ({ kind: "lineItem", sortOrder: i, lineItemId: l.id })),
      ...groups.map((g, i) => ({ kind: "project", sortOrder: 10 + i, projectGroupId: g.id })),
    ],
    ...over,
  }) as unknown as CategoryData;

function setup(cat: CategoryData) {
  const h = {
    editLine: vi.fn(), moveLineToCategory: vi.fn(), moveLineToGroup: vi.fn(), editAccessories: vi.fn(), removeLine: vi.fn(), setMarker: vi.fn(),
    toggleLinePriceReveal: vi.fn(), toggleLineDisclosure: vi.fn(), toggleLineRoi: vi.fn(), inlineUpdate: vi.fn(), addToTarget: vi.fn(),
    renameCategory: vi.fn(), removeCategory: vi.fn(), setPricingDisplay: vi.fn(), toggleGroup: vi.fn(), toggleLineOptional: vi.fn(),
    toggleLineInternal: vi.fn(), toggleGroupInternal: vi.fn(), toggleCategoryInternal: vi.fn(),
  };
  const { sections } = buildEquipmentSections({
    categories: [cat], uncategorizedItems: [], orphanProjectGroups: [], orphanSubHireGroups: [],
    collapsedCategories: new Set(), expandedGroups: new Set(cat.groups.map((g) => g.id)), pendingRemovalIds: new Set(),
    overbookedMap: {}, draftSubHireIds: new Set(), moneyLocked: false, canDrag: true, showCost: false,
    handlers: h as unknown as EquipmentHandlers,
  });
  render(
    <TooltipProvider>
      <LineRowList columns={equipmentColumns(false)} sections={sections} />
    </TooltipProvider>,
  );
  return h;
}

const items = async () => (await screen.findAllByRole("menuitem")).map((i) => i.textContent?.replace(/[EMD]$/, ""));

describe("Equipment tab: Internal (jsdom, menus opened)", () => {
  it("a category head menu offers Mark internal and fires the category toggle", async () => {
    const h = setup(category({}, [gear("a")]));
    await userEvent.click(screen.getByRole("button", { name: "Audio actions" }));
    expect(await items()).toContain("Mark internal");
    await userEvent.click(screen.getByRole("menuitem", { name: /Mark internal/ }));
    expect(h.toggleCategoryInternal).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));
  });

  it("an Internal category says so, offers Make it billable, and its lines print `Internal` instead of a price", async () => {
    const line = gear("a", { internal: true, internalSource: "category", pricedUnderLock: true });
    const h = setup(category({ internal: true }, [line]));
    expect(screen.getAllByText("Internal").length).toBeGreaterThan(0);
    expect(screen.queryByText("Unpriced")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Audio actions" }));
    expect(await items()).toContain("Make it billable");
    await userEvent.click(screen.getByRole("menuitem", { name: /Make it billable/ }));
    expect(h.toggleCategoryInternal).toHaveBeenCalledOnce();
  });

  it("a line inside an Internal category has neither Mark internal nor Make it billable, and no Make optional", async () => {
    setup(category({ internal: true }, [gear("a", { internal: true, internalSource: "category" })]));
    await userEvent.click(screen.getByRole("button", { name: "Speaker a actions" }));
    const labels = await items();
    expect(labels).not.toContain("Mark internal");
    expect(labels).not.toContain("Make it billable");
    expect(labels).not.toContain("Mark optional");
  });

  it("an own-flag line offers Make it billable; a billable line offers Mark internal and fires the line toggle", async () => {
    const h = setup(category({}, [gear("own", { internal: true, internalSource: "line" }), gear("plain")]));
    await userEvent.click(screen.getByRole("button", { name: "Speaker own actions" }));
    expect(await items()).toContain("Make it billable");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Speaker plain actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Mark internal/ }));
    expect(h.toggleLineInternal).toHaveBeenCalledWith(expect.objectContaining({ id: "plain" }));
  });

  it("a group inside an Internal category shows neither verb (inherited); an own-flag group offers Make it billable", async () => {
    const inherited = group("Inherited", { internal: true, internalSource: "category" }, [gear("m1", { internal: true, internalSource: "category" })]);
    setup(category({ internal: true }, [], [inherited]));
    await userEvent.click(screen.getByRole("button", { name: "Inherited actions" }));
    const labels = await items();
    expect(labels).not.toContain("Mark internal");
    expect(labels).not.toContain("Make it billable");
  });

  it("an own-flag group offers Make it billable and fires the group toggle", async () => {
    const own = group("Own", { internal: true, internalSource: "group" }, [gear("m1", { internal: true, internalSource: "group" })]);
    const h = setup(category({}, [], [own]));
    await userEvent.click(screen.getByRole("button", { name: "Own actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Make it billable/ }));
    expect(h.toggleGroupInternal).toHaveBeenCalledWith(expect.objectContaining({ id: "Own" }));
    expect(within(document.body).getAllByText("Internal (from group)").length).toBeGreaterThan(0);
  });
});
