import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { TopBar } from "@/components/layout/top-bar";
import { DynamicFavicon } from "@/components/layout/dynamic-favicon";
import { MobileNav } from "@/components/layout/mobile-nav";
import { EdgeSwipeBack } from "@/components/layout/edge-swipe-back";
import { ScanTargetProvider } from "@/components/scanner/scan-target";
import { BreadcrumbProvider } from "@/components/layout/breadcrumbs";
import { BrandingProvider } from "@/components/providers/branding-provider";
import { FormatProvider } from "@/components/providers/format-provider";
import MiraContextProvider from "@/components/providers/mira-context-provider";
import { MiraPanelHost } from "@/components/mira/mira-launcher";
import { getSession } from "@/lib/auth-server";
import { auth } from "@/lib/auth";
import { ConvexTokenPrimer } from "@/components/providers/convex-token-primer";
import { ReadCacheScopePrimer } from "@/components/providers/read-cache-scope-primer";
import { OfflineSync } from "@/components/offline/offline-sync";
import { getMyOrganizations, hasOnlyArchivedMemberships } from "@/server/public-org";
import { OrgActivator } from "@/components/providers/org-activator";
import { PostHogIdentify } from "@/components/providers/posthog-identify";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();

  if (!session) {
    redirect("/login");
  }

  // If the user belongs to no LIVE org, either they never had one (→ the
  // create-vs-join fork, #1092 B1) or every one of theirs is archived (→ an
  // explanatory screen, not the fork — #1075 A5). The org switcher / picker
  // for 2+ memberships is handled client-side via OrgActivator.
  // ⌘B / Collapse writes this cookie (ui/sidebar.tsx); read it so the manual
  // preference survives a reload with no client-side flash.
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";

  // The Convex user token, minted beside the org list so the browser's first
  // query needs no token round trip (convex-token-prime.ts). Fails open: no
  // token here just means the client fetches one as before.
  const [myOrgs, convexToken] = await Promise.all([getMyOrganizations(), mintConvexToken()]);
  if (myOrgs.length === 0) {
    if (await hasOnlyArchivedMemberships()) {
      redirect("/organization-archived");
    }
    redirect("/welcome");
  }

  return (
    <div className="app-shell flex flex-col overflow-hidden md:relative md:inset-auto md:block md:min-h-svh md:overflow-visible">
     <ScanTargetProvider>
     <BreadcrumbProvider>
      <SidebarProvider
        defaultOpen={sidebarOpen}
        className="min-h-0 flex-1 md:min-h-svh"
        style={{ "--sidebar-width": "220px", "--sidebar-width-icon": "72px", "--sidebar-width-mobile": "220px" } as React.CSSProperties}
      >
        <BrandingProvider>
          <FormatProvider>
            <MiraContextProvider>
              <MiraPanelHost />
              <ConvexTokenPrimer token={convexToken} />
              <ReadCacheScopePrimer scope={readCacheScope(session)} />
              <OfflineSync scope={readCacheScope(session)} />
              <OrgActivator />
              <PostHogIdentify />
              <DynamicFavicon />
              <AppSidebar />
              <SidebarInset className="min-h-0 min-w-0 overflow-x-clip">
                <TopBar />
                {/* Vertical scroll only. Horizontal is CLIPPED so wide content
                    (tables, etc.) can never shift the whole page left under the
                    fixed sidebar / sticky top bar. Wide tables scroll inside their
                    own overflow container (see ui/table.tsx). */}
                <main data-slot="app-main" className="min-w-0 flex-1 overflow-y-auto overflow-x-clip p-4 md:p-6 animate-page-enter">{children}</main>
              </SidebarInset>
            </MiraContextProvider>
          </FormatProvider>
        </BrandingProvider>
      </SidebarProvider>
      <MobileNav />
      <EdgeSwipeBack />
     </BreadcrumbProvider>
     </ScanTargetProvider>
    </div>
  );
}

/** The `user:org` scope of the browser read caches, as the session has it (server-query-cache.ts). */
function readCacheScope(session: { user: { id: string }; session: object }): string {
  const orgId = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  return `${session.user.id}:${orgId ?? ""}`;
}

async function mintConvexToken(): Promise<string | null> {
  try {
    const { token } = await auth.api.getToken({ headers: await headers() });
    return token ?? null;
  } catch {
    return null;
  }
}
