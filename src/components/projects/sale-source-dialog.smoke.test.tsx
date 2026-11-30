// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org_1" } }) }));
vi.mock("@/hooks/use-authed-query", () => ({
  useAuthedQuery: (_fn: unknown, args: unknown) =>
    args === "skip" ? undefined : [{ id: "b1", assetTag: "B-1", availableQuantity: 18, totalQuantity: 20, isActive: true }],
}));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/server/line-items", () => ({ lookupAssetByTag: vi.fn() }));
vi.mock("../../../convex/_generated/api", () => ({ api: { bulkAssets: { listByModel: "listByModel" } } }));

import { SaleSourceDialog } from "./sale-source-dialog";
import type { LineItemData } from "./equipment-row-types";

const item = { id: "sale", modelId: "mic", description: "SM58", quantity: 3, unitPrice: 100, lineTotal: 300, type: "SALE", saleMode: "NEW_STOCK", model: { name: "SM58", assetType: "BULK" } } as unknown as LineItemData;

describe("SaleSourceDialog", () => {
  it("opens with the bulk stock rows, and confirm hands the chosen row to the one write", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SaleSourceDialog item={item} onClose={onClose} onConfirm={onConfirm} />);
    expect(await screen.findByText(/Sell SM58 from the rental fleet/)).toBeTruthy();
    expect(screen.getByText("B-1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sell from the fleet" }));
    expect(onConfirm).toHaveBeenCalledWith(item, { bulkAssetId: "b1" });
    expect(onClose).toHaveBeenCalled();
  });

  it("renders nothing when closed", () => {
    render(<SaleSourceDialog item={null} onClose={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
