import { waitingScans } from "@/lib/scan-intake";

/**
 * Signing out with scans that haven't synced warns first (spec: "Signing out with unsynced entries warns
 * first"). The saved scans stay on this device and sync the next time the same account opens their job.
 * Returns true when it's fine to sign out.
 */
function confirmSignOutWithWaiting(confirm: (message: string) => boolean = (m) => window.confirm(m)): boolean {
  let n = 0;
  try {
    n = waitingScans(window.localStorage).length;
  } catch {
    return true;
  }
  if (n === 0) return true;
  return confirm(
    `${n} ${n === 1 ? "scan hasn't" : "scans haven't"} synced yet. They stay on this computer and sync when you sign back in with the same account and open the job. Sign out anyway?`,
  );
}

/** Sign out after the unsynced-scans check; `then` runs only when the person went ahead. */
export async function guardedSignOut(signOut: () => Promise<unknown>, then: () => void): Promise<void> {
  if (!confirmSignOutWithWaiting()) return;
  await signOut();
  then();
}
