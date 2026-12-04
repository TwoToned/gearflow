// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), message: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import { useEquipmentBulkWrites, useEquipmentLineCopyWrites } from "./use-equipment-bulk-writes";

type Writes = Parameters<typeof useEquipmentBulkWrites>[0]["lineItemWrites"];
type SubWrites = Parameters<typeof useEquipmentBulkWrites>[0]["subHireWrites"];

const lineWrites = () => ({
  setRoiExclusionMany: vi.fn(),
  undoRoiExclusionMany: vi.fn(),
  duplicate: vi.fn(),
  undoDuplicate: vi.fn(),
  resyncProjectKits: vi.fn(),
});

beforeEach(() => vi.clearAllMocks());

describe("useEquipmentBulkWrites", () => {
  it("excludes in ONE write, names the skipped, and hands the Undo only the changed pairs", async () => {
    const lw = lineWrites();
    lw.setRoiExclusionMany.mockResolvedValue({ changed: [{ id: "a", auditId: "x" }], skipped: [{ id: "c", name: "Custom", reason: "not gear that earns ROI" }] });
    lw.undoRoiExclusionMany.mockResolvedValue({ restored: ["a"], kept: [] });
    const invalidate = vi.fn();
    const clearSelection = vi.fn();
    const { result } = renderHook(() => useEquipmentBulkWrites({ lineItemWrites: lw as unknown as Writes, subHireWrites: {} as SubWrites, invalidate, clearSelection }));
    await result.current.setRoiExclusion(["a", "c"], true);
    expect(lw.setRoiExclusionMany).toHaveBeenCalledTimes(1);
    expect(lw.setRoiExclusionMany).toHaveBeenCalledWith(["a", "c"], true);
    const [title, opts] = toast.success.mock.calls[0];
    expect(title).toBe("Excluded 1 line from ROI · skipped Custom: not gear that earns ROI");
    expect(clearSelection).toHaveBeenCalled();
    await opts.action.onClick();
    expect(lw.undoRoiExclusionMany).toHaveBeenCalledWith([{ id: "a", auditId: "x" }]);
    await opts.action.onClick(); // the one guarded closure: a second click does nothing
    expect(lw.undoRoiExclusionMany).toHaveBeenCalledTimes(1);
  });

  it("says nothing changed, with no Undo, when every line was skipped", async () => {
    const lw = lineWrites();
    lw.setRoiExclusionMany.mockResolvedValue({ changed: [], skipped: [{ id: "a", name: "Par", reason: "already excluded" }] });
    const { result } = renderHook(() => useEquipmentBulkWrites({ lineItemWrites: lw as unknown as Writes, subHireWrites: {} as SubWrites, invalidate: vi.fn(), clearSelection: vi.fn() }));
    await result.current.setRoiExclusion(["a"], true);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.message).toHaveBeenCalledWith("Nothing changed · skipped Par: already excluded");
  });

  it("confirms orders in ONE write with no Undo and says so", async () => {
    const sw = { confirmMany: vi.fn().mockResolvedValue({ confirmed: ["s1"], skipped: [{ id: "s2", name: "SH-2", reason: "not a draft" }] }) };
    const { result } = renderHook(() => useEquipmentBulkWrites({ lineItemWrites: lineWrites() as unknown as Writes, subHireWrites: sw as unknown as SubWrites, invalidate: vi.fn(), clearSelection: vi.fn() }));
    await result.current.confirmOrders(["s1", "s2"]);
    expect(sw.confirmMany).toHaveBeenCalledTimes(1);
    const [title, opts] = toast.success.mock.calls[0];
    expect(title).toContain("Confirmed 1 order · skipped SH-2: not a draft");
    expect(title).toContain("can't be undone");
    expect(opts).toBeUndefined();
  });
});

describe("useEquipmentLineCopyWrites", () => {
  it("duplicates with an Undo that passes only the copy's ids", async () => {
    const lw = lineWrites();
    lw.duplicate.mockResolvedValue({ id: "copy", auditId: "au" });
    lw.undoDuplicate.mockResolvedValue({ removed: "copy" });
    const { result } = renderHook(() => useEquipmentLineCopyWrites({ lineItemWrites: lw as unknown as Writes, invalidate: vi.fn(), projectId: "p1" }));
    await result.current.duplicateLine("src");
    const [, opts] = toast.success.mock.calls[0];
    await opts.action.onClick();
    expect(lw.undoDuplicate).toHaveBeenCalledWith("copy", "au");
  });

  it("charges a group member as an extra with an Undo that passes only ids, and says so when nothing changed", async () => {
    const lw = { ...lineWrites(), setChargeAsExtra: vi.fn(), undoChargeAsExtra: vi.fn() };
    lw.setChargeAsExtra.mockResolvedValueOnce({ auditId: "au", changed: true }).mockResolvedValueOnce({ auditId: "au2", changed: false });
    lw.undoChargeAsExtra.mockResolvedValue({ id: "m" });
    const invalidate = vi.fn();
    const { result } = renderHook(() => useEquipmentLineCopyWrites({ lineItemWrites: lw as unknown as Writes, invalidate, projectId: "p1" }));
    await result.current.setChargeAsExtra("m", true);
    expect(lw.setChargeAsExtra).toHaveBeenCalledWith("m", true);
    const [title, opts] = toast.success.mock.calls[0];
    expect(title).toBe("Charged as an extra beside the group's price");
    await opts.action.onClick();
    expect(lw.undoChargeAsExtra).toHaveBeenCalledWith("m", "au");
    await result.current.setChargeAsExtra("m", true);
    expect(toast.message).toHaveBeenCalledWith("Already charged as an extra");
  });

  it("syncs ONE kit line and offers no Undo", async () => {
    const lw = lineWrites();
    lw.resyncProjectKits.mockResolvedValue({ linesChecked: 1, linesUpdated: 1, childrenAdded: 2, childrenRemoved: 0, unpricedChildrenAdded: 1 });
    const { result } = renderHook(() => useEquipmentLineCopyWrites({ lineItemWrites: lw as unknown as Writes, invalidate: vi.fn(), projectId: "p1" }));
    await result.current.syncKit("kitline");
    expect(lw.resyncProjectKits).toHaveBeenCalledWith("p1", "kitline");
    expect(toast.success.mock.calls[0][0]).toMatch(/2 added.*1 added unpriced.*can't be undone/);
  });
});
