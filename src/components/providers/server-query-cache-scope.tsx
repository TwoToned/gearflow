"use client";

import { useSession, useActiveOrganization } from "@/lib/auth-client";
import { setServerQueryScope } from "@/lib/server-query-cache";

/**
 * Keeps the read caches (`src/lib/server-query-cache.ts`, and through it the
 * on-device copy, `device-read-cache.ts`) scoped to the signed-in user and
 * active org. Rendered BEFORE the app's children so the scope is current before
 * any `useServerQuery` below reads the cache in the same render pass; a sign-out
 * or org switch clears it. Only a SETTLED session sets it: while the session or
 * org is still loading the scope is left as it is (on a cold open, the one the
 * (app) layout primed), so loading never wipes the device copy. Renders nothing.
 */
export function ServerQueryCacheScope() {
  const { data: session, isPending } = useSession();
  const { data: activeOrg, isPending: orgPending } = useActiveOrganization();
  if (isPending || (session && orgPending && !activeOrg)) return null;
  setServerQueryScope(`${session?.user?.id ?? ""}:${activeOrg?.id ?? ""}`);
  return null;
}
