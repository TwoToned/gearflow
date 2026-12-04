import { describe, expect, it, vi } from "vitest";
import { buildHomeWidgetActions } from "@/lib/row-actions/home-widget";
import { DEFAULT_DASHBOARD_LAYOUT } from "@/lib/dashboard-widgets";
import { canMoveWidget, widthPresetsFor, withWidgetMoved, withWidgetWidth } from "@/lib/dashboard-widget-moves";

const base = { canMoveUp: true, canMoveDown: true, widths: [{ label: "Half", w: 6 }, { label: "Full", w: 12 }], currentWidth: 6, onMove: vi.fn(), onWidth: vi.fn(), onHide: vi.fn() };

describe("buildHomeWidgetActions", () => {
  it("lists Move up/down, Width (without the current width) and Hide", () => {
    const spec = buildHomeWidgetActions(base);
    expect(spec.items.map((i) => i.key)).toEqual(["move-up", "move-down", "width", "hide"]);
    expect(spec.items[2].children?.map((c) => c.key)).toEqual(["width-12"]);
  });
  it("an end of the board has no Move in that direction", () => {
    expect(buildHomeWidgetActions({ ...base, canMoveUp: false }).items.map((i) => i.key)).not.toContain("move-up");
  });
});

describe("widget geometry helpers", () => {
  it("clamps width presets to the widget's limits and keeps x on the grid", () => {
    expect(widthPresetsFor("myTasks").every((p) => p.w >= 3 && p.w <= 12)).toBe(true);
    const w = withWidgetWidth(DEFAULT_DASHBOARD_LAYOUT, "needsAttention", 12).find((x) => x.id === "needsAttention")!;
    expect(w.w + w.x).toBeLessThanOrEqual(12);
  });
  it("swaps reading-order neighbours, null at the ends", () => {
    const widgets = DEFAULT_DASHBOARD_LAYOUT;
    const first = widgets[0].id;
    expect(canMoveWidget(widgets, first, -1)).toBe(false);
    expect(withWidgetMoved(widgets, first, 1)).not.toBeNull();
  });
});
