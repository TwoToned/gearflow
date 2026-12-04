/**
 * Gear / People `Export this view (CSV)`: these reads run with the SERVICE identity (which always sees money),
 * so each export decides for its REAL caller with `callerSeesJobCost()`. A caller without the job-cost line
 * (no `invoice:read`, or an API key / noFinancials actor, which that function fails closed) gets NO money
 * column and NO money value even though the service payload carries them; a money sort is replaced by the
 * default order and the client `overdue` segment reads as `all`. A manager gets the money.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
const seesCost = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/convex-client", () => ({ getConvexClient: async () => ({ query }) }));
vi.mock("@/lib/org-context", () => ({ requirePermission: async () => ({ organizationId: "org_1", userId: "u", userName: "U" }) }));
vi.mock("@/lib/crew-pay-caller", () => ({ callerSeesJobCost: async () => seesCost.value }));

import { exportClientsView, exportKitsView, exportMaintenanceView, exportModelsView, exportSuppliersView } from "./list-export-gear";

const NOW = Date.UTC(2026, 10, 30);
const SENTINEL = 98765.43;

const maintenance = { id: "m1", title: "Replace lamp", type: "REPAIR", status: "SCHEDULED", result: null, overdue: false, scheduledDate: NOW, completedDate: null, tags: [], reportedBy: null, assignedTo: null, assets: [], cost: SENTINEL };
const client = { id: "c1", name: "Acme", type: null, contactName: null, contactEmail: null, tags: [], isActive: true, xeroLinked: false, openJobs: [], openJobCount: 1, lastJobAt: null, quoted: SENTINEL, outstanding: SENTINEL + 1, lifetime: SENTINEL + 2, overdueDays: 7 };
const supplier = { id: "s1", name: "Big Picture", contactName: null, email: null, phone: null, accountNumber: null, tags: [], isActive: true, openOrders: 1, spendYtd: SENTINEL, spendPartial: false };

beforeEach(() => {
  query.mockReset();
  seesCost.value = true;
});

const noMoney = (csv: string) => {
  expect(csv).not.toContain("98765");
  expect(csv).not.toContain("98766");
  expect(csv).not.toContain("98767");
};

describe("exportMaintenanceView", () => {
  it("a manager gets the Cost column and value", async () => {
    query.mockResolvedValueOnce({ items: [maintenance], total: 1 });
    const r = await exportMaintenanceView({ query: "", now: NOW });
    expect(r.csv.split("\n")[0]).toContain("Cost");
    expect(r.csv).toContain("98765.43");
  });

  it("a caller without the job-cost line gets no Cost column or value, and cost is not a sort key", async () => {
    seesCost.value = false;
    query.mockResolvedValueOnce({ items: [maintenance], total: 1 });
    const r = await exportMaintenanceView({ query: "sort=cost:desc", now: NOW });
    expect(r.csv.split("\n")[0]).not.toContain("Cost");
    noMoney(r.csv);
    expect(query.mock.calls[0][1]).toMatchObject({ sortBy: "scheduledDate", sortOrder: "asc" });
  });
});

describe("exportClientsView", () => {
  it("a manager gets Quoted / Outstanding / Lifetime and the overdue segment", async () => {
    query.mockResolvedValueOnce({ items: [client], total: 1 });
    const r = await exportClientsView({ query: "seg=overdue&sort=outstanding:desc", now: NOW });
    expect(r.csv.split("\n")[0]).toContain("Outstanding");
    expect(r.csv).toContain("98765.43");
    expect(query.mock.calls[0][1]).toMatchObject({ segment: "overdue", sortBy: "outstanding" });
  });

  it.each([["no invoice:read"], ["an API key / noFinancials actor"]])("%s: no money columns or values, the overdue segment reads as all, money sorts fall back", async () => {
    seesCost.value = false;
    query.mockResolvedValueOnce({ items: [client], total: 1 });
    const r = await exportClientsView({ query: "seg=overdue&sort=lifetime:desc", now: NOW });
    const head = r.csv.split("\n")[0];
    for (const w of ["Quoted", "Outstanding", "Lifetime"]) expect(head).not.toContain(w);
    noMoney(r.csv);
    expect(r.csv).not.toContain("7d");
    expect(query.mock.calls[0][1].segment).toBeUndefined();
    expect(query.mock.calls[0][1]).toMatchObject({ sortBy: "openJobs", sortOrder: "asc" });
  });
});

describe("exportSuppliersView", () => {
  it("a manager gets Spend YTD; a caller without the job-cost line gets neither the column nor the value, and spend is not a sort key", async () => {
    query.mockResolvedValueOnce({ items: [supplier], total: 1 });
    expect((await exportSuppliersView({ query: "", now: NOW })).csv).toContain("Spend YTD");
    seesCost.value = false;
    query.mockResolvedValueOnce({ items: [supplier], total: 1 });
    const r = await exportSuppliersView({ query: "sort=spend:desc", now: NOW });
    expect(r.csv.split("\n")[0]).not.toContain("Spend");
    noMoney(r.csv);
    expect(query.mock.calls[1][1]).toMatchObject({ sortBy: "name", sortOrder: "asc" });
  });
});

describe("gear exports never order by cost for a caller without the line", () => {
  it("Models replacementCost and Kits purchasePrice sorts fall back", async () => {
    seesCost.value = false;
    query.mockResolvedValue({ items: [], total: 0 });
    await exportModelsView({ query: "sort=replacementCost:desc", now: NOW });
    await exportKitsView({ query: "sort=purchasePrice:desc", now: NOW });
    expect(query.mock.calls[0][1]).toMatchObject({ sortBy: "name", sortOrder: "asc" });
    expect(query.mock.calls[1][1]).toMatchObject({ sortBy: "assetTag", sortOrder: "asc" });
  });
});
