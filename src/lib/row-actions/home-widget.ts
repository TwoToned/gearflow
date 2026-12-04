import { ArrowDown, ArrowUp, EyeOff, MoveHorizontal } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";

/**
 * A Home widget's ⋯ in Customise (UX Phase 11, §6c.3): Move up / Move down,
 * Width presets (clamped to what the widget can take), Hide from Home. An end of
 * the board has no Move in that direction: absent, never disabled.
 */
export interface HomeWidgetActionCtx {
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Presets this widget can take (already clamped). */
  widths: { label: string; w: number }[];
  currentWidth: number;
  onMove: (dir: -1 | 1) => void;
  onWidth: (w: number) => void;
  onHide: () => void;
}

export function buildHomeWidgetActions(ctx: HomeWidgetActionCtx): ActionMenuSpec {
  const items: ActionItem[] = [];
  if (ctx.canMoveUp) items.push({ key: "move-up", label: "Move up", group: "edit", icon: ArrowUp, onSelect: () => ctx.onMove(-1) });
  if (ctx.canMoveDown) items.push({ key: "move-down", label: "Move down", group: "edit", icon: ArrowDown, onSelect: () => ctx.onMove(1) });
  const others = ctx.widths.filter((p) => p.w !== ctx.currentWidth);
  if (others.length > 0) {
    items.push({
      key: "width",
      label: "Width",
      group: "organise",
      icon: MoveHorizontal,
      onSelect: () => undefined,
      children: others.map((p) => ({ key: `width-${p.w}`, label: `${p.label} · ${p.w}/12`, group: "organise" as const, onSelect: () => ctx.onWidth(p.w) })),
    });
  }
  items.push({ key: "hide", label: "Hide from Home", group: "organise", icon: EyeOff, onSelect: ctx.onHide });
  return { items };
}
