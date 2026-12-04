import { describe, expect, it, vi } from "vitest";

import { buildTtCardMenu, type TtCardMenuCtx } from "./scan-actions";

const ctx = (over: Partial<TtCardMenuCtx> = {}): TtCardMenuCtx => ({
  assetId: "a1", ttId: "tt1", testTagId: "TT-1", onOpen: vi.fn(), onClearScan: vi.fn(), onRetire: vi.fn(), ...over,
});

describe("buildTtCardMenu", () => {
  it("Pass all visual is present with a test profile, runs the draft pass, and is absent without one", () => {
    const onPassAllVisual = vi.fn();
    const items = buildTtCardMenu(ctx({ onPassAllVisual })).items;
    const item = items.find((i) => i.label === "Pass all visual");
    expect(item).toBeTruthy();
    item?.onSelect?.();
    expect(onPassAllVisual).toHaveBeenCalledTimes(1);
    expect(buildTtCardMenu(ctx()).items.some((i) => i.label === "Pass all visual")).toBe(false);
  });

  it("Retire stays last and red", () => {
    const items = buildTtCardMenu(ctx({ onPassAllVisual: vi.fn() })).items;
    expect(items[items.length - 1].danger).toBe(true);
  });
});
