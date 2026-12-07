"use client";

import { useState, useSyncExternalStore } from "react";

const subscribeNever = () => () => {};

/**
 * The browser's own "now", or `null` on the server and during hydration.
 *
 * Use it for text that depends on the viewer's clock or time zone (a greeting, today's date). The server renders in
 * the container's zone (UTC), the browser in the viewer's, so rendering such text on both sides hydrates with a
 * mismatch (React #418: "Good morning" on the server, "Good afternoon" in Sydney). Render a placeholder while this is
 * `null`; the real text appears right after hydration, from the viewer's clock only.
 *
 * A mount-time snapshot, like `useStableNow`: it does not tick.
 */
export function useClientNow(): Date | null {
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [now] = useState(() => new Date());
  return hydrated ? now : null;
}
