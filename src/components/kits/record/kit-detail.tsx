"use client";
// use-client: live kit subscription + URL-driven tabs (R-8.1.1)

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { KitChecksTab } from "@/components/kits/kit-checks-tab";
import { KitSheetHost } from "@/components/kits/kit-sheet-host";
import { PageMeta } from "@/components/layout/page-meta";
import { Button } from "@/components/ui/button";
import { DetailHeader } from "@/components/ui/detail-header";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { useIsMobile } from "@/hooks/use-mobile";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { TabStrip } from "@/components/ui/tab-strip";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useNativeKit } from "@/hooks/use-native-kit";
import { useActiveOrganization } from "@/lib/auth-client";
import type { NativeKitDetail } from "@/lib/kit-detail-reconstruct";
import { kitMembers, kitStatusWord, kitTabItems, resolveKitTab, type KitMember, type KitTabKey } from "@/lib/kit-record";
import { kitSheetInitialOf, type KitSheetSource } from "@/lib/kit-sheet-initial";
import { plural } from "@/lib/list-write-toast";
import { AddBulkItemDialog, AddItemsDialog } from "./kit-add-dialogs";
import { KitContentsTab } from "./kit-contents";
import { KitFilesTab, KitHistoryTab } from "./kit-history";
import { KitOverview, KitRail } from "./kit-overview";
import { useKitVerbs } from "./use-kit-verbs";

function NotFound() {
  return (
    <div className="py-16 text-center">
      <p className="text-ui-text text-ink-2">Kit not found.</p>
      <p className="mt-1 text-caption text-muted">It may have been deleted, or you don&apos;t have access to it.</p>
      <Button variant="line" size="sm" className="mt-4" asChild><Link href="/kits">Back to kits</Link></Button>
    </div>
  );
}

/**
 * The kit record page (§4.2, §9n), built like the model and location pages: `DetailHeader` (name, the
 * DERIVED state dot-word, `K-0042 · Audio · Warehouse A · 14 items`, Edit the one primary, ⋯ for the
 * rest), controlled `?tab=` words (Overview · Contents · Checks · History · Files) and a context rail on
 * every tab but Overview. The state is `kit.state` from the server (`convex/lib/kitState.ts`).
 */
export function KitDetailPage({ id }: { id: string }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const native = useNativeKit(id, orgId);
  if (native.isLoading) return <DetailPageSkeleton />;
  if (!native.data) return <NotFound />;
  return <KitView kit={native.data} orgId={orgId} />;
}

function useKitTab(): [KitTabKey, (t: KitTabKey) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = useCallback((t: KitTabKey) => {
    const next = new URLSearchParams(params.toString());
    if (t === "overview") next.delete("tab"); else next.set("tab", t);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  return [resolveKitTab(params.get("tab")), set];
}

function headerMeta(kit: NativeKitDetail, items: number): string[] {
  const place = kit.location?.name;
  return [kit.assetTag, kit.category?.name, place, plural(items, "item")].filter((w): w is string => !!w);
}

type Verbs = ReturnType<typeof useKitVerbs>;

/** The non-Overview tab bodies. */
function TabBody({ tab, kit, orgId, members, verbs, onSelection }: { tab: KitTabKey; kit: NativeKitDetail; orgId: string | undefined; members: KitMember[]; verbs: Verbs; onSelection: (n: number) => void }) {
  const may = verbs.mayUpdate;
  if (tab === "contents") {
    return <KitContentsTab kitId={kit.id} orgId={orgId} mayUpdate={may} members={members} menu={verbs.memberMenu} bulk={verbs.memberBulk} onSelection={onSelection} onAdd={may ? () => verbs.setDialog("add") : undefined} onAddBulk={may ? () => verbs.setDialog("addBulk") : undefined} onCheck={verbs.checkByScanning} />;
  }
  if (tab === "checks") return <KitChecksTab kitId={kit.id} checkMode={((kit as unknown as Record<string, unknown>).checkMode as string) || "KIT_LEVEL"} />;
  return tab === "history" ? <KitHistoryTab kit={kit} /> : <KitFilesTab kit={kit} />;
}

function KitView({ kit, orgId }: { kit: NativeKitDetail; orgId: string | undefined }) {
  const [tab, setTab] = useKitTab();
  const [selected, setSelected] = useState(0);
  const isMobile = useIsMobile();
  const members = useMemo(() => kitMembers(kit, kit.state), [kit]);
  const retired = kit.state?.key === "RETIRED" || kit.isActive === false;
  const verbs = useKitVerbs(kit, retired, kit.state?.reportedMissing ?? false);
  useKeyboardShortcut("e", () => verbs.openEdit?.(), !!verbs.openEdit);
  const sheet = kitSheetInitialOf(kit as unknown as KitSheetSource);
  const counts = { contents: members.length };

  return (
    <>
      <div className="space-y-5">
        <PageMeta title={kit.name || kit.assetTag} />
        <DetailHeader
          title={kit.name || kit.assetTag}
          status={kitStatusWord(kit.state, kit.status)}
          meta={headerMeta(kit, members.length)}
          phoneIdentity={headerMeta(kit, members.length).join(" · ")}
          primary={verbs.openEdit && selected === 0 && !isMobile ? { label: "Edit", onSelect: () => verbs.openEdit?.() } : undefined}
          menu={verbs.pageMenu}
        />
        <TabStrip items={kitTabItems(counts)} value={tab} onValueChange={(v) => setTab(v as KitTabKey)} idPrefix="kit" />
        {tab === "overview" ? (
          <KitOverview kit={kit} retired={retired} openTab={setTab} onMarkComplete={verbs.markComplete} />
        ) : (
          <div className="flex gap-8">
            <div className="min-w-0 flex-1" role="tabpanel" aria-labelledby={`kit-${tab}`}>
              <TabBody tab={tab} kit={kit} orgId={orgId} members={members} verbs={verbs} onSelection={setSelected} />
            </div>
            <KitRail kit={kit} />
          </div>
        )}
      </div>
      {verbs.dialogs}
      {isMobile && selected === 0 && verbs.checkByScanning ? <PinnedAboveBottomNav><Button className="h-11 w-full" onClick={verbs.checkByScanning}>Scan</Button></PinnedAboveBottomNav> : null}
      <AddItemsDialog kitId={kit.id} orgId={orgId} open={verbs.dialog === "add"} onOpenChange={(o) => verbs.setDialog(o ? "add" : null)} />
      <AddBulkItemDialog kitId={kit.id} orgId={orgId} open={verbs.dialog === "addBulk"} onOpenChange={(o) => verbs.setDialog(o ? "addBulk" : null)} />
      <KitSheetHost mode="edit" kit={sheet} />
      <KitSheetHost mode="copy" kit={sheet} />
    </>
  );
}
