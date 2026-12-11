"use client";
// use-client: reports a mount / unmount to the page through an effect (R-8.1.1)

import * as React from "react";

/**
 * Mounted only beside a red primary the caller can actually see (inside its `CanDo`), so the page knows the screen's
 * one red verb is here and quiets the job header's `Advance to …` (one red verb per screen). Unmounting (no primary, a
 * refused gate, another tab) says so. The Overview Now card and the Finance money line both use it.
 */
export function PrimaryShown({ onShown }: { onShown?: (shown: boolean) => void }) {
  React.useEffect(() => {
    onShown?.(true);
    return () => onShown?.(false);
  }, [onShown]);
  return null;
}
