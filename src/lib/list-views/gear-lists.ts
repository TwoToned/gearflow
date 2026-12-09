/**
 * The gear lists as one table (spec 9g.4): what the phone's `Assets ▾` title sheet
 * lists. A page's own entry is left out (it is the page), like the People switcher.
 * Pure data + one builder; the routes are the same ones `NAV` links.
 */
import type { ActionMenuSpec } from "@/lib/primitives/types";

export type GearListKey = "assets" | "models" | "kits" | "locations" | "maintenance" | "test-tag" | "sales-stock" | "overbookings";

export const GEAR_LISTS: { key: GearListKey; label: string; href: string }[] = [
  { key: "assets", label: "Assets", href: "/assets/registry" },
  { key: "models", label: "Models", href: "/assets/models" },
  { key: "kits", label: "Kits", href: "/kits" },
  { key: "locations", label: "Locations", href: "/locations" },
  { key: "maintenance", label: "Maintenance", href: "/maintenance" },
  { key: "test-tag", label: "Test & Tag", href: "/test-and-tag" },
  { key: "sales-stock", label: "Sales stock", href: "/assets/sales-stock" },
  { key: "overbookings", label: "Overbookings", href: "/overbookings" },
];

/** The phone title's sheet: the OTHER gear lists. */
export function gearListSwitchMenu(current: GearListKey, push: (href: string) => void): ActionMenuSpec {
  return {
    items: GEAR_LISTS.filter((l) => l.key !== current).map((l) => ({
      key: l.key,
      label: l.label,
      group: "organise" as const,
      onSelect: () => push(l.href),
    })),
  };
}
