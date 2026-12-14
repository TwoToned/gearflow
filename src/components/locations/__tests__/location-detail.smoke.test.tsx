// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ mobile: { value: false }, params: new URLSearchParams(), replace: vi.fn(), push: vi.fn(), location: null as unknown }));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.mobile.value }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: h.push }),
  usePathname: () => "/locations/l1",
  useSearchParams: () => h.params,
}));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: vi.fn() }), useConvexAuth: () => ({ isAuthenticated: true }), useMutation: () => vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ useActiveOrganization: () => ({ data: { id: "org1" } }), useSession: () => ({ data: { user: { id: "u", name: "U" } } }) }));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: h.location, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/use-keyboard-shortcut", () => ({ useKeyboardShortcut: () => undefined }));
vi.mock("@/hooks/use-location-writes", () => ({ useLocationWrites: () => ({}) }));
vi.mock("@/components/scanner/scan-target", () => ({ useScanTarget: () => undefined, useScanPanelHost: () => null }));
vi.mock("@/hooks/use-asset-writes", () => ({ useAssetWrites: () => ({}) }));
vi.mock("@/hooks/use-media-writes", () => ({ useMediaWrites: () => ({}) }));
vi.mock("@/hooks/use-locations", () => ({ useLocations: () => [] }));
vi.mock("@/components/layout/page-meta", () => ({ PageMeta: () => null }));
vi.mock("@/components/locations/location-sheet-host", () => ({ LocationSheetHost: () => null }));
vi.mock("@/components/activity/activity-timeline", () => ({ ActivityTimeline: () => <div>activity timeline</div> }));
vi.mock("@/hooks/use-activity-log", () => ({ useEntityActivityLog: () => ({ data: { items: [] }, isLoading: false }) }));
vi.mock("@/components/media/media-uploader", () => ({ MediaUploader: () => <div>uploader</div> }));

import { LocationDetailPage } from "@/components/locations/record/location-detail";

const base = {
  id: "l1", name: "Warehouse A", address: "14 Industry Rd", latitude: null, longitude: null, type: "WAREHOUSE", isDefault: false, notes: null, tags: [],
  capacity: 40, fill: 90, lastMovement: null, labelState: "printed", parent: null, parentId: null,
  children: [{ id: "b1", name: "B1", _count: { assets: 1, bulkAssets: 0, kits: 0 }, stored: 9, capacity: 10, fill: 90, lastMovement: null, labelState: "not-printed" }],
  assets: [{ id: "a1", assetTag: "AURA-1", status: "AVAILABLE", model: { name: "Aura" } }],
  bulkAssets: [],
  kits: [{ id: "k1", assetTag: "K-1", name: "Mic case", status: "INCOMPLETE" }],
  projects: [{ id: "p1", projectNumber: "#2341", name: "Hilton", status: "CONFIRMED", client: { name: "Hilton" }, createdAt: "2026-11-01T00:00:00.000Z" }],
  media: [], _count: { assets: 1, bulkAssets: 0, kits: 1, children: 1, projects: 1 }, stock: { out: 0, contents: 2 },
};

describe("LocationDetailPage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    h.mobile.value = false;
    h.params = new URLSearchParams();
    h.location = base;
  });

  it("opens on Overview: percent-full dot-word, verdict with health rows, Edit primary, tabs, no rail", () => {
    render(<LocationDetailPage id="l1" />);
    expect(screen.getByRole("heading", { name: "Warehouse A" })).toBeTruthy();
    expect(screen.getByText("90% full")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByText("Nearly tidy")).toBeTruthy();
    expect(screen.getByText(/1 bin with no printed label/)).toBeTruthy();
    expect(screen.getByText(/1 kit incomplete/)).toBeTruthy();
    expect(screen.queryByLabelText("Location facts")).toBeNull();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Contents 2", "Bins 1", "Jobs 1", "History", "Files"]);
    // On the record-card kit: the Now card, the checks card, the fact cards, Recent.
    expect(screen.getByRole("region", { name: "How full this place is" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Health" })).getByRole("heading", { name: /Nearly tidy · \d+ to sort/ })).toBeTruthy();
    expect(within(screen.getByLabelText("Facts")).getByText("Last movement")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recent" })).toBeTruthy();
  });

  it("a bin has no Bins or Jobs tab", () => {
    h.location = { ...base, parent: { id: "l0", name: "Warehouse A", address: null, latitude: null, longitude: null }, parentId: "l0", children: [] };
    render(<LocationDetailPage id="l1" />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Overview", "Contents 2", "History", "Files"]);
  });

  it("the page menu opens with the location verbs, Delete last", async () => {
    render(<LocationDetailPage id="l1" />);
    await userEvent.click(screen.getByRole("button", { name: /actions|options/i }));
    const text = (await screen.findAllByRole("menuitem")).map((i) => i.textContent ?? "");
    expect(text.map((t) => t.replace(/E$/, ""))).toEqual(["Edit…", "Scan to put away…/", "Print bin labels…", "Move contents…", "Add bin…", "Start a count…", "Set as default location", "Delete location…"]);
  });

  it("Contents: segments, checkboxes and a row menu; ticking a row shows the bulk bar", async () => {
    h.params = new URLSearchParams("tab=contents");
    render(<LocationDetailPage id="l1" />);
    expect(screen.getByLabelText("Location facts")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Select AURA-1" })).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select AURA-1" }));
    expect(await screen.findByText(/1 item selected/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Move 1 to/ })).toBeTruthy();
  });

  it("Bins and Jobs render their rows", () => {
    h.params = new URLSearchParams("tab=bins");
    const { unmount } = render(<LocationDetailPage id="l1" />);
    expect(screen.getByText("B1")).toBeTruthy();
    expect(screen.getByText("no label")).toBeTruthy();
    unmount();
    h.params = new URLSearchParams("tab=jobs");
    render(<LocationDetailPage id="l1" />);
    expect(screen.getByText("#2341")).toBeTruthy();
  });
});
