import { describe, it, expect } from "vitest";
import { OfflineVault, memoryVaultBackend } from "./vault";
import { syncWarehouseDown, JOB_INDEX, jobRecord } from "./sync";
import { findLineByTag, type OfflineJob, type OfflineJobIndex } from "./jobs";
import type { FloorJob } from "@/lib/warehouse-floor";
import type { NativeWarehouseProject } from "@/lib/warehouse-detail-reconstruct";

const DAY = 24 * 60 * 60 * 1000;
const now = 1000 * DAY;

function floorJob(id: string, startDays: number, endDays: number): FloorJob {
  return {
    id, name: `Job ${id}`, projectNumber: `P-${id}`, status: "CONFIRMED",
    projectStartDate: now + startDays * DAY, projectEndDate: now + endDays * DAY,
    rentalStartDate: null, rentalEndDate: null, client: { name: "Client" }, stage: "pick",
  } as unknown as FloorJob;
}

function project(id: string): NativeWarehouseProject {
  return {
    id, liveVersionId: `v-${id}`,
    // a price and a contact the offline copy must not keep
    siteContactPhone: "0400 000 000", equipmentRevenue: 12345,
    lineItems: [
      {
        id: `${id}-l1`, type: "EQUIPMENT", status: "PENDING", prepStatus: null, quantity: 2, isKitChild: false,
        parentLineItemId: null, kitId: null, description: null, unitPrice: 99,
        model: { name: "SM58" }, asset: null, bulkAsset: null, kit: null,
        units: [
          { id: "u1", status: "PENDING", prepStatus: "PACKED", asset: { id: "a1", assetTag: "MIC-001" }, bulkAsset: null },
          { id: "u2", status: "PENDING", prepStatus: null, asset: { id: "a2", assetTag: "MIC-002" }, bulkAsset: null },
        ],
      },
      {
        id: `${id}-s1`, type: "SALE", status: "PENDING", prepStatus: null, quantity: 1, isKitChild: false,
        parentLineItemId: null, kitId: null, description: "Gaff tape", model: null, asset: null, bulkAsset: null, kit: null,
      },
    ],
  } as unknown as NativeWarehouseProject;
}

async function signedIn() {
  const b = memoryVaultBackend();
  const v = (await OfflineVault.open("u1:o1", b))!;
  return { b, v };
}

describe("offline sync down", () => {
  it("keeps only jobs in the window, through the same reads, without prices or contacts", async () => {
    const { v } = await signedIn();
    const res = await syncWarehouseDown({
      vault: v, now,
      fetchList: async () => [floorJob("a", -3, 2), floorJob("far", 40, 45), floorJob("old", -30, -20)],
      fetchJob: async (id) => project(id),
    });
    expect(res).toEqual({ jobs: 1, removed: 0, failed: 0 });
    const index = (await v.read<OfflineJobIndex>(JOB_INDEX, now))!;
    expect(index.jobs.map((j) => j.id)).toEqual(["a"]);
    const job = (await v.read<OfflineJob>(jobRecord("a"), now))!;
    expect(job.liveVersionId).toBe("v-a");
    expect(job.lines.map((l) => l.name)).toEqual(["SM58"]);
    const text = JSON.stringify(job);
    expect(text).not.toMatch(/0400|12345|unitPrice|99/);
  });

  it("removes a job that left the pipeline, and drops one the read refuses", async () => {
    const { v } = await signedIn();
    await syncWarehouseDown({ vault: v, now, fetchList: async () => [floorJob("a", 0, 1), floorJob("b", 0, 1)], fetchJob: async (id) => project(id) });
    const res = await syncWarehouseDown({
      vault: v, now,
      fetchList: async () => [floorJob("b", 0, 1)],
      fetchJob: async () => null,
    });
    expect(res.removed).toBe(2);
    expect(await v.names("job:")).toEqual([]);
  });

  it("keeps a job's last copy when its read fails this time", async () => {
    const { v } = await signedIn();
    await syncWarehouseDown({ vault: v, now, fetchList: async () => [floorJob("a", 0, 1)], fetchJob: async (id) => project(id) });
    const res = await syncWarehouseDown({
      vault: v, now: now + 1,
      fetchList: async () => [floorJob("a", 0, 1)],
      fetchJob: async () => { throw new Error("network"); },
    });
    expect(res).toEqual({ jobs: 1, removed: 0, failed: 1 });
    expect((await v.read<OfflineJob>(jobRecord("a"), now + 1))!.syncedAt).toBe(now);
  });

  it("refuses to sync when the list read is refused, and marks the store online after a sync", async () => {
    const { v } = await signedIn();
    await expect(syncWarehouseDown({ vault: v, now, fetchList: async () => null, fetchJob: async () => null })).rejects.toThrow();
    expect(v.locked(now)).toBe(true);
    await syncWarehouseDown({ vault: v, now, fetchList: async () => [], fetchJob: async () => null });
    expect(v.locked(now)).toBe(false);
  });

  it("finds the line for a scanned tag, case-insensitively", async () => {
    const { v } = await signedIn();
    await syncWarehouseDown({ vault: v, now, fetchList: async () => [floorJob("a", 0, 1)], fetchJob: async (id) => project(id) });
    const job = (await v.read<OfflineJob>(jobRecord("a"), now))!;
    expect(findLineByTag(job, " mic-002 ")?.id).toBe("a-l1");
    expect(findLineByTag(job, "NOPE")).toBeNull();
  });
});
