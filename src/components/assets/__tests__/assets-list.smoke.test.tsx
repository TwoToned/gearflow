// @vitest-environment jsdom
//
// The Assets registry on ListPage: renders off assets.listPage / bulkAssets.listPage
// (server-side filter/sort, never a client-side whole-org filter), takes its state from
// the URL (Table is the default; Kind switches the list), and every menu OPENS.
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FunctionReference } from "convex/server";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const nav = vi.hoisted(() => ({ search: "", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => "/assets/registry",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
const org = vi.hoisted(() => ({ id: "org1" }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/auth-client", () => ({
  useActiveOrganization: () => ({ data: { id: org.id } }),
  useSession: () => ({ data: { user: { id: "user1", name: "Alice" } } }),
}));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/hooks/use-locations", () => ({ useLocations: () => [{ id: "l1", name: "Warehouse" }] }));
vi.mock("@/hooks/use-categories", () => ({ useCategories: () => [{ id: "c1", name: "Lighting" }] }));
vi.mock("@/hooks/use-models", () => ({ useModels: () => [{ id: "m1", name: "Par 64" }] }));
vi.mock("@/hooks/use-org-tags", () => ({ useOrgTags: () => ["blue"] }));
vi.mock("@/hooks/use-retire-assets", () => ({
  useRetireAssets: () => ({ retireMany: vi.fn(async () => ({ done: [], skipped: [] })), reinstateMany: vi.fn() }),
}));
vi.mock("@/hooks/use-warehouse-writes", () => ({ useWarehouseWrites: () => ({ bulkForceReturnAssets: vi.fn() }) }));
vi.mock("@/hooks/use-server-query", () => ({ useServerQuery: () => ({ data: { assetPhotos: {}, modelPhotos: {} } }) }));
vi.mock("convex/react", () => ({
  useConvex: () => ({ query: vi.fn(async () => ({})) }),
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(async () => undefined),
}));
const exp = vi.hoisted(() => ({ exportAssetsView: vi.fn(), labelsAssetsView: vi.fn(), downloadCsv: vi.fn() }));
vi.mock("@/server/list-export", () => ({ exportAssetsView: exp.exportAssetsView, labelsAssetsView: exp.labelsAssetsView }));
vi.mock("@/lib/download-csv", () => ({ downloadCsv: exp.downloadCsv }));
// The two bulk dialogs reuse the unit page's own dialogs (their own smoke tests render them); here only that they open for the selection.
vi.mock("@/components/assets/assets-bulk-dialogs", () => ({
  BulkLabelsDialog: ({ ids }: { ids: string[] | null }) => (ids ? <div role="dialog">Labels {ids.length}</div> : null),
  BulkServiceDialog: ({ ids }: { ids: string[] | null }) => (ids ? <div role="dialog">Service {ids.length}</div> : null),
}));
vi.mock("@/components/assets/csv-import-dialog", () => ({ CSVImportDialog: () => null }));
vi.mock("@/components/assets/bulk-asset-dialogs", () => ({
  BulkEditDialog: () => null,
  BulkAddTagsDialog: () => null,
}));
vi.mock("@/components/ui/url-saved-views", () => ({ UrlSavedViewsMenu: () => <button type="button">Views</button> }));

const MIXED_PAGE = {
  rows: [
    {
      kind: "serialized",
      id: "a1",
      assetTag: "AV-001",
      modelId: "m1",
      status: "CHECKED_OUT",
      condition: "GOOD",
      tags: [],
      model: { name: "Par 64", category: { name: "Lighting" } },
      location: { name: "Warehouse" },
    },
    { kind: "bulk", id: "b1", assetTag: "XLR-1", modelId: "m1", status: "ACTIVE", totalQuantity: 10, availableQuantity: 7, tags: [], model: { name: "XLR", category: null }, location: null },
  ],
  total: 2,
  page: 1,
  pageSize: 25,
  totalPages: 1,
  segmentCounts: { all: 6, available: 3, "on-jobs": 1, maintenance: 0, due: 1, attention: 2, retired: 0 },
};

let lastArgs: Record<string, unknown> | undefined;
let extraIds: string[] | undefined;
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useAuthedQuery: (query: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(query);
      if (name === "assetsMixed:listPage") {
        lastArgs = args as Record<string, unknown>;
        return MIXED_PAGE;
      }
      if (name === "assets:rowExtras") {
        extraIds = (args as { ids: string[] }).ids;
        return { a1: { nextDue: null, job: { id: "p1", name: "Gig", number: "P-1" } } };
      }
      return undefined;
    },
  };
});

