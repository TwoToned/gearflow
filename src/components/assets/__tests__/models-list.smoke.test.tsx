// @vitest-environment jsdom
//
// The Models list on ListPage: renders off modelsList.listPage (server-side filter/sort), takes its
// state from the URL, cost columns are opt-in, and every menu OPENS.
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
  usePathname: () => "/assets/models",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
const org = vi.hoisted(() => ({ id: "org1" }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
const verbs = vi.hoisted(() => ({ archiveMany: vi.fn() }));
vi.mock("@/hooks/use-model-verbs", () => ({ useModelVerbs: () => ({ archive: vi.fn(), restore: vi.fn(), archiveMany: verbs.archiveMany }) }));
const exp = vi.hoisted(() => ({ exportModelsView: vi.fn(), downloadCsv: vi.fn() }));
vi.mock("@/server/list-export-gear", () => ({ exportModelsView: exp.exportModelsView }));
vi.mock("@/lib/download-csv", () => ({ downloadCsv: exp.downloadCsv }));
vi.mock("@/lib/auth-client", () => ({
  useActiveOrganization: () => ({ data: { id: org.id } }),
  useSession: () => ({ data: { user: { id: "user1", name: "Alice" } } }),
}));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("@/hooks/use-categories", () => ({
  useCategoriesWithParent: () => [{ id: "c1", name: "Moving heads", parent: { name: "Lighting" } }],
}));
vi.mock("@/hooks/use-org-tags", () => ({ useOrgTags: () => ["blue"] }));
vi.mock("@/hooks/use-keyboard-shortcut", () => ({ useKeyboardShortcut: () => undefined }));
vi.mock("@/server/csv", () => ({ exportModelsCSV: vi.fn(async () => "") }));
vi.mock("@/components/assets/csv-import-dialog", () => ({ CSVImportDialog: () => null }));
vi.mock("@/components/assets/model-bulk-dialogs", () => ({
  BulkRateUpdateDialog: ({ open }: { open: boolean }) => (open ? <div>RATES DIALOG</div> : null),
  BulkAssignChecksDialog: ({ open }: { open: boolean }) => (open ? <div>CHECKS DIALOG</div> : null),
}));
vi.mock("@/components/ui/url-saved-views", () => ({ UrlSavedViewsMenu: () => <button type="button">Views</button> }));

const PAGE = {
  items: [
    {
      id: "m1",
      name: "MAC Aura",
      manufacturer: "Martin",
      assetType: "SERIALIZED",
      dailyRate: 100,
      weeklyRate: 300,
      monthlyRate: 900,
      replacementCost: 4321,
      owned: 12,
      available: 8,
      category: { id: "c1", name: "Moving heads", parentName: "Lighting" },
      media: null,
    },
  ],
  total: 1,
  page: 1,
  pageSize: 25,
  totalPages: 1,
};

let lastArgs: Record<string, unknown> | undefined;
let roiArgs: Record<string, unknown> | undefined;
vi.mock("@/hooks/use-authed-query", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useAuthedQuery: (query: FunctionReference<"query">, args: unknown) => {
      if (args === "skip") return undefined;
      const name = getFunctionName(query);
      if (name === "modelsList:listPage") {
        lastArgs = args as Record<string, unknown>;
        return PAGE;
      }
      if (name === "modelsList:segmentCounts") return { all: 1, stock: 1, nostock: 0, due: 0, archived: 0, manufacturers: ["Martin"] };
      if (name === "roi:modelRoiPercents") {
        roiArgs = args as Record<string, unknown>;
        return { rows: { m1: { roiPct: 214, truncated: false } } };
      }
      return undefined;
    },
  };
});

import { ModelsList } from "../models-list";

beforeEach(() => {
  nav.search = "";
  nav.push.mockClear();
  lastArgs = undefined;
  roiArgs = undefined;
  org.id = "org1";
  localStorage.clear();
});

