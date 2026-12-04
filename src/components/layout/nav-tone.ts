import { hueHoverBg, hueText } from "@/components/layout/nav-icons";
import type { NavHue } from "@/lib/nav";

export const NAV_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

/**
 * Active row = the neutral tint with ink text (never a red fill; the prototype's
 * `.ni.on`): the module's hue lives on its ICON (`navHueText`, always), not on
 * the row. A hue-less row (More group, Settings) reads the same.
 */
export function navTone(hue: NavHue | null, active: boolean, idle = "text-ink-2"): string {
  if (active) return "bg-elev text-ink";
  if (!hue) return `${idle} hover:bg-elev hover:text-ink`;
  return `${idle} ${hueHoverBg[hue]} hover:text-ink`;
}

export function navHueText(hue: NavHue | null): string {
  return hue ? hueText[hue] : "text-muted";
}
