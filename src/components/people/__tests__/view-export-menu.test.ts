// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const dl = vi.hoisted(() => ({ downloadCsv: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/download-csv", () => ({ downloadCsv: dl.downloadCsv }));
vi.mock("sonner", () => ({ toast: { success: dl.success, error: dl.error } }));

import { viewExportMenu } from "../view-export-menu";

beforeEach(() => vi.clearAllMocks());

describe("viewExportMenu (People lists)", () => {
  it("is one Export this view item; selecting it sends the list's own query string and downloads the whole view", async () => {
    window.history.pushState({}, "", "/clients?seg=active&type=VENUE");
    const run = vi.fn(async () => ({ csv: "Client\nAcme", count: 40, truncated: false }));
    const menu = viewExportMenu({ run, filename: "clients-view.csv", noun: "client", now: 1700 });
    expect(menu.items.map((i) => i.label)).toEqual(["Export this view (CSV)"]);
    menu.items[0].onSelect();
    await vi.waitFor(() => expect(dl.downloadCsv).toHaveBeenCalledWith("Client\nAcme", "clients-view.csv"));
    expect(run).toHaveBeenCalledWith({ query: "seg=active&type=VENUE", now: 1700 });
    expect(dl.success).toHaveBeenCalledWith("Exported 40 clients");
  });

  it("a truncated view says so instead of pretending the file is whole", async () => {
    const run = vi.fn(async () => ({ csv: "x", count: 5000, truncated: true }));
    viewExportMenu({ run, filename: "f.csv", noun: "supplier", now: 1 }).items[0].onSelect();
    await vi.waitFor(() => expect(dl.success).toHaveBeenCalledWith("Exported the first 5000 suppliers of this view"));
  });
});
