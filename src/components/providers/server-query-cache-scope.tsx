"use client";

import { useSession, useActiveOrganization } from "@/lib/auth-client";
import { setServerQueryScope } from "@/lib/server-query-cache";

/**
 * Keeps the server-read cache (`src/lib/server-query-cache.ts`) scoped to the
 * signed-in user and active org. Rendered BEFORE the app's children so the scope
 * is current before any `useServerQuery` below reads the cache in the same render
 * pass; a sign-out or org switch clears it. Renders nothing.
 */
export function ServerQueryCacheScope() {
  const { data: session } = useSession();
  const { data: activeOrg } = useActiveOrganization();
  setServerQueryScope(`${session?.user?.id ?? ""}:${activeOrg?.id ?? ""}`);
  return null;
}
