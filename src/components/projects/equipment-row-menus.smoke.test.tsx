// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LineRowList } from "@/components/ui/line-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildEquipmentSections, equipmentColumns, type EquipmentHandlers } from "./equipment-sections";
import type { CategoryData, LineItemData } from "./equipment-row-types";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
// The serial indicator reads the reassign context; the menus under test do not.
vi.mock("./line-assets-indicator", () => ({ LineAssetsIndicator: () => null }));

const acc = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, description: `Cable ${id}`, quantity: 4, unitPrice: null, lineTotal: null, isKitChild: true, childKind: "ACCESSORY", bulkAssetId: id, accessoryInclusion: "DEFAULT", ...over }) as unknown as LineItemData;

const parent = {
  id: "p1",
  description: "Source Four",
  modelId: "m1",
  quantity: 4,
  unitPrice: 25,
  lineTotal: 100,
  type: "EQUIPMENT",
  model: { name: "Source Four" },
  accessoryPlan: { excluded: [], added: [] },
  childLineItems: [acc("c1")],
} as unknown as LineItemData;

const cat = {
  id: "c1",
  name: "Lighting",
  sortOrder: 0,
  groups: [],
  lineItems: [parent],
  mixedGroups: [{ kind: "lineItem", sortOrder: 0, lineItemId: "p1" }],
} as unknown as CategoryData;

function setup() {
  const takeOffAccessory = vi.fn();
  const editAccessories = vi.fn();
  const toggleLineOptional = vi.fn();
  const handlers = {
    editLine: vi.fn(), moveLineToCategory: vi.fn(), moveLineToGroup: vi.fn(), editAccessories, takeOffAccessory, toggleLineOptional,
    removeLine: vi.fn(), setMarker: vi.fn(), toggleLinePriceReveal: vi.fn(), toggleLineDisclosure: vi.fn(), toggleLineRoi: vi.fn(),
    inlineUpdate: vi.fn(),
  } as unknown as EquipmentHandlers;
  const { sections } = buildEquipmentSections({
    categories: [cat],
    uncategorizedItems: [],
    orphanProjectGroups: [],
    orphanSubHireGroups: [],
    collapsedCategories: new Set(),
    expandedGroups: new Set(),
    pendingRemovalIds: new Set(),
    overbookedMap: {},
    stockMap: { p1: { free: 2, total: 10 } },
    draftSubHireIds: new Set(),
    moneyLocked: false,
    canDrag: false,
    showCost: false,
    handlers,
  });
  render(
    <TooltipProvider>
      <LineRowList columns={equipmentColumns(false)} sections={sections} />
    </TooltipProvider>,
  );
  return { takeOffAccessory, editAccessories, toggleLineOptional };
}

describe("Equipment row menus (jsdom)", () => {
  it("the Availability cell says `2 of 10 free` and the row carries no Stage / Disc. column", () => {
    setup();
    expect(screen.getByText("2 of 10 free")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Stage" })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Disc." })).toBeNull();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["", "Item", "Availability", "Qty", "Unit", "Total", ""]);
  });

  it("opens the gear line ⋯ in the §7.1 order and fires Mark optional", async () => {
    const { toggleLineOptional } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Source Four actions" }));
    const labels = (await screen.findAllByRole("menuitem")).map((i) => i.textContent?.replace(/[EMD]$/, ""));
    expect(labels.slice(0, 2)).toEqual(["Edit", "Edit accessories"]);
    expect(labels).toContain("Move to…");
    expect(labels.indexOf("Mark optional")).toBeGreaterThan(labels.indexOf("Move to…"));
    expect(labels[labels.length - 1]).toBe("Delete");
    await userEvent.click(screen.getByRole("menuitem", { name: /Mark optional/ }));
    expect(toggleLineOptional).toHaveBeenCalledOnce();
  });

  it("an accessory row (expanded) has an included circle and a ⋯ that removes it with a reason", async () => {
    const { takeOffAccessory } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Expand" }));
    const row = document.querySelector("tr[data-child-row]") as HTMLElement;
    expect(within(row).getByText("DEFAULT", { exact: false })).toBeTruthy();
    expect(within(row).getByText("Included")).toBeTruthy();
    expect(within(row).getByText("no charge")).toBeTruthy();
    expect(within(row).getByText("×1 per unit")).toBeTruthy();
    await userEvent.click(within(row).getByRole("button", { name: "Cable c1 actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove with a reason…" }));
    expect(takeOffAccessory).toHaveBeenCalledWith(parent, expect.objectContaining({ id: "c1" }));
  });

  it("the included circle itself removes the accessory", async () => {
    const { takeOffAccessory } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Expand" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove Cable c1 (with a reason)" }));
    expect(takeOffAccessory).toHaveBeenCalledOnce();
  });
});
