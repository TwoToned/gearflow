/**
 * Offline mode's one quiet status (spec: `Offline · 12 waiting`, `Syncing…`, or nothing). A tiny external
 * store, so the sync and the top bar share it without a provider.
 */

export interface OfflineStatus {
  /** False while the browser reports no network. */
  online: boolean;
  /** A sync down is running. */
  syncing: boolean;
  /** When the device copy was last refreshed, if ever. */
  syncedAt: number | null;
  /** Scans saved on this device that the server hasn't confirmed. */
  waiting: number;
}

/**
 * What the server renders, and what hydration compares against: always online with nothing waiting (no chip).
 * Node has a `navigator` with no `onLine`, so reading it on the server would print `Offline` into every page.
 */
export const SERVER_OFFLINE_STATUS: OfflineStatus = { online: true, syncing: false, syncedAt: null, waiting: 0 };

let state: OfflineStatus = {
  ...SERVER_OFFLINE_STATUS,
  // Only an explicit `false` means offline (a missing `onLine` is not a signal).
  online: typeof navigator === "undefined" || navigator.onLine !== false,
};
const listeners = new Set<() => void>();

export function getOfflineStatus(): OfflineStatus {
  return state;
}

export function setOfflineStatus(patch: Partial<OfflineStatus>): void {
  const next = { ...state, ...patch };
  if ((Object.keys(next) as Array<keyof OfflineStatus>).every((k) => next[k] === state[k])) return;
  state = next;
  for (const l of listeners) l();
}

export function subscribeOfflineStatus(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The words the top bar shows, or null for nothing. */
export function offlineStatusText(s: OfflineStatus): string | null {
  if (!s.online) return s.waiting > 0 ? `Offline · ${s.waiting} waiting` : "Offline";
  if (s.syncing) return "Syncing…";
  if (s.waiting > 0) return `${s.waiting} waiting`;
  return null;
}
