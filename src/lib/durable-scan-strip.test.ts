import { describe, it, expect, vi } from "vitest";
import { intakeToStripEntries } from "./durable-scan-strip";
import type { SavedScan } from "./scan-intake";

const scan = (over: Partial<SavedScan>): SavedScan => ({
  id: "s1", raw: "A1", operation: "deploy", condition: "GOOD", notes: "", state: "pending", createdAt: 1,
  orgId: "o", userId: "u", projectId: "p", expectedVersionId: "v1", ...over,
}) as SavedScan;

describe("intakeToStripEntries", () => {
  it("maps each state to a tone and the intake's own retry", () => {
    const retry = vi.fn();
    const e = intakeToStripEntries([
      scan({ id: "p", state: "pending", createdAt: 1 }),
      scan({ id: "r", state: "review", createdAt: 2 }),
      scan({ id: "f", state: "failed", error: "Project version changed", createdAt: 3 }),
      scan({ id: "c", state: "confirmed", createdAt: 4 }),
    ], retry);
    expect(e.map((x) => [x.id, x.tone])).toEqual([["f", "error"], ["r", "warning"], ["p", "neutral"]]);
    e[0].action!.onSelect();
    e[1].action!.onSelect();
    expect(retry.mock.calls).toEqual([["f"], ["r"]]);
    expect(e[0].action!.label).toBe("Retry saved scan");
    expect(e[1].action!.label).toBe("Review saved scan");
  });
  it("surfaces an unsaved scan and an intake error as error entries", () => {
    const e = intakeToStripEntries([], vi.fn(), { unsaved: { raw: "KIT" }, error: "Device storage unavailable." });
    expect(e.map((x) => x.tone)).toEqual(["error", "error"]);
    expect(e[0].text).toContain("KIT");
  });
  it("offers Discard on a scan that clashes with an online change, keeping the online result", () => {
    const retry = vi.fn();
    const discard = vi.fn();
    const e = intakeToStripEntries([
      scan({ id: "x", state: "failed", conflict: true, error: "Checked in online as Good by Sam. This scan says Damaged.", createdAt: 1 }),
    ], retry, {}, discard);
    expect(e[0]).toMatchObject({ tone: "warning", detail: "The online check-in stands." });
    expect(e[0].text).toContain("Checked in online as Good by Sam");
    expect(e[0].action!.label).toBe("Discard saved scan");
    e[0].action!.onSelect();
    expect(discard).toHaveBeenCalledWith("x");
    expect(retry).not.toHaveBeenCalled();
  });
  it("offers Discard on a scan held for review or refused, never on one still sending", () => {
    const retry = vi.fn();
    const discard = vi.fn();
    const e = intakeToStripEntries([
      scan({ id: "p", state: "pending", createdAt: 1 }),
      scan({ id: "r", state: "review", error: "Review accessories before deploying. Captured scan is saved.", createdAt: 2 }),
      scan({ id: "f", state: "failed", error: "Select prepped items that have accessories", createdAt: 3 }),
    ], retry, {}, discard);
    const byId = new Map(e.map((x) => [x.id, x]));
    expect(byId.get("p")!.secondaryAction).toBeUndefined();
    expect(byId.get("r")!.action!.label).toBe("Review saved scan");
    expect(byId.get("r")!.secondaryAction!.label).toBe("Discard");
    byId.get("r")!.secondaryAction!.onSelect();
    byId.get("f")!.secondaryAction!.onSelect();
    expect(discard.mock.calls).toEqual([["r"], ["f"]]);
    expect(retry).not.toHaveBeenCalled();
  });
});
