"use client";

import * as React from "react";

/**
 * `Expand all` / `Collapse all` for the service rows' crew. `LineRow` owns each
 * row's expansion (local state, no controlled prop), so rather than fork it this
 * presses the rows' own toggles: each toggle is a button named exactly `Expand`
 * or `Collapse` (`aria-expanded` says which state it is in), found inside the
 * container the ref is attached to. A row with nothing to expand has no toggle, so
 * it is skipped by construction. Follow-up: a `defaultExpanded` / controlled
 * `expanded` prop on `LineRow` would replace this (needs the primitives owner).
 */
export function useExpandAll() {
  const ref = React.useRef<HTMLDivElement>(null);
  const press = React.useCallback((label: "Expand" | "Collapse", expanded: "true" | "false") => {
    const buttons = ref.current?.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"][aria-expanded="${expanded}"]`);
    buttons?.forEach((b) => b.click());
  }, []);
  const expandAll = React.useCallback(() => press("Expand", "false"), [press]);
  const collapseAll = React.useCallback(() => press("Collapse", "true"), [press]);
  return { ref, expandAll, collapseAll };
}
