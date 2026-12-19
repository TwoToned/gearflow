"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, LogOut, User } from "lucide-react";
import { BottomSheet, BottomSheetItem, BottomSheetSeparator } from "@/components/ui/bottom-sheet";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useNavItems } from "@/hooks/use-nav-items";
import { usePrefetchOnMount } from "@/hooks/use-route-prefetch";
import { useOrgSwitch } from "@/hooks/use-org-switch";
import { useProfile } from "@/hooks/use-profile";
import { useSession, signOut, useActiveOrganization } from "@/lib/auth-client";
import { guardedSignOut } from "@/lib/offline/sign-out";
import { useNavCount } from "@/hooks/use-nav-counts";
import { StatusWord } from "@/components/ui/status-word";
import { moreSheetGroups, type MoreRow } from "@/lib/nav";
import { NAV_ICONS } from "@/components/layout/nav-icons";
import { navHueText } from "@/components/layout/nav-tone";
import { ThemeWords } from "@/components/layout/theme-words";

type Drill = { kind: "row"; row: MoreRow } | { kind: "org" } | { kind: "account" } | null;

/** Name, avatar and the one muted line (`Owner · Org ▾`) for the head. */
function useUserFace() {
  const { data: session } = useSession();
  const { activeOrgName, orgs, activeOrgId } = useOrgSwitch();
  const user = session?.user;
  const { data: profile } = useProfile(user?.id);
  const role = orgs.find((o) => o.id === activeOrgId)?.role;
  return faceOf(user, profile?.image, roleLine(role, activeOrgName ?? user?.email));
}

function faceOf(user: { name?: string | null; image?: string | null } | undefined, profileImage: string | null | undefined, sub: string) {
  return { name: user?.name || "Account", image: profileImage || user?.image, sub };
}

/** `Owner · Two Toned`: the role word capitalised, then where. */
function roleLine(role: string | undefined, where: string | undefined): string {
  const word = role ? role.charAt(0).toUpperCase() + role.slice(1) : undefined;
  return [word, where].filter(Boolean).join(" · ");
}

/** The head (shell prototype `.mu`): avatar, name, `Role · Org ▾`; one tap drills into the account menu. */
function UserHead({ onOpen }: { onOpen: () => void }) {
  const face = useUserFace();
  return (
    <BottomSheetItem
      keepOpen
      onSelect={onOpen}
      icon={<UserAvatar user={{ name: face.name, image: face.image }} size="sm" className="size-9 rounded-lg" />}
      className="min-h-14 border-b border-line"
    >
      <span className="grid leading-tight" aria-label="Account menu">
        <span className="truncate text-[15px] font-semibold text-ink">{face.name}</span>
        <span className="truncate text-[12.5px] text-muted">{face.sub} ▾</span>
      </span>
    </BottomSheetItem>
  );
}

/** The account menu the head opens: Account settings, Organisation › (two or more orgs), Theme words, Sign out last and red. */
function AccountDrill({ onBack, onDrillOrg, showOrg }: { onBack: () => void; onDrillOrg: () => void; showOrg: boolean }) {
  const router = useRouter();
  return (
    <>
      <DrillHeader title="Account" onBack={onBack} />
      <BottomSheetSeparator />
      <BottomSheetItem icon={<User />} onSelect={() => router.push("/account")}>
        Account settings
      </BottomSheetItem>
      {showOrg && (
        <BottomSheetItem keepOpen onSelect={onDrillOrg} trailing={<ChevronRight className="size-4 text-muted" />}>
          Organisation
        </BottomSheetItem>
      )}
      <div className="flex min-h-12 items-center justify-between px-4">
        <ThemeWords />
      </div>
      <BottomSheetItem
        danger
        icon={<LogOut />}
        onSelect={() => void guardedSignOut(() => signOut(), () => router.push("/login"))}
      >
        Sign out
      </BottomSheetItem>
    </>
  );
}

const COUNT_INTENT = { warning: "warning", error: "error" } as const;

/** A row's trailing count: muted text for a total, a dot-word for something to chase. */
function RowCount({ source, orgId }: { source: MoreRow["count"]; orgId: string | undefined }) {
  const count = useNavCount(source, orgId);
  if (!count) return null;
  if (count.tone === "muted") return <span className="font-mono text-[12.5px] text-muted tabular-nums">{count.text}</span>;
  return <StatusWord status={{ label: count.text, intent: COUNT_INTENT[count.tone] }} className="text-[12.5px]" />;
}

