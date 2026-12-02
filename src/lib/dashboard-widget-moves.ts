import {
  DASHBOARD_WIDGET_REGISTRY,
  GRID_COLS,
  readingOrder,
  type DashboardLayoutWidget,
  type DashboardWidgetKind,
} from "@/lib/dashboard-widgets";

/** Width presets in Customise's per-widget ⋯ (a 12-column grid). */
const WIDTH_PRESETS: readonly { label: string; w: number }[] = [
  { label: "Quarter", w: 3 },
  { label: "Third", w: 4 },
  { label: "Half", w: 6 },
  { label: "Two thirds", w: 8 },
  { label: "Full", w: 12 },
];

/** A width clamped to the widget's own min/max (a tile can't be shrunk into clipping). */
function clampWidth(kind: DashboardWidgetKind, w: number): number {
  const def = DASHBOARD_WIDGET_REGISTRY[kind];
  return Math.min(def.maxSize?.w ?? GRID_COLS, Math.max(def.minSize.w, Math.min(GRID_COLS, w)));
}

/** The presets this widget can actually take, de-duplicated after clamping. */
export function widthPresetsFor(kind: DashboardWidgetKind): { label: string; w: number }[] {
  const seen = new Set<number>();
  return WIDTH_PRESETS.map((p) => ({ label: p.label, w: clampWidth(kind, p.w) })).filter((p) => {
    if (seen.has(p.w)) return false;
    seen.add(p.w);
    return true;
  });
}

/** `id` set to width `w` (clamped); x is pulled left so the widget stays on the grid. */
export function withWidgetWidth(widgets: readonly DashboardLayoutWidget[], id: string, w: number): DashboardLayoutWidget[] {
  return widgets.map((it) => {
    if (it.id !== id) return it;
    const nw = clampWidth(it.kind, w);
    return { ...it, w: nw, x: Math.max(0, Math.min(it.x, GRID_COLS - nw)) };
  });
}

/**
 * `id` moved one place earlier (-1) or later (1) in reading order: the two
 * neighbours swap anchors and the grid's vertical compaction settles the rest.
 * Null at either end of the board (nothing to do, so no toast).
 */
export function withWidgetMoved(widgets: readonly DashboardLayoutWidget[], id: string, dir: -1 | 1): DashboardLayoutWidget[] | null {
  const order = readingOrder(widgets.filter((w) => DASHBOARD_WIDGET_REGISTRY[w.kind]));
  const i = order.findIndex((w) => w.id === id);
  const other = order[i + dir];
  if (i < 0 || !other) return null;
  const me = order[i];
  return widgets.map((w) => {
    if (w.id === me.id) return { ...w, x: other.x, y: other.y };
    if (w.id === other.id) return { ...w, x: me.x, y: me.y };
    return w;
  });
}

/** Can `id` move in `dir`? (the ⋯ hides Move up/down at the ends.) */
export function canMoveWidget(widgets: readonly DashboardLayoutWidget[], id: string, dir: -1 | 1): boolean {
  return withWidgetMoved(widgets, id, dir) !== null;
}