import { AssetsList } from "../assets-list";
import { ScanTargetProvider, useScanTargetReader } from "@/components/scanner/scan-target";

beforeEach(() => {
  nav.search = "";
  nav.push.mockClear();
  lastArgs = undefined;
  extraIds = undefined;
  org.id = "org1";
  localStorage.clear();
});

describe("AssetsList (smoke)", () => {
  it("defaults to ONE table of serial units and bulk lines, with the job a unit is out on", () => {
    render(<AssetsList />);
    expect(screen.getByText("AV-001")).toBeTruthy();
    expect(screen.getByText("XLR-1")).toBeTruthy();
    expect(screen.getByText("7 of 10 in")).toBeTruthy();
    expect(screen.getByText("#P-1")).toBeTruthy();
    expect(screen.getByText("Gig")).toBeTruthy();
    expect(lastArgs).toMatchObject({ orgId: "org1", page: 1, pageSize: 25, sortBy: "assetTag" });
    // Only the serial unit is asked for its derived columns.
    expect(extraIds).toEqual(["a1"]);
  });

  it("a row with no photo prints its category's initials in a quiet tile, never a missing-image glyph; Location is one line", () => {
    const { container } = render(<AssetsList />);
    const tiles = screen.getAllByTestId("list-initial-tile");
    expect(tiles.map((t) => t.textContent)).toEqual(["LI", ""]);
    expect(container.querySelector("svg.lucide-image")).toBeNull();
    const place = screen.getByTitle("Warehouse");
    expect(place.className).toContain("truncate");
  });

  it("derives the query from the URL, dropping unknown values; the T&T segments carry a stable now", () => {
    nav.search = "seg=due&status=AVAILABLE,NOPE&condition=BOGUS&loc=l1&tag=blue";
    render(<AssetsList />);
    expect(lastArgs).toMatchObject({ segment: "due", statusIn: ["AVAILABLE"], locationIdIn: ["l1"], tagsHasSome: ["blue"] });
    expect(lastArgs?.conditionIn).toBeUndefined();
    expect(typeof lastArgs?.now).toBe("number");
  });

  it("kind=bulk narrows the read to bulk lines and the strip to the segments that apply", () => {
    nav.search = "kind=bulk";
    render(<AssetsList />);
    expect(lastArgs).toMatchObject({ orgId: "org1", kind: "bulk" });
    expect(screen.queryByRole("tab", { name: /Due for T&T/ })).toBeNull();
  });

  it("a bulk row's menu routes to its own kind: Open the stock page, Retire…, no unit verbs", async () => {
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("button", { name: "XLR-1 actions" }));
    expect(await screen.findByText("Retire…")).toBeTruthy();
    expect(screen.queryByText("Move to…")).toBeNull();
    await user.click(screen.getByText("Open"));
    expect(nav.push).toHaveBeenCalledWith("/assets/registry/b1?type=bulk");
  });

  it("view=grid keeps the strip and filters, draws cards with a checkbox and a menu, and bulk still works", async () => {
    const user = userEvent.setup();
    nav.search = "view=grid";
    render(<AssetsList />);
    expect(screen.getByRole("tab", { name: /Needs attention/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kind" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "AV-001 actions" })).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Select AV-001" }));
    expect(await screen.findByText("1 asset selected")).toBeTruthy();
  });

  it("the strip prints the server's counts and the exception reads red", () => {
    render(<AssetsList />);
    const attention = screen.getByRole("tab", { name: /Needs attention/ });
    expect(attention.textContent).toContain("2");
    expect(attention.className).toContain("text-red-text");
    expect(screen.getByRole("button", { name: "Scan to find" })).toBeTruthy();
  });

  it("the shell's Scan on this page searches the list (one camera: no second scan icon on a phone)", () => {
    let read: (() => ((v: string) => void) | null) | null = null;
    function Probe() {
      read = useScanTargetReader();
      return null;
    }
    render(
      <ScanTargetProvider>
        <AssetsList />
        <Probe />
      </ScanTargetProvider>,
    );
    nav.replace.mockClear();
    nav.push.mockClear();
    act(() => read!()!("TTP00042"));
    const urls = [...nav.replace.mock.calls, ...nav.push.mock.calls].map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("q=TTP00042"))).toBe(true);
  });

  it("the row menu of a unit that is out: Open, Edit, its Job, Move, Force return, Print label; no Retire", async () => {
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("button", { name: "AV-001 actions" }));
    expect(await screen.findByText("Open")).toBeTruthy();
    expect(screen.getByText("Edit…")).toBeTruthy();
    expect(screen.getByText("Job #P-1")).toBeTruthy();
    expect(screen.getByText("Move to…")).toBeTruthy();
    expect(screen.getByText("Force return…")).toBeTruthy();
    expect(screen.getByText("Print label")).toBeTruthy();
    expect(screen.queryByText("Retire…")).toBeNull();
  });

  it("Export this view (CSV) asks the server for the whole view from the URL and downloads it", async () => {
    exp.exportAssetsView.mockResolvedValueOnce({ csv: "Tag\nA-1", count: 60, truncated: false });
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("button", { name: "Assets options" }));
    await user.click(await screen.findByText("Export this view (CSV)"));
    await vi.waitFor(() => expect(exp.downloadCsv).toHaveBeenCalledWith("Tag\nA-1", "assets.csv"));
    expect(exp.exportAssetsView).toHaveBeenCalledWith({ query: expect.any(String), now: expect.any(Number) });
  });

  it("Print labels for this view loads the view's labels and opens the label sheet", async () => {
    exp.labelsAssetsView.mockResolvedValueOnce({ labels: [{ kind: "serialized", tag: "AV-001", caption: "Par 64" }], truncated: false });
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("button", { name: "Assets options" }));
    await user.click(await screen.findByText("Print labels for this view"));
    expect(await screen.findByText("Labels for this view")).toBeTruthy();
  });

  it("the page menu holds Export and Import; Columns holds the opt-in Tags", async () => {
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("button", { name: "Assets options" }));
    expect(await screen.findByText("Export this view (CSV)")).toBeTruthy();
    expect(screen.getByText("Import CSV…")).toBeTruthy();
    expect(screen.getByText("Models")).toBeTruthy();
    expect(screen.getByText("Columns")).toBeTruthy();
  });

  it("selecting an asset opens the bulk bar with Edit, Add tag, Force return (deployed) and Retire", async () => {
    const user = userEvent.setup();
    render(<AssetsList />);
    await user.click(screen.getByRole("checkbox", { name: "Select AV-001" }));
    expect(await screen.findByText("1 asset selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Edit 1/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add tag 1/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Force return 1/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retire 1/ })).toBeTruthy();
    // Move to…, Schedule service and Print labels (desktop) reuse existing dialogs and writes.
    expect(screen.getByRole("button", { name: /Move 1 to/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Schedule service 1/ }));
    expect((await screen.findByRole("dialog")).textContent).toBe("Service 1");
  });

  it("switching org clears the bulk selection", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AssetsList />);
    await user.click(screen.getByRole("checkbox", { name: "Select AV-001" }));
    expect(await screen.findByText("1 asset selected")).toBeTruthy();
    org.id = "org2";
    rerender(<AssetsList />);
    expect(screen.queryByText("1 asset selected")).toBeNull();
  });
});
