// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { guardedSignOut } from "./sign-out";

function saveScan(state: string) {
  const e = { orgId: "o1", userId: "u1", projectId: "p1", id: crypto.randomUUID(), operation: "deploy", raw: "MIC-1", condition: "GOOD", notes: "", state, createdAt: 1 };
  window.localStorage.setItem(`flow.scan.v1:${JSON.stringify([e.orgId, e.userId, e.projectId, e.operation, e.id])}`, JSON.stringify(e));
}

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("sign-out with unsynced scans", () => {
  it("signs out straight away when nothing is waiting", async () => {
    saveScan("confirmed");
    const confirm = vi.spyOn(window, "confirm");
    const signOut = vi.fn(async () => undefined);
    const then = vi.fn();
    await guardedSignOut(signOut, then);
    expect(confirm).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledOnce();
    expect(then).toHaveBeenCalledOnce();
  });

  it("asks first when scans are waiting, and stays signed in on No", async () => {
    saveScan("pending");
    saveScan("review");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const signOut = vi.fn(async () => undefined);
    await guardedSignOut(signOut, vi.fn());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("2 scans haven't synced yet"));
    expect(signOut).not.toHaveBeenCalled();
  });

  it("signs out on Yes", async () => {
    saveScan("pending");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const signOut = vi.fn(async () => undefined);
    await guardedSignOut(signOut, vi.fn());
    expect(signOut).toHaveBeenCalledOnce();
  });
});
