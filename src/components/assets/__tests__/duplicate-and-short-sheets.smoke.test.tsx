// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  model: { duplicateFrom: vi.fn(), undoDuplicate: vi.fn(), create: vi.fn(), update: vi.fn() },
  asset: { create: vi.fn(), update: vi.fn(), undoUpdate: vi.fn(), remove: vi.fn() },
  push: vi.fn(),
  announced: [] as { title: string; performUndo?: () => Promise<unknown> }[],
}));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/hooks/use-model-writes", () => ({ useModelWrites: () => h.model }));
vi.mock("@/hooks/use-asset-writes", () => ({ useAssetWrites: () => h.asset }));
vi.mock("@/hooks/use-test-profiles", () => ({ useTestProfiles: () => [] }));
vi.mock("@/hooks/use-categories", () => ({ useCategoriesWithParent: () => [] }));
vi.mock("@/hooks/use-org-tags", () => ({ useOrgTags: () => [] }));
vi.mock("@/hooks/use-xero-linked", () => ({ useXeroLinked: () => false }));
vi.mock("@/hooks/use-activation-milestones", () => ({ useActiveMilestoneKey: () => undefined, useActivationMilestones: () => undefined }));
vi.mock("@/server/settings", () => ({ peekNextAssetTags: vi.fn(async () => ["AURA-04"]) }));
vi.mock("@/components/assets/use-tag-taken", () => ({ useTagTaken: () => vi.fn(async () => null) }));
vi.mock("@/components/assets/use-asset-sheet-lookups", () => ({
  useAssetSheetLookups: () => ({ models: [], locations: [{ id: "l1", name: "Warehouse A", type: "WAREHOUSE", parent: null }], suppliers: [], orgTags: [], supplierOrders: [] }),
}));
vi.mock("@/lib/list-write-toast", () => ({
  announceListWrite: (a: { title: string; performUndo?: () => Promise<unknown> }) => void h.announced.push(a),
}));
vi.mock("@/components/custom-fields/custom-fields-input", () => ({ CustomFieldsInput: () => null }));
vi.mock("@/components/assets/quick-create-category", () => ({ QuickCreateCategory: () => null }));
vi.mock("@/components/assets/quick-create-location", () => ({ QuickCreateLocation: () => null }));
vi.mock("@/components/assets/quick-create-supplier", () => ({ QuickCreateSupplier: () => null }));
vi.mock("@/components/assets/quick-create-supplier-order", () => ({ QuickCreateSupplierOrder: () => null }));

import { ModelSheet } from "@/components/assets/model-sheet";
import { AssetSheet } from "@/components/assets/asset-sheet";
import { modelToFormValues } from "@/lib/model-edit-values";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

describe("Duplicate model sheet", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    h.announced.length = 0;
    h.model.duplicateFrom.mockResolvedValue({ id: "new1", name: "MAC Aura (copy)", auditId: "aud1" });
    h.model.undoDuplicate.mockResolvedValue({ deleted: "new1" });
  });

  it("opens pre-filled with the copy words, saves through ONE duplicate write, and its toast Undo reverses exactly that copy", async () => {
    const values = { ...modelToFormValues({ id: "m1", name: "MAC Aura", dailyRate: 85, assetType: "SERIALIZED", isActive: true }), name: "MAC Aura (copy)", sku: "" };
    const onSaved = vi.fn();
    render(<ModelSheet mode="duplicate" sourceId="m1" values={values} onClose={vi.fn()} onSaved={onSaved} />);
    expect(screen.getByRole("dialog", { name: "Duplicate model" })).toBeTruthy();
    expect(screen.getByText(/Copies rates, specifications, the accessory plan and checks/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Create model" }));
    await waitFor(() => expect(h.model.duplicateFrom).toHaveBeenCalledTimes(1));
    expect(h.model.duplicateFrom.mock.calls[0][0]).toBe("m1");
    expect(h.model.duplicateFrom.mock.calls[0][1]).toMatchObject({ name: "MAC Aura (copy)", dailyRate: 85 });
    expect(h.model.create).not.toHaveBeenCalled();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "new1" })));
    await h.announced[0].performUndo!();
    expect(h.model.undoDuplicate).toHaveBeenCalledWith("new1", "aud1");
    expect(h.push).toHaveBeenCalledWith("/assets/models/m1");
  });
});

describe("Short New-asset sheet", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    h.asset.create.mockResolvedValue({ id: "a-new" });
  });

  it("shows only the unit's own fields with the model fixed, and `Create and add another`", async () => {
    render(
      <AssetSheet
        state={{ mode: "create", kind: "serialized", defaults: { modelId: "m1" }, short: { modelName: "MAC Aura XB", requiresTestAndTag: true } }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog", { name: "New MAC Aura XB" })).toBeTruthy();
    expect(screen.queryByText("Equipment model")).toBeNull();
    expect(screen.queryByText("Serialised unit")).toBeNull();
    for (const label of ["Tag", "Serial number", "Location", "Condition", "Purchase price ($)", "Test & tag due"]) expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    expect((screen.getByLabelText("Test & tag due") as HTMLInputElement).placeholder).toBe("Set on first test");
    expect(screen.getByRole("button", { name: "Create and add another" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Create asset" }));
    await waitFor(() => expect(h.asset.create).toHaveBeenCalledTimes(1));
    expect(h.asset.create.mock.calls[0][0]).toMatchObject({ modelId: "m1", assetTag: "AURA-04" });
  });
});
