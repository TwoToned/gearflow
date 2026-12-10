/**
 * `Export this view (CSV)` (list-export.ts): every page of the list's own read, filters rebuilt from the URL
 * query through the page's spec, every cell through `toCsv`'s formula guard, behind the list's read gate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const requirePermission = vi.fn(async () => ({ organizationId: "org_1", userId: "u", userName: "U" }));
vi.mock("@/lib/convex-client", () => ({ getConvexClient: async () => ({ query }) }));
vi.mock("@/lib/org-context", () => ({ requirePermission: (...a: unknown[]) => (requirePermission as (...x: unknown[]) => unknown)(...a) }));
vi.mock("@/lib/crew-pay-caller", () => ({ callerSeesJobCost: async () => true, jobCostSortAllowed: () => true }));

import { exportAssetsView, exportJobsView } from "./list-export";
import { resolveJobTypes } from "@/lib/project-type-labels";

const NOW = Date.UTC(2026, 10, 30);
const job = (n: number, name = `Job ${n}`) => ({ id: `j${n}`, projectNumber: `P-${n}`, name, status: "CONFIRMED", total: 100 * n, client: { name: "Acme" } });

beforeEach(() => {
  query.mockReset();
  requirePermission.mockClear();
});

describe("exportJobsView", () => {
  it("walks every page of the filtered list and guards formula cells", async () => {
    query
      .mockResolvedValueOnce({ items: [job(1, "=HYPERLINK(1)")], total: 2 })
      .mockResolvedValueOnce({ items: [{ ...job(2), type: "TOUR" }], total: 2 })
      .mockResolvedValueOnce(resolveJobTypes([{ key: "TOUR", label: "Touring" }]));
    const r = await exportJobsView({ query: "seg=booked&status=CONFIRMED&date=none", now: NOW });
    expect(r).toMatchObject({ count: 2, truncated: false });
    expect(r.csv.split("\n")[1]).toContain("'=HYPERLINK(1)");
    // The Type column prints the org's own label (Settings → Job types), read once after the walk.
    expect(r.csv.split("\n")[2]).toContain("Touring");
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[2][1]).toEqual({ orgId: "org_1" });
    expect(query.mock.calls[0][1]).toMatchObject({ orgId: "org_1", segment: "booked", statusIn: ["CONFIRMED"], noDates: true, page: 1 });
    expect(query.mock.calls[1][1]).toMatchObject({ page: 2 });
    expect(requirePermission).toHaveBeenCalledWith("project", "read");
  });

  it("refuses a caller without the read gate and a malformed input, reading nothing", async () => {
    requirePermission.mockRejectedValueOnce(new Error("Forbidden"));
    await expect(exportJobsView({ query: "", now: NOW })).rejects.toThrow("Forbidden");
    await expect(exportJobsView({ query: "x".repeat(3000), now: NOW })).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});

describe("exportAssetsView", () => {
  it("walks the mixed read: a serial unit with the shelf split from its parent place, and a bulk line as `bulk` with its counts", async () => {
    query.mockResolvedValueOnce({
      rows: [
        { kind: "serialized", id: "a1", assetTag: "A-1", modelId: "m", status: "AVAILABLE", condition: "GOOD", model: { name: "Par", category: { name: "Lighting" } }, location: { name: "Shelf B3" }, locationParentName: "Warehouse A", tags: ["led"] },
        { kind: "bulk", id: "b1", assetTag: "B-1", modelId: "m2", status: "ACTIVE", totalQuantity: 48, availableQuantity: 37, model: { name: "Gaffer" } },
      ],
      total: 2,
    });
    const r = await exportAssetsView({ query: "loc=wh", now: NOW });
    const [head, serial, bulk] = r.csv.split("\n");
    expect(head).toBe("Tag,Model,Category,Serial,Available,Total,Status,Condition,Location,Shelf,Tags");
    expect(serial).toBe("A-1,Par,Lighting,,,,Available,Good,Warehouse A,Shelf B3,led");
    expect(bulk).toBe("B-1,Gaffer,,bulk,37,48,Active,,,,");
    expect(requirePermission).toHaveBeenCalledWith("asset", "read");
    expect(query.mock.calls[0][1]).toMatchObject({ locationIdIn: ["wh"] });
  });

  it("kind=bulk narrows the mixed read to bulk lines", async () => {
    query.mockResolvedValueOnce({ rows: [], total: 0 });
    await exportAssetsView({ query: "kind=bulk", now: NOW });
    expect(query.mock.calls[0][1]).toMatchObject({ kind: "bulk" });
  });
});
