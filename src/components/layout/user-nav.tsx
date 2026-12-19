"use client";

import { useRouter } from "next/navigation";
import { LogOut, User, ChevronsUpDown, Shield, HardHat, Keyboard } from "lucide-react";
import { cn } from "@/lib/utils";
import { isSiteAdminRole } from "@/lib/admin-role";
import { roleLabel } from "@/lib/permissions";
import { useCurrentRole } from "@/lib/use-permissions";
import { useSession, signOut, useActiveOrganization } from "@/lib/auth-client";
import { guardedSignOut } from "@/lib/offline/sign-out";
import { useServerQuery } from "@/hooks/use-server-query";
import { useProfile } from "@/hooks/use-profile";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useConvex, useConvexAuth } from "convex/react";
import { api } from "../../../convex/_generated/api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSidebar } from "@/components/ui/sidebar";
import { ThemeWords } from "@/components/layout/theme-words";
import { openShortcutsDialog } from "@/components/layout/shortcuts-dialog";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

/** The signed-in user's linked crew profile id (null when they have none). */
function useMyCrewId(orgId: string | undefined) {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { data } = useServerQuery({
    queryKey: ["my-crew-id", orgId, isAuthenticated],
    queryFn: () => convex.query(api.crew.myCrewMemberId, { orgId: orgId! }),
    enabled: !!orgId && isAuthenticated,
  });
  return data;
}

function UserMenuItems({ myCrewId, isSiteAdmin, name, email }: {
  myCrewId: string | null | undefined;
  isSiteAdmin: boolean;
  name: string | undefined;
  email: string | undefined;
}) {
  const router = useRouter();
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-[13px] font-medium text-ink">{name}</p>
            <p className="text-[11px] text-muted">{email}</p>
          </div>
        </DropdownMenuLabel>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onClick={() => router.push("/account")}>
          <User className="mr-2 h-4 w-4" />
          Account settings
        </DropdownMenuItem>
        {myCrewId && (
          <DropdownMenuItem onClick={() => router.push(`/crew/${myCrewId}`)}>
            <HardHat className="mr-2 h-4 w-4" />
            My crew profile
          </DropdownMenuItem>
        )}
        {isSiteAdmin && (
          <DropdownMenuItem onClick={() => router.push("/admin")}>
            <Shield className="mr-2 h-4 w-4" />
            Admin panel
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <div role="presentation" className="px-2 py-0.5">
        <ThemeWords />
      </div>
      <DropdownMenuGroup>
        <DropdownMenuItem onClick={openShortcutsDialog}>
          <Keyboard className="mr-2 h-4 w-4" />
          Keyboard shortcuts
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem
          className="text-t-out focus:text-t-out"
          onClick={() => void guardedSignOut(() => signOut(), () => router.push("/login"))}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );
}

/** The session user's site-level role (Better Auth's admin plugin adds it to the user). */
const siteRoleOf = (user: unknown): string | undefined => (user as { role?: string } | undefined)?.role;

/** The avatar: the profile's own (live) image first, the session's cached one second. */
const pickImage = (profile?: { image?: string | null } | null, user?: { image?: string | null } | null) => profile?.image || user?.image;

function useUserNavFacts() {
  const { data: session } = useSession();
  const user = session?.user;
  const isSiteAdmin = isSiteAdminRole(siteRoleOf(user));
  const { data: activeOrg } = useActiveOrganization();
  const myCrewId = useMyCrewId(activeOrg?.id);
  // Fetch profile for up-to-date avatar (session cookie cache may be stale).
  // Shared store so an account-page avatar/name edit live-updates this nav.
  const { data: profile } = useProfile(user?.id);
  const { role } = useCurrentRole();
  // The row is personal: it names your role here, never the org a second time (the head names it).
  return { name: user?.name, email: user?.email, image: pickImage(profile, user), roleWord: role ? roleLabel(role) : undefined, isSiteAdmin, myCrewId };
}

function UserNavTrigger({ collapsed, name, image, subtitle, ...rest }: {
  collapsed: boolean;
  name: string | undefined;
  image: string | null | undefined;
  subtitle: string | undefined;
} & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label="Account menu"
      {...rest}
      className={cn(
        "flex w-full cursor-pointer items-center rounded-[var(--r)] transition-colors hover:bg-elev data-[state=open]:bg-elev",
        FOCUS,
        collapsed ? "justify-center py-1.5" : "gap-2.5 px-2 py-2",
      )}
    >
      <UserAvatar user={{ name, image }} size="sm" className="rounded-lg" />
      {!collapsed && (
        <>
          <span className="grid flex-1 text-left leading-tight">
            <span className="truncate text-[13px] font-medium text-ink">{name || "User"}</span>
            <span className="truncate text-[11px] text-muted">{subtitle}</span>
          </span>
          <ChevronsUpDown className="ml-auto size-4 shrink-0 text-muted" />
        </>
      )}
    </button>
  );
}

/**
 * The user menu is PERSONAL (D69): account, crew profile, admin, Theme words,
 * Keyboard shortcuts, Sign out last and red. The org list moved to the sidebar
 * head (`OrgSwitcher`).
 *
 * `compact` pins the icon-only (rail) rendering. The sidebar renders both its
 * full and rail views and lets CSS pick (so the tablet rail is right on first
 * paint), so each view says which it is instead of reading the JS state.
 */
export function UserNav({ compact }: { compact?: boolean } = {}) {
  const { state, isMobile } = useSidebar();
  const collapsed = compact ?? (state === "collapsed" && !isMobile);
  const f = useUserNavFacts();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <UserNavTrigger collapsed={collapsed} name={f.name} image={f.image} subtitle={f.roleWord ?? f.email} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-56"
        align={collapsed ? "end" : "start"}
        side={collapsed ? "right" : "top"}
        sideOffset={collapsed ? 8 : 4}
      >
        <UserMenuItems myCrewId={f.myCrewId} isSiteAdmin={f.isSiteAdmin} name={f.name} email={f.email} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
