// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({
  mobile: { value: false },
  params: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
  model: null as unknown,
  free: undefined as unknown,
  retireMany: vi.fn(async () => ({ done: [], skipped: [] })),
}));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile.value }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: h.push }),
  usePathname: () => "/assets/models/m1",
  useSearchParams: () => h.params,
}));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: vi.fn() }), useConvexAuth: () => ({ isAuthenticated: true }), useMutation: () => vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/hooks/use-server-query", () => ({
  useServerQuery: (o: { queryKey: unknown[] }) => ({ data: o.queryKey[0] === "model" ? h.model : o.queryKey[0] === "model-free-strip" ? h.free : undefined, isLoading: false, refetch: vi.fn() }),
}));
vi.mock("@/hooks/use-authed-query", () => ({ useAuthedQuery: () => ({}) }));
vi.mock("@/hooks/use-keyboard-shortcut", () => ({ useKeyboardShortcut: () => undefined }));
vi.mock("@/hooks/use-model-verbs", () => ({ useModelVerbs: () => ({ archive: vi.fn(), restore: vi.fn(), duplicate: vi.fn() }) }));
vi.mock("@/hooks/use-check-item-assignments", () => ({ useModelCheckItems: () => [] }));
vi.mock("@/hooks/use-retire-assets", () => ({ useRetireAssets: () => ({ retireMany: h.retireMany, reinstateMany: vi.fn() }) }));
vi.mock("@/hooks/use-asset-writes", () => ({ useAssetWrites: () => ({}) }));
vi.mock("@/hooks/use-bulk-asset-writes", () => ({ useBulkAssetWrites: () => ({}) }));
vi.mock("@/hooks/use-maintenance-writes", () => ({ useMaintenanceWrites: () => ({}) }));
vi.mock("@/hooks/use-warehouse-writes", () => ({ useWarehouseWrites: () => ({}) }));
vi.mock("@/hooks/use-locations", () => ({ useLocations: () => [] }));
vi.mock("@/hooks/use-roi", () => ({ useModelRoi: () => ({ data: { revenue: 1000, projects: [], revenuePerUnit: 250, unitsOwned: 4 }, isLoading: false }) }));
vi.mock("@/server/check-records", () => ({ getModelFailureAnalytics: vi.fn() }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));
vi.mock("@/components/assets/asset-sheet", () => ({ AssetSheet: () => null }));
vi.mock("@/components/assets/model-sheet-host", () => ({ MODEL_SAVED_EVENT: "model-saved", DUPLICATE_MODEL_PARAM: "duplicate-model" }));
vi.mock("@/components/assets/model-checks-tab", () => ({ ModelChecksTab: () => <div>checks tab</div> }));
vi.mock("@/components/assets/model-roi-tab", () => ({ ModelRoiTab: () => <div>roi tab</div> }));
vi.mock("@/components/assets/model-accessories-manager", () => ({ ModelAccessoriesManager: () => <div>accessories manager</div> }));
vi.mock("@/components/assets/model-custom-accessories-manager", () => ({ ModelCustomAccessoriesManager: () => null }));
vi.mock("@/components/activity/activity-timeline", () => ({ ActivityTimeline: () => <div>activity timeline</div> }));
vi.mock("@/components/auth/permission-gate", () => ({ CanDo: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/media/media-thumbnail", () => ({ MediaThumbnail: () => null }));

import { ModelDetailPage } from "@/components/assets/model-record/model-detail";

const asset = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id, assetTag: id, modelId: "m1", serialNumber: `SN-${id}`, customName: null, status, condition: "GOOD", locationId: "l1", location: { id: "l1", name: "Warehouse A" }, ...over,
});

const model = {
  id: "m1", name: "MAC Aura XB", manufacturer: "Martin", modelNumber: "AURA", sku: null, description: "A wash light.", assetType: "SERIALIZED",
  isActive: true, requiresTestAndTag: true, dailyRate: 85, weeklyRate: 340, monthlyRate: 1000, replacementCost: 3400, weight: 6, powerDraw: 300,
  specifications: { Lumens: "9000" }, category: { id: "c1", name: "Lighting" },
  assets: [asset("AURA-1", "AVAILABLE"), asset("AURA-2", "CHECKED_OUT"), asset("AURA-3", "IN_MAINTENANCE")],
  retiredAssets: [asset("AURA-9", "RETIRED")],
  bulkAssets: [], media: [], bulkAccessories: [], customAccessories: [],
};

const DAY = 86_400_000;
const day0 = Math.floor(Date.UTC(2026, 10, 30) / DAY) * DAY;
/** today + 14 days, as `scheduleBoard.modelFree` returns them (the strip drops today). */
const freeRead = (frees: number[]) => ({
  truncated: false, owned: 3, inService: 1, unknown: false,
  dayStarts: Array.from({ length: frees.length + 1 }, (_, i) => day0 + i * DAY),
  cells: [{ unknown: false, free: 2, held: 0 }, ...frees.map((free) => ({ unknown: false, free, held: 0 }))],
  heldFor: [{ projectId: "p1", projectNumber: "#2341", name: "Hilton gala", qty: 1 }],
});

describe("ModelDetailPage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    h.mobile.value = false;
    h.params = new URLSearchParams();
    h.model = model;
    h.free = undefined;
  });

  it("Overview: the 14-day free-units strip prints the availability core's counts (low days flagged) and the lead names the job holding units", () => {
    h.free = freeRead([2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    render(<ModelDetailPage id="m1" />);
    const strip = screen.getByRole("list", { name: "Free units per day" });
    const cells = within(strip).getAllByRole("listitem");
    expect(cells).toHaveLength(14);
    expect(cells[2].textContent).toContain("1");
    expect(cells[2].className).toContain("text-warn"); // 1 of 3 owned is at or under half
    expect(cells[0].className).not.toContain("text-warn");
    expect(screen.getByText(/1 held for #2341 Hilton gala/)).toBeTruthy();
    expect(screen.getByText("Free units drop to 1 in the next 14 days")).toBeTruthy();
  });

  it("Overview: a day the read could not cover prints a dash, never a number, and no summary line", () => {
    const f = freeRead([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    f.cells[3] = { unknown: true } as never;
    h.free = f;
    render(<ModelDetailPage id="m1" />);
    const cells = within(screen.getByRole("list", { name: "Free units per day" })).getAllByRole("listitem");
    expect(cells[2].textContent).toContain("—");
    expect(screen.queryByText(/Free units (never|drop)/)).toBeNull();
  });

  it("Overview: a strip that never moves from today's free count is not drawn, and says nothing", () => {
    h.free = freeRead(Array.from({ length: 14 }, () => 1));
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByText(/^1 free/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Free units per day" })).toBeNull();
    expect(screen.queryByText(/Free units (never|drop)/)).toBeNull();
  });

  it("Overview: accessories read as a list; the editors open in a dialog, not on the page", async () => {
    h.model = { ...model, customAccessories: [{ id: "ca1", name: "Foam windshield", quantity: 2, inclusion: "DEFAULT" }] };
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByText("Foam windshield")).toBeTruthy();
    expect(screen.queryByText("accessories manager")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Edit model" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Edit accessories" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("accessories manager")).toBeTruthy();
  });

  it("Assets: retired units come from their own list and show only in the Retired segment", async () => {
    h.params = new URLSearchParams("tab=assets");
    render(<ModelDetailPage id="m1" />);
    expect(screen.queryByText("AURA-9")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: /Retired/ }));
    expect(await screen.findByText("AURA-9")).toBeTruthy();
  });

  it("opens on Overview: dot-word header, stock line, the one primary, and no rail", () => {
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByRole("heading", { name: "MAC Aura XB" })).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ New asset" })).toBeTruthy();
    expect(screen.getByText(/3 owned/)).toBeTruthy();
    expect(screen.getByText("AURA-3 in service")).toBeTruthy();
    expect(screen.queryByLabelText("Model facts")).toBeNull();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Assets 3", "Checks", "Documents", "Photos", "ROI"]);
    // On the record-card kit: the Stock card, the checks card, Earning · Value · Reliability, Booked, the detail cards.
    expect(screen.getByRole("region", { name: "Stock" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Health" })).getByRole("button", { name: /AURA-3 in service/ })).toBeTruthy();
    expect(within(screen.getByLabelText("Facts")).getByText("Reliability")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Booked" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Technical" })).toBeTruthy();
  });

  it("the old details tab falls back to Overview", () => {
    h.params = new URLSearchParams("tab=details");
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByText("Earning")).toBeTruthy();
  });

  it("the page ⋯ opens with the model verbs, Archive last", async () => {
    render(<ModelDetailPage id="m1" />);
    await userEvent.click(screen.getByRole("button", { name: /actions|options/i }));
    const items = await screen.findAllByRole("menuitem");
    const text = items.map((i) => i.textContent ?? "");
    expect(text).toHaveLength(4);
    expect(text[0]).toContain("Edit model…");
    expect(text[1]).toContain("Duplicate model…");
    expect(text[2]).toContain("Print labels for all (3)");
    expect(text[3]).toContain("Archive model…");
  });

  it("Assets: a list with checkboxes and a row ⋯, no per-row icon buttons; ticking a row shows the bulk bar", async () => {
    h.params = new URLSearchParams("tab=assets");
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByLabelText("Model facts")).toBeTruthy();
    expect(screen.queryByText("Stock")).toBeNull(); // omitted on Assets
    expect(screen.getByRole("checkbox", { name: "Select AURA-1" })).toBeTruthy();
    expect(screen.queryByTitle("Force return")).toBeNull();
    expect(screen.queryByTitle("Delete")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select AURA-1" }));
    expect(await screen.findByText(/1 asset selected/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retire 1/ })).toBeTruthy();
  });

  it("an archived model shows the banner and Restore model as the primary", () => {
    h.model = { ...model, isActive: false };
    render(<ModelDetailPage id="m1" />);
    expect(screen.getByText("Archived")).toBeTruthy();
    expect(within(document.body).getAllByRole("button", { name: "Restore model" }).length).toBeGreaterThan(0);
  });
});
