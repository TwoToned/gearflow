// @vitest-environment jsdom
//
// The Assets registry on ListPage: renders off assets.listPage / bulkAssets.listPage
// (server-side filter/sort, never a client-side whole-org filter), takes its state from
// the URL (Table is the default; Kind switches the list), and every menu OPENS.
import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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
const exp = vi.hoisted(() => ({ exportAssetsView: vi.fn(), downloadCsv: vi.fn() }));
vi.mock("@/server/list-export", () => ({ exportAssetsView: exp.exportAssetsView }));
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

const ASSET_PAGE = {
  assets: [
    {
      id: "a1",
      assetTag: "AV-001",
      modelId: "m1",
      status: "CHECKED_OUT",
      condition: "GOOD",
      tags: [],
      model: { name: "Par 64", category: { name: "Lighting" } },
      location: { name: "Warehouse" },
    },
  ],
  total: 1,
  page: 1,
  pageSize: 25,
  totalPages: 1,
  dueCap: null,
  segmentCounts: { all: 6, available: 3, "on-jobs": 1, maintenance: 0, due: 1, attention: 2, retired: 0 },
};
const BULK_PAGE = {
  bulkAssets: [{ id: "b1", assetTag: "XLR-1", modelId: "m1", status: "ACTIVE", totalQuantity: 10, availableQuantity: 7, tags: [], model: { name: "XLR", category: null }, location: null }],
  total: 1,
  page: 1,
  pageSize: 25,
  totalPages: 1,
};

let lastAssetArgs: Record<string, unknown> | undefined;
let lastBulkArgs: Record<string, unknown> | undefined;
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useAuthedQuery: (query: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(query);
      if (name === "assets:listPage") {
        lastAssetArgs = args as Record<string, unknown>;
        return ASSET_PAGE;
      }
      if (name === "bulkAssets:listPage") {
        lastBulkArgs = args as Record<string, unknown>;
        return BULK_PAGE;
      }
      if (name === "assets:rowExtras") return { a1: { nextDue: null, job: { id: "p1", name: "Gig", number: "P-1" } } };
      return undefined;
    },
  };
});

import { AssetsList } from "../assets-list";

beforeEach(() => {
  nav.search = "";
  nav.push.mockClear();
  lastAssetArgs = undefined;
  lastBulkArgs = undefined;
  org.id = "org1";
  localStorage.clear();
});

describe("AssetsList (smoke)", () => {
  it("defaults to the Table of serialized assets with the job it is out on", () => {
    render(<AssetsList />);
    expect(screen.getByText("AV-001")).toBeTruthy();
    expect(screen.getByText("#P-1")).toBeTruthy();
    expect(screen.getByText("Gig")).toBeTruthy();
    expect(lastBulkArgs).toBeUndefined();
    expect(lastAssetArgs).toMatchObject({ orgId: "org1", page: 1, pageSize: 25, sortBy: "assetTag" });
  });

  it("derives the query from the URL, dropping unknown values; the T&T segments carry a stable now", () => {
    nav.search = "seg=due&status=AVAILABLE,NOPE&condition=BOGUS&loc=l1&tag=blue";
    render(<AssetsList />);
    expect(lastAssetArgs).toMatchObject({ segment: "due", statusIn: ["AVAILABLE"], locationIdIn: ["l1"], tagsHasSome: ["blue"] });
    expect(lastAssetArgs?.conditionIn).toBeUndefined();
    expect(typeof lastAssetArgs?.now).toBe("number");
  });

  it("kind=bulk switches to bulkAssets.listPage with its own columns and only the segments that apply", () => {
    nav.search = "kind=bulk";
    render(<AssetsList />);
    expect(screen.getByText("XLR-1")).toBeTruthy();
    expect(lastAssetArgs).toBeUndefined();
    expect(lastBulkArgs).toMatchObject({ orgId: "org1" });
    expect(screen.queryByRole("tab", { name: /Due for T&T/ })).toBeNull();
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
    expect(attention.className).toContain("text-error");
    expect(screen.getByRole("button", { name: "Scan to find" })).toBeTruthy();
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
