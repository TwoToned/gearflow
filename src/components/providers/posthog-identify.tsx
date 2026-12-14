"use client";

import { useEffect, useRef } from "react";
import { authClient, useActiveOrganization } from "@/lib/auth-client";
import { useCurrentRoleResource } from "@/hooks/use-current-role";
import { ensureInit } from "@/components/providers/posthog-provider";
import { identify, resetAnalyticsIdentity, setAnalyticsOrganization } from "@/lib/analytics";

/**
 * Identifies the PostHog person once a session resolves, and attaches the active
 * organization as a PostHog group.
 *
 * - **Person = the Better Auth user id**, the same id `instrumentation.ts` puts on
 *   server-side errors and the Convex product-event export (`convex/posthogExport.ts`)
 *   uses, so one human's replay, clicks, product events and server errors are one
 *   timeline across orgs. Person properties: name, email, role, member id.
 * - **Org = group `organization`** keyed by the org id, with its name and slug,
 *   re-sent on an org switch.
 *
 * Owner-approved full capture (docs/exceptions.md, R-8.12.4). Resets the identity
 * on sign-out so a shared/kiosk device (the warehouse floor PWA) doesn't carry
 * the previous person into the next session.
 *
 * Mounted once in the authenticated app shell (`(app)/layout.tsx`).
 */
export function PostHogIdentify() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: activeOrg } = useActiveOrganization();
  const { data: roleData } = useCurrentRoleResource(activeOrg?.id);
  const identified = useRef<string | null>(null);
  const grouped = useRef<string | null>(null);

  const user = session?.user;
  const role = roleData?.role ?? null;
  const memberId = roleData?.memberId ?? null;

  useEffect(() => {
    if (sessionPending) return;

    if (!user) {
      if (identified.current) {
        resetAnalyticsIdentity();
        identified.current = null;
        grouped.current = null;
      }
      return;
    }

    // Re-identify when the role / member id arrive or change (org switch), so the
    // person's properties follow; PostHog merges, it never forks the person.
    const signature = `${user.id}|${role ?? ""}|${memberId ?? ""}`;
    const orgSignature = activeOrg ? `${activeOrg.id}|${activeOrg.name}` : null;
    if (identified.current === signature && grouped.current === orgSignature) return;

    void ensureInit().then((ready) => {
      if (!ready) return;
      if (identified.current !== signature) {
        identify(user.id, {
          email: user.email,
          name: user.name,
          ...(role ? { role } : {}),
          ...(memberId ? { member_id: memberId } : {}),
        });
        identified.current = signature;
      }
      if (activeOrg && grouped.current !== orgSignature) {
        setAnalyticsOrganization(activeOrg.id, { name: activeOrg.name, slug: activeOrg.slug });
        grouped.current = orgSignature;
      }
    });
  }, [user, sessionPending, role, memberId, activeOrg]);

  return null;
}