function RowItem({ row, orgId, onDrill }: { row: MoreRow; orgId: string | undefined; onDrill: (row: MoreRow) => void }) {
  const router = useRouter();
  const Icon = NAV_ICONS[row.icon];
  const drillable = row.subs.length > 0;
  return (
    <BottomSheetItem
      keepOpen={drillable}
      icon={<Icon className={navHueText(row.hue)} />}
      trailing={
        <span className="flex items-center gap-2">
          {row.count && <RowCount source={row.count} orgId={orgId} />}
          {drillable && <ChevronRight className="size-4 text-muted" />}
        </span>
      }
      onSelect={() => (drillable ? onDrill(row) : router.push(row.url))}
    >
      {row.label}
    </BottomSheetItem>
  );
}

function DrillHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="flex min-h-12 w-full items-center gap-2 px-4 text-left text-[14px] font-medium text-ink">
      <ChevronLeft className="size-4 text-muted" aria-hidden /> {title}
    </button>
  );
}

function RowDrill({ row, onBack }: { row: MoreRow; onBack: () => void }) {
  const router = useRouter();
  const Icon = NAV_ICONS[row.icon];
  return (
    <>
      <DrillHeader title={row.label} onBack={onBack} />
      <BottomSheetSeparator />
      <BottomSheetItem icon={<Icon />} onSelect={() => router.push(row.url)}>
        Open {row.label}
      </BottomSheetItem>
      {row.subs.map((s) => {
        const SubIcon = NAV_ICONS[s.icon];
        return (
          <BottomSheetItem key={s.key} icon={<SubIcon />} onSelect={() => router.push(s.url)}>
            {s.label}
          </BottomSheetItem>
        );
      })}
    </>
  );
}

function OrgDrill({ onBack }: { onBack: () => void }) {
  const { orgs, activeOrgId, switchTo } = useOrgSwitch();
  return (
    <>
      <DrillHeader title="Organisation" onBack={onBack} />
      <BottomSheetSeparator />
      {orgs.map((o) => (
        <BottomSheetItem
          key={o.id}
          icon={o.id === activeOrgId ? <Check /> : <span />}
          trailing={<span className="text-[11px] text-muted">{o.role}</span>}
          onSelect={() => void switchTo(o.id)}
        >
          {o.name}
        </BottomSheetItem>
      ))}
    </>
  );
}

/**
 * The grouped rows. Mounted only while the sheet is open, and only for the rows
 * `useNavItems` kept for this role, so each row's count is subscribed exactly
 * while it can be seen (UX Phase 11, S4).
 */
function MoreGroups({ onDrill }: { onDrill: (row: MoreRow) => void }) {
  const { all } = useNavItems();
  const { data: activeOrg } = useActiveOrganization();
  const groups = useMemo(() => moreSheetGroups(all), [all]);
  // Mounted only while the sheet is open: warm each row's loading shell so the
  // tap shows the page skeleton at once (FEATUREDOCS/06, "Instant navigation").
  usePrefetchOnMount(groups.flatMap((g) => g.rows.map((r) => r.url)));
  return (
    <>
      {groups.map((g) => (
        <section key={g.group} aria-label={g.label}>
          <BottomSheetSeparator />
          <h3 className="t-overline px-4 pb-1 pt-2 text-muted">{g.label}</h3>
          {g.rows.map((row) => (
            <RowItem key={row.key} row={row} orgId={activeOrg?.id} onDrill={onDrill} />
          ))}
        </section>
      ))}
    </>
  );
}

/**
 * The phone More sheet (§6d.6, D65): 88%, 48 px rows, the user head (avatar, name, `Role · Org ▾`;
 * one tap opens the account menu: Account settings, Organisation ›, Theme, Sign out), then Plan / Crew and gear / People / Account
 * from the one NAV table. `›` rows drill to `Open X` + sub-pages. Replaces the
 * hamburger drawer.
 */
export function MoreSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [drill, setDrill] = useState<Drill>(null);
  const { orgs } = useOrgSwitch();
  const handleOpenChange = (o: boolean) => {
    if (!o) setDrill(null);
    onOpenChange(o);
  };
  const back = () => setDrill(null);

  return (
    <BottomSheet open={open} onOpenChange={handleOpenChange} title="More" className="h-[88dvh] max-h-[88dvh]">
      {drill?.kind === "row" && <RowDrill row={drill.row} onBack={back} />}
      {drill?.kind === "org" && <OrgDrill onBack={() => setDrill({ kind: "account" })} />}
      {drill?.kind === "account" && <AccountDrill onBack={back} showOrg={orgs.length >= 2} onDrillOrg={() => setDrill({ kind: "org" })} />}
      {!drill && (
        <>
          <UserHead onOpen={() => setDrill({ kind: "account" })} />
          <MoreGroups onDrill={(row) => setDrill({ kind: "row", row })} />
        </>
      )}
    </BottomSheet>
  );
}
