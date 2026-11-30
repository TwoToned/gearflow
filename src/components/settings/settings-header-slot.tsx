"use client";
// use-client: a portal into the settings layout's header (R-8.1.1)

import * as React from "react";
import { createPortal } from "react-dom";

/**
 * The settings section header's ONE primary + page ⋯ slot (spec §9k.1). The layout owns the header and
 * provides its action container; a section renders `<SettingsHeaderActions>` with its primary and ⋯ and they
 * appear in the head, right-aligned, next to the title. A section that has none leaves the slot empty.
 */
/** undefined = no layout above (render inline); null = the layout has not mounted its slot yet (render nothing). */
const SlotContext = React.createContext<HTMLElement | null | undefined>(undefined);

export const SettingsHeaderSlotProvider = SlotContext.Provider;

export function SettingsHeaderActions({ children }: { children: React.ReactNode }) {
  const slot = React.useContext(SlotContext);
  if (slot === undefined) return <>{children}</>;
  if (slot === null) return null;
  return createPortal(children, slot);
}
