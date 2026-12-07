// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList } from "@/components/ui/line-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildEquipmentSections, equipmentColumns, type EquipmentHandlers } from "./equipment-sections";
import type { CategoryData, GroupData, LineItemData } from "./equipment-row-types";

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));
// The serial indicator reads the reassign context; the rows under test do not need it.
vi.mock("./line-assets-indicator", () => ({ LineAssetsIndicator: () => null }));

const gear = (id: string) =>
  ({ id, description: `Speaker ${id}`, modelId: "m", quantity: 2, unitPrice: 50, lineTotal: 100, type: "EQUIPMENT", model: { name: "Speaker" } }) as unknown as LineItemData;
const text = (id: string, words: string) => ({ id, description: words, quantity: 0, unitPrice: null, lineTotal: null, type: "TEXT", status: "" }) as unknown as LineItemData;
const group = { id: "g1", title: "Foh rig", quantity: 1, price: 400, sortOrder: 0, lineItems: [gear("m1"), text("gt", "Rigged by our crew")] } as unknown as GroupData;

const cat = {
  id: "c1",
  name: "Audio",
  subtitle: "Supplied with all cabling",
  sortOrder: 0,
  groups: [group],
  lineItems: [text("t1", "Stage left"), gear("a")],
  mixedGroups: [
    { kind: "lineItem", sortOrder: 0, lineItemId: "t1" },
    { kind: "lineItem", sortOrder: 1, lineItemId: "a" },
    { kind: "project", sortOrder: 2, projectGroupId: "g1" },
  ],
} as unknown as CategoryData;

function setup() {
  const h = {
    editLine: vi.fn(), moveLineToCategory: vi.fn(), moveLineToGroup: vi.fn(), editAccessories: vi.fn(), removeLine: vi.fn(), setMarker: vi.fn(),
    toggleLinePriceReveal: vi.fn(), toggleLineDisclosure: vi.fn(), toggleLineRoi: vi.fn(), inlineUpdate: vi.fn(), addToTarget: vi.fn(),
    renameCategory: vi.fn(), removeCategory: vi.fn(), setPricingDisplay: vi.fn(), toggleGroup: vi.fn(),
    editTextInline: vi.fn().mockResolvedValue(true), openTextLine: vi.fn(), removeTextLine: vi.fn(), addTextLine: vi.fn(), editCategorySubtitle: vi.fn(),
  };
  const { sections } = buildEquipmentSections({
    categories: [cat],
    uncategorizedItems: [text("u1", "Delivered Friday morning")],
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
    handlers: h as unknown as EquipmentHandlers,
  });
  const selection = { selected: new Set<string>(), isSelected: () => false, pageState: "none" as const, toggle: vi.fn(), togglePage: vi.fn(), clear: vi.fn(), count: 0 };
  render(
    <TooltipProvider>
      <LineRowList columns={equipmentColumns(false)} sections={sections} selection={selection} />
    </TooltipProvider>,
  );
  return h;
}

const textRow = (id: string) => document.querySelector(`[data-row-id='${id}'][data-text-row]`) as HTMLElement;

describe("Equipment text lines and category subtitles (desktop)", () => {
  beforeEach(() => {
    mobile.value = false;
  });

  it("renders text rows loose, in a group (one step in) and uncategorised, with no box or figures", () => {
    setup();
    for (const id of ["t1", "gt", "u1"]) {
      const row = textRow(id);
      expect(row.tagName).toBe("TR");
      expect(within(row).queryByRole("checkbox")).toBeNull();
      expect(row.textContent).not.toMatch(/\$/);
    }
    expect(textRow("gt").getAttribute("data-depth")).toBe("1");
    expect(textRow("gt").querySelector("[data-child-glyph]")).toBeTruthy();
    // A gear row still has its box; the text row spans the fact columns.
    expect(within(document.querySelector("tr[data-row-id='a']") as HTMLElement).getByRole("checkbox")).toBeTruthy();
    expect(textRow("t1").querySelectorAll("td")).toHaveLength(3);
    expect(screen.getByText("Supplied with all cabling")).toBeTruthy();
  });

  it("the words edit in place (Enter saves through the one handler)", async () => {
    const h = setup();
    await userEvent.click(within(textRow("t1")).getByRole("button", { name: "Stage left" }));
    const input = within(textRow("t1")).getByRole("textbox", { name: "Text line: Stage left" });
    await userEvent.clear(input);
    await userEvent.type(input, "Stage right{Enter}");
    expect(h.editTextInline).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), "Stage right");
  });

  it("opens the text row ⋯: Edit text, the moves, Delete (confirmed)", async () => {
    const h = setup();
    await userEvent.click(within(textRow("t1")).getByRole("button", { name: "Stage left actions" }));
    const labels = (await screen.findAllByRole("menuitem")).map((i) => i.textContent?.replace(/[EMD]$/, ""));
    expect(labels).toEqual(["Edit text…", "Move to category…", "Move to group…", "Delete"]);
    await userEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete text line" }));
    expect(h.removeTextLine).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
  });

  it("opens the category ⋯: Add a text line, Edit subtitle", async () => {
    const h = setup();
    await userEvent.click(screen.getByRole("button", { name: "Audio actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Edit subtitle…/ }));
    expect(h.editCategorySubtitle).toHaveBeenCalledWith(cat);
    await userEvent.click(screen.getByRole("button", { name: "Audio actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Add a text line…/ }));
    expect(h.addTextLine).toHaveBeenCalledWith({ categoryId: "c1", label: "Audio" });
  });
});

describe("Equipment text lines (phone)", () => {
  beforeEach(() => {
    mobile.value = true;
  });

  it("a quiet row with no box; a tap opens the edit sheet, never the row editor", async () => {
    const h = setup();
    for (const id of ["t1", "gt", "u1"]) {
      expect(textRow(id).tagName).toBe("DIV");
      expect(within(textRow(id)).queryByRole("checkbox")).toBeNull();
    }
    expect(screen.getByText("Supplied with all cabling")).toBeTruthy();
    await userEvent.click(within(textRow("t1")).getByText("Stage left"));
    expect(h.openTextLine).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
    expect(h.editLine).not.toHaveBeenCalled();
  });

  it("the ⋯ opens as a sheet with the words verbs", async () => {
    const h = setup();
    await userEvent.click(within(textRow("gt")).getByRole("button", { name: "Rigged by our crew actions" }));
    await userEvent.click(await screen.findByRole("button", { name: /Edit text…/ }));
    expect(h.openTextLine).toHaveBeenCalledWith(expect.objectContaining({ id: "gt" }));
  });
});