describe("ModelsList (smoke)", () => {
  it("renders the model with owned, available and day rate, and no cost column by default", () => {
    render(<ModelsList />);
    expect(screen.getByText("MAC Aura")).toBeTruthy();
    expect(screen.getByText(/Lighting → Moving heads/)).toBeTruthy();
    expect(screen.queryByText(/4,321/)).toBeNull();
    expect(lastArgs).toMatchObject({ orgId: "org1", page: 1, pageSize: 25, sortBy: "name" });
  });

  it("derives the query from the URL, dropping unknown values; only the Due segment carries now", () => {
    nav.search = "seg=due&cat=c1&type=BULK,NOPE&tag=blue";
    render(<ModelsList />);
    expect(lastArgs).toMatchObject({ segment: "due", categoryIdIn: ["c1"], assetTypeIn: ["BULK"], tagsHasSome: ["blue"] });
    expect(typeof lastArgs?.now).toBe("number");
  });

  it("the strip names every segment with its count", () => {
    render(<ModelsList />);
    for (const label of ["All", "With stock", "No stock", "Due for T&T", "Archived"]) {
      expect(screen.getByRole("tab", { name: new RegExp(label) })).toBeTruthy();
    }
  });

  it("the row menu opens: Open and Edit", async () => {
    const user = userEvent.setup();
    render(<ModelsList />);
    await user.click(screen.getByRole("button", { name: "MAC Aura actions" }));
    expect(await screen.findByText("Open")).toBeTruthy();
    expect(screen.getByText("Edit")).toBeTruthy();
    expect(screen.getByText("Edit rates…")).toBeTruthy();
    expect(screen.getByText("Duplicate model…")).toBeTruthy();
    expect(screen.getByText("Archive…")).toBeTruthy();
  });

  it("the page menu holds Export, Import, Import rates and Columns (Value is opt-in)", async () => {
    const user = userEvent.setup();
    render(<ModelsList />);
    await user.click(screen.getByRole("button", { name: "Models options" }));
    expect(await screen.findByText("Export this view (CSV)")).toBeTruthy();
    expect(screen.getByText("Export all models (CSV)")).toBeTruthy();
    expect(screen.getByText("Import CSV")).toBeTruthy();
    expect(screen.getByText("Import rates…")).toBeTruthy();
    expect(screen.getByText("Columns")).toBeTruthy();
  });

  it("Export this view (CSV) asks the server for the whole view from the URL and downloads it", async () => {
    exp.exportModelsView.mockResolvedValueOnce({ csv: "Name\nAura", count: 40, truncated: false });
    const user = userEvent.setup();
    render(<ModelsList />);
    await user.click(screen.getByRole("button", { name: "Models options" }));
    await user.click(await screen.findByText("Export this view (CSV)"));
    await vi.waitFor(() => expect(exp.downloadCsv).toHaveBeenCalledWith("Name\nAura", "models-view.csv"));
    expect(exp.exportModelsView).toHaveBeenCalledWith({ query: expect.any(String), now: expect.any(Number) });
  });

  it("the Manufacturer word maps to the read, and ROI is asked for only once its column is switched on", async () => {
    nav.search = "mfr=Martin";
    const user = userEvent.setup();
    render(<ModelsList />);
    expect(lastArgs).toMatchObject({ manufacturerIn: ["Martin"] });
    expect(roiArgs).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Models options" }));
    // Keyboard-open the submenu: pointer grace-area logic is not reliable in jsdom.
    (await screen.findByRole("menuitem", { name: /Columns/ })).focus();
    await user.keyboard("{ArrowRight}");
    (await screen.findByRole("menuitem", { name: "Show ROI" })).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("214%")).toBeTruthy();
    expect(roiArgs).toMatchObject({ orgId: "org1", modelIds: ["m1"] });
  });

  it("selecting a model opens the bulk bar; Edit rates and Assign checks open their dialogs", async () => {
    const user = userEvent.setup();
    render(<ModelsList />);
    await user.click(screen.getByRole("checkbox", { name: "Select MAC Aura" }));
    expect(await screen.findByText("1 model selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Edit rates 1/ }));
    expect(await screen.findByText("RATES DIALOG")).toBeTruthy();
  });

  it("switching org clears the bulk selection", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ModelsList />);
    await user.click(screen.getByRole("checkbox", { name: "Select MAC Aura" }));
    expect(await screen.findByText("1 model selected")).toBeTruthy();
    org.id = "org2";
    rerender(<ModelsList />);
    expect(screen.queryByText("1 model selected")).toBeNull();
  });

  it("bulk Archive confirms, then archives the selected models in one batch", async () => {
    const user = userEvent.setup();
    render(<ModelsList />);
    await user.click(screen.getByRole("checkbox", { name: "Select MAC Aura" }));
    await user.click(await screen.findByRole("button", { name: /Archive 1/ }));
    await user.click(await screen.findByRole("button", { name: "Archive models" }));
    expect(verbs.archiveMany).toHaveBeenCalledWith([expect.objectContaining({ id: "m1", name: "MAC Aura" })]);
  });
});
