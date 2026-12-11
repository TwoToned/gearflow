// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ mobile: { value: false }, params: new URLSearchParams(), replace: vi.fn(), push: vi.fn(), kit: null as unknown }));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile.value }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: h.push }),
  usePathname: () => "/kits/k1",
  useSearchParams: () => h.params,
}));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: vi.fn() }), useConvexAuth: () => ({ isAuthenticated: true }), useMutation: () => vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/hooks/use-native-kit", () => ({ useNativeKit: () => ({ data: h.kit, isLoading: false, notFound: false }) }));
vi.mock("@/hooks/use-keyboard-shortcut", () => ({ useKeyboardShortcut: () => undefined }));
vi.mock("@/components/warehouse/report-issue-dialog", () => ({ ReportIssueDialog: () => null }));
vi.mock("@/hooks/use-kit-writes", () => ({ useKitWrites: () => ({}) }));
vi.mock("@/hooks/use-warehouse-writes", () => ({ useWarehouseWrites: () => ({}) }));
vi.mock("@/hooks/use-media-writes", () => ({ useMediaWrites: () => ({}) }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: [], refetch: vi.fn() }) }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));
vi.mock("@/components/kits/kit-sheet-host", () => ({ KitSheetHost: () => null }));
vi.mock("@/components/kits/kit-checks-tab", () => ({ KitChecksTab: () => <div>kit checks</div> }));
vi.mock("@/components/kits/kit-allocation-panel", () => ({ KitAllocationPanel: () => <div>allocation</div> }));
vi.mock("@/components/kits/delete-kit-dialog", () => ({ DeleteKitDialog: () => null }));
vi.mock("@/components/activity/activity-timeline", () => ({ ActivityTimeline: () => <div>activity timeline</div> }));
vi.mock("@/hooks/use-activity-log", () => ({ useEntityActivityLog: () => ({ data: { items: [] }, isLoading: false }) }));
vi.mock("@/components/media/media-uploader", () => ({ MediaUploader: () => <div>uploader</div> }));
vi.mock("@/components/kits/record/kit-accessories", () => ({ KitAccessories: () => <div>kit accessories</div> }));

import { KitDetailPage } from "@/components/kits/record/kit-detail";

const kit = {
  id: "k1", name: "Mic case", assetTag: "K-0042", status: "AVAILABLE", condition: "GOOD", isActive: true, description: null, categoryId: "c", locationId: "l",
  weight: 12, caseType: "Pelican", caseDimensions: null, notes: null, purchaseDate: null, purchasePrice: 2400, createdAt: null, updatedAt: null,
  location: { id: "l", name: "Warehouse A" }, category: { id: "c", name: "Audio" },
  state: { key: "INCOMPLETE", missing: [{ kind: "asset", id: "a2", label: "ULXD-02", why: "lost" }], booking: { projectId: "p1", projectNumber: "#2341", projectName: "Hilton", start: null }, reportedMissing: false },
  serializedItems: [
    { id: "r1", assetId: "a1", position: "top", asset: { id: "a1", assetTag: "ULXD-01", condition: "GOOD", model: { name: "Receiver" } } },
    { id: "r2", assetId: "a2", position: null, asset: { id: "a2", assetTag: "ULXD-02", condition: "GOOD", model: { name: "Receiver" } } },
  ],
  bulkItems: [], lineItems: [], scanLogs: [], media: [], maintenanceRecords: [],
};

describe("KitDetailPage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    h.mobile.value = false;
    h.params = new URLSearchParams();
    h.kit = kit;
  });

  it("opens on Overview: the DERIVED state word, Can't go out while booked, Edit primary, tabs, no rail", () => {
    render(<KitDetailPage id="k1" />);
    expect(screen.getByRole("heading", { name: "Mic case" })).toBeTruthy();
    expect(screen.getByText("Incomplete")).toBeTruthy();
    expect(screen.getByText("Can't go out")).toBeTruthy();
    expect(screen.getByText(/1 item missing: ULXD-02/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByLabelText("Kit facts")).toBeNull();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Contents 2", "Checks", "History", "Files"]);
    // On the record-card kit: the Now card, the checks card (failing rows are buttons to their fix), the fact cards, Recent.
    expect(screen.getByRole("region", { name: "Where this kit is" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Health" })).getByRole("heading", { name: /Can't go out · \d+ to sort/ })).toBeTruthy();
    expect(within(screen.getByLabelText("Facts")).getByText("Condition")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recent" })).toBeTruthy();
  });

  it("the page menu opens with the kit verbs, Delete last", async () => {
    render(<KitDetailPage id="k1" />);
    await userEvent.click(screen.getByRole("button", { name: /actions|options/i }));
    const text = (await screen.findAllByRole("menuitem")).map((i) => i.textContent ?? "");
    expect(text.some((t) => t.includes("Print label…"))).toBe(true);
    expect(text.at(-1)).toContain("Delete kit…");
    expect(text.some((t) => t.includes("Retire kit…"))).toBe(true);
  });

  it("Contents: Present / Missing words from the server state, checkboxes, bulk Remove", async () => {
    h.params = new URLSearchParams("tab=contents");
    render(<KitDetailPage id="k1" />);
    expect(screen.getByLabelText("Kit facts")).toBeTruthy();
    expect(screen.getByText("Missing", { selector: "span" })).toBeTruthy();
    expect(screen.getByText("Present")).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select ULXD-01" }));
    expect(await screen.findByText(/1 item selected/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Remove 1 from kit/ })).toBeTruthy();
  });
});
