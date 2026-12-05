import { describe, it, expect, vi, beforeEach } from "vitest";
import { getFunctionName } from "convex/server";

const asset = { id: "a1", organizationId: "o1", modelId: "m1", assetTag: "A-1", kitId: "k1", status: "AVAILABLE", model: null as unknown };
let assetStatus = "AVAILABLE";
let blocked: unknown[] = [];
const rows: Record<string, (args: Record<string, unknown>) => unknown> = {
  "projectLineItems:listByProject": () => [{ id: "loose", modelId: "m1", quantity: 2, assignedQuantity: 0, status: "CONFIRMED" }],
  "projectLineItemUnits:listByOrgAndAsset": () => [],
  "testTagAssets:listBlockedForCheckout": () => blocked,
};
vi.mock("@/lib/convex-client", () => ({
  getConvexClient: async () => ({ query: async (fn: never, args: Record<string, unknown>) => rows[getFunctionName(fn)]?.(args) }),
}));
vi.mock("@/lib/org-context", () => ({ getOrgContext: async () => ({ organizationId: "o1" }), requirePermission: vi.fn() }));
vi.mock("@/lib/assets-read", () => ({
  getAssetByAssetTag: async () => ({ ...asset, status: assetStatus }), getBulkAssetByAssetTag: async () => null,
  getActiveAssetsByModel: vi.fn(), getAssetById: vi.fn(), getAssetsByIds: vi.fn(), getBulkAssetsByIds: vi.fn(),
}));
vi.mock("@/lib/kits-read", () => ({ getKitByAssetTag: async () => null, getKitById: async () => ({ id: "k1", assetTag: "K-0042" }) }));
vi.mock("@/lib/models-read", () => ({ getModelById: async () => ({ name: "Lamp" }), getModelMap: vi.fn() }));
vi.mock("@/lib/projects-read", () => ({ getProjectById: vi.fn(), getProjectByIdMapped: vi.fn(), getProjectsByOrg: vi.fn() }));
vi.mock("@/lib/webhooks/emit", () => ({ emitWebhookEvent: vi.fn() }));
vi.mock("@/lib/activity-log", () => ({ logActivity: vi.fn(), logActivityMany: vi.fn() }));
vi.mock("@/lib/blocking-comments-read", () => ({ assertNoBlockingComments: vi.fn() }));
vi.mock("@/lib/pdfme/generate-pdf", () => ({ projectDocumentData: vi.fn() }));
vi.mock("@/lib/pdfme/pull-list", () => ({ PULL_LIST_TABLE_CONFIG: {}, toPullRow: vi.fn() }));
vi.mock("@/lib/react-pdf/line-items-table-model", () => ({ filterAndGroupItems: vi.fn() }));

import { lookupAssetForScan } from "../warehouse";

beforeEach(() => { assetStatus = "AVAILABLE"; blocked = []; });

describe("lookupAssetForScan: a kit unit passes the normal gates before a borrow is offered", () => {
  it("a clean unit is offered the borrow", async () => {
    expect(await lookupAssetForScan("p1", "A-1", "checkout", "pick")).toMatchObject({ lineItemId: "loose", borrowFromKit: { kitId: "k1", kitTag: "K-0042" } });
  });
  it("a retired unit gets the normal asset_unavailable refusal, no borrow", async () => {
    assetStatus = "RETIRED";
    const r = await lookupAssetForScan("p1", "A-1", "checkout", "pick");
    expect(r).toMatchObject({ reason: "asset_unavailable", assetStatus: "RETIRED" });
    expect(r).not.toHaveProperty("borrowFromKit");
  });
  it("a Test & Tag blocked unit gets the normal tt_blocked refusal, no borrow", async () => {
    blocked = [{ status: "FAILED", nextDueDate: null, lastTestDate: null, testTagId: "t1" }];
    const r = await lookupAssetForScan("p1", "A-1", "checkout", "pick");
    expect(r).toMatchObject({ reason: "tt_blocked" });
    expect(r).not.toHaveProperty("borrowFromKit");
  });
});
