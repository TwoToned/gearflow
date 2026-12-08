// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const addM = vi.fn();
const undoM = vi.fn();
const toastAction = vi.fn();

vi.mock("convex/react", () => ({
  useConvex: () => ({ query: vi.fn() }),
  useMutation: (ref: { name?: string }) => (String(ref).includes("undo") ? undoM : addM),
}));
vi.mock("../../../../../convex/_generated/api", () => ({
  api: { warehouseInternalWrites: { addInternalNative: "add", undoAddInternalNative: "undo", removeInternalNative: "remove" }, search: { models: "m", kits: "k" } },
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "u1", name: "U" } } }),
  useActiveOrganization: () => ({ data: { id: "org1" } }),
}));
vi.mock("@/lib/use-permissions", () => ({ useCanDo: () => true }));
vi.mock("sonner", () => ({
  toast: { success: (_t: string, o?: { action?: { onClick: () => void } }) => toastAction(o?.action), error: vi.fn() },
}));
vi.mock("@/lib/show-error", () => ({ showError: vi.fn() }));

import { useAddInternal } from "@/components/warehouse/job/use-add-internal";

describe("useAddInternal", () => {
  beforeEach(() => { addM.mockReset(); undoM.mockReset(); toastAction.mockReset(); });

  it("writes addInternalNative and its toast Undo calls undoAddInternalNative with the audit id only", async () => {
    addM.mockResolvedValue({ id: "l1", auditId: "a1" });
    undoM.mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useAddInternal("p1"));
    await act(async () => { await result.current.submit({ modelId: "m1", quantity: 2 }); });
    expect(addM).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org1", projectId: "p1", modelId: "m1", quantity: 2 }));
    const action = toastAction.mock.calls[0][0] as { onClick: () => Promise<void> };
    await act(async () => { await action.onClick(); });
    expect(undoM).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org1", auditId: "a1" }));
    expect(Object.keys(undoM.mock.calls[0][0]).sort()).toEqual(["actor", "auditId", "now", "orgId"]);
  });
});
