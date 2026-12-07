// @vitest-environment jsdom
/**
 * Kit accessories per job: the kit add form shows the kit's extras (Default ticked, Optional unticked) and submits
 * the plan; a kit row's ⋯ offers `Edit accessories` (only when the kit has extras) and opens the ONE dialog.
 */
import React from "react";
import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ModelAccessoryDetail } from "@/server/line-items";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const EXTRAS: ModelAccessoryDetail[] = [
  { id: "r1", bulkAssetId: "ba-1", quantity: 2, inclusion: "DEFAULT", assetTag: "XLR", modelName: "XLR Cable" },
  { id: "r2", bulkAssetId: "k:r2", quantity: 1, inclusion: "OPTIONAL", assetTag: "Flight case", modelName: "Flight case" },
];
const h = vi.hoisted(() => ({ addKit: vi.fn(() => Promise.resolve({ id: "li" })) }));

vi.mock("@/hooks/use-kit-accessory-details", () => ({
  useKitAccessoryDetails: (kitId?: string) => (kitId ? EXTRAS : undefined),
  useKitsWithAccessories: () => new Set<string>(),
}));
vi.mock("@/hooks/use-line-item-writes", () => ({ useLineItemWrites: () => ({ enabled: true, addKit: h.addKit, updateAccessoryPlan: vi.fn() }) }));
vi.mock("@/hooks/use-server-mutation", () => ({
  useServerMutation: (o: { mutationFn: () => Promise<unknown>; onSuccess?: () => void }) => ({
    isPending: false,
    mutate: () => void o.mutationFn().then(() => o.onSuccess?.()),
  }),
}));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: { available: true } }) }));
vi.mock("@/hooks/use-project-detail", () => ({ refreshProjectDetail: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-kits", () => ({
  useKitSearch: () => [{ id: "kit1", assetTag: "KIT-1", name: "Mic kit", isActive: true }],
  useKit: (id?: string) => (id ? { id, assetTag: "KIT-1", name: "Mic kit" } : undefined),
}));
vi.mock("@/hooks/use-categories", () => ({ useCategories: () => [] }));
vi.mock("@/server/line-items", () => ({ checkKitAvailability: vi.fn() }));
vi.mock("@/components/ui/combobox-picker", () => ({
  ComboboxPicker: ({ onChange }: { onChange: (v: string) => void }) => <button type="button" onClick={() => onChange("kit1")}>pick kit</button>,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("../line-assets-indicator", () => ({ LineAssetsIndicator: () => null }));

import { KitAddForm } from "../kit-add-form";
import { LineRowList } from "@/components/ui/line-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { buildEquipmentSections, equipmentColumns, type EquipmentHandlers } from "../equipment-sections";
import type { CategoryData, LineItemData } from "../equipment-row-types";

describe("KitAddForm extras", () => {
  it("shows the Default ticked and the Optional unticked, and submits the plan", async () => {
    render(<KitAddForm projectId="p1" onInvalidate={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByText("pick kit"));
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    fireEvent.click(boxes[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Add kit" }));
    await waitFor(() => expect(h.addKit).toHaveBeenCalled());
    const opts = (h.addKit.mock.calls[0] as unknown[])[2] as { accessoryPlan: unknown };
    expect(opts.accessoryPlan).toEqual({ excluded: [], added: [{ bulkAssetId: "k:r2" }], excludedReasons: [] });
  });
});

describe("KitAddForm Default untick", () => {
  it("asks for a reason (kit wording) and submits it in excludedReasons", async () => {
    h.addKit.mockClear();
    render(<KitAddForm projectId="p1" onInvalidate={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByText("pick kit"));
    await userEvent.click((await screen.findAllByRole("checkbox"))[0]!);
    expect(await screen.findByText(/ships with every copy of this kit/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "client has their own" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Add kit" }));
    await waitFor(() => expect(h.addKit).toHaveBeenCalled());
    const opts = (h.addKit.mock.calls[0] as unknown[])[2] as { accessoryPlan: unknown };
    expect(opts.accessoryPlan).toEqual({ excluded: ["ba-1"], added: [], excludedReasons: [{ bulkAssetId: "ba-1", reason: "client has their own" }] });
  });
});

const kitLine = { id: "k1", description: "Mic kit", kitId: "kit1", quantity: 1, unitPrice: 10, lineTotal: 10, type: "EQUIPMENT", pricingMode: "KIT_PRICE", childLineItems: [] } as unknown as LineItemData;

function renderRow(kitsWithAccessories: Set<string>) {
  const editAccessories = vi.fn();
  const handlers = {
    editLine: vi.fn(), moveLineToCategory: vi.fn(), moveLineToGroup: vi.fn(), editAccessories, takeOffAccessory: vi.fn(),
    removeLine: vi.fn(), setMarker: vi.fn(), toggleLinePriceReveal: vi.fn(), toggleLineDisclosure: vi.fn(), toggleLineRoi: vi.fn(), inlineUpdate: vi.fn(),
  } as unknown as EquipmentHandlers;
  const cat = { id: "c1", name: "Audio", sortOrder: 0, groups: [], lineItems: [kitLine], mixedGroups: [{ kind: "lineItem", sortOrder: 0, lineItemId: "k1" }] } as unknown as CategoryData;
  const { sections } = buildEquipmentSections({
    categories: [cat], uncategorizedItems: [], orphanProjectGroups: [], orphanSubHireGroups: [], collapsedCategories: new Set(),
    expandedGroups: new Set(), pendingRemovalIds: new Set(), overbookedMap: {}, draftSubHireIds: new Set(), moneyLocked: false,
    canDrag: false, showCost: false, kitsWithAccessories, handlers,
  });
  render(<TooltipProvider><LineRowList columns={equipmentColumns(false)} sections={sections} /></TooltipProvider>);
  return editAccessories;
}

describe("kit row ⋯", () => {
  it("offers Edit accessories when the kit has extras and fires the one editor", async () => {
    const editAccessories = renderRow(new Set(["kit1"]));
    await userEvent.click(screen.getByRole("button", { name: /Mic kit actions/ }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /Edit accessories/ }));
    expect(editAccessories).toHaveBeenCalledWith(kitLine);
  });

  it("keeps Edit accessories on a kit line that already carries accessory children, even if the kit lost its extras", async () => {
    const stale = { ...kitLine, childLineItems: [{ id: "a1", childKind: "ACCESSORY" }] } as unknown as LineItemData;
    kitLine.childLineItems = stale.childLineItems;
    try {
      renderRow(new Set());
      await userEvent.click(screen.getByRole("button", { name: /Mic kit actions/ }));
      expect(await screen.findByRole("menuitem", { name: /Edit accessories/ })).toBeTruthy();
    } finally {
      kitLine.childLineItems = [];
    }
  });

  it("omits Edit accessories when the kit has none", async () => {
    renderRow(new Set());
    await userEvent.click(screen.getByRole("button", { name: /Mic kit actions/ }));
    await screen.findAllByRole("menuitem");
    expect(screen.queryByRole("menuitem", { name: /Edit accessories/ })).toBeNull();
  });
});
