"use client";
// use-client: one-shot location read + URL-driven tabs (R-8.1.1)

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useConvex, useConvexAuth } from "convex/react";

import { api } from "../../../../convex/_generated/api";
import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { LocationSheetHost } from "@/components/locations/location-sheet-host";
import { PageMeta } from "@/components/layout/page-meta";
import { MediaUploader, type MediaItem } from "@/components/media/media-uploader";
import { Button } from "@/components/ui/button";
import { DetailHeader } from "@/components/ui/detail-header";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { useIsMobile } from "@/hooks/use-mobile";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { TabStrip } from "@/components/ui/tab-strip";
import { useKeyboardShortcut } from "@/hooks/use-keyboard-shortcut";
import { useMediaWrites } from "@/hooks/use-media-writes";
import { useServerQuery } from "@/hooks/use-server-query";
import { useActiveOrganization } from "@/lib/auth-client";
import { contentsOf, locationStatusWord, locationTabItems, resolveLocationTab, type LocationTabKey } from "@/lib/location-record";
import { plural } from "@/lib/list-write-toast";
import { locationTypeLabels } from "@/lib/status-labels";
import { useCanDo } from "@/lib/use-permissions";
import { BinsTab, ContentsTab, JobsTab } from "./location-lists";
import { LocationOverview, LocationRail } from "./location-overview";
import { SelectionReportContext, type LocationDetail } from "./use-location-record";
import { useLocationVerbs } from "./use-location-verbs";

function NotFound() {
  return (
    <div className="py-16 text-center">
      <p className="text-ui-text text-ink-2">Location not found.</p>
      <p className="mt-1 text-caption text-muted">It may have been deleted, or you don&apos;t have access to it.</p>
      <Button variant="line" size="sm" className="mt-4" asChild><Link href="/locations">Back to locations</Link></Button>
    </div>
  );
}

/**
 * The location record page (§4.2, §9n), built like the model page: `DetailHeader` (name, `69% full`
 * dot-word, `Warehouse · address · 11 bins`, Edit the one primary, ⋯ for the rest), controlled `?tab=`
 * underlined-word tabs with Overview first, and a context rail on every tab but Overview. A bin
 * (a location inside another) has Overview · Contents · History · Files.
 */
export function LocationDetailPage({ id }: { id: string }) {
  const { data: org } = useActiveOrganization();
  const orgId = org?.id;
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const { data, isLoading, refetch } = useServerQuery({
    queryKey: ["location", orgId, id],
    queryFn: () => convex.query(api.locations.detail, { id, orgId: orgId as string }),
    enabled: !!orgId && isAuthenticated,
  });
  if (isLoading) return <DetailPageSkeleton />;
  if (!data) return <NotFound />;
  return <LocationView location={data} orgId={orgId} refetch={() => void refetch()} />;
}

/** The tab is the URL's `?tab=`; Overview is the absence of it. */
function useLocationTab(isBin: boolean): [LocationTabKey, (t: LocationTabKey) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const set = useCallback((t: LocationTabKey) => {
    const next = new URLSearchParams(params.toString());
    if (t === "overview") next.delete("tab"); else next.set("tab", t);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  return [resolveLocationTab(params.get("tab"), isBin), set];
}

function FilesTab({ location, onChanged }: { location: LocationDetail; onChanged: () => void }) {
  const media = useMediaWrites("location");
  return (
    <MediaUploader
      entityType="location"
      entityId={location.id}
      accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,image/*"
      existingMedia={(location.media || []).filter((m) => m.file).map((m) => m as MediaItem)}
      onChanged={onChanged}
      onUploadComplete={async (f) => { await media.add({ parentId: location.id, fileId: f.id, type: "DOCUMENT" }); }}
      onRemove={async (mediaId) => { await media.remove(mediaId); }}
    />
  );
}

function headerMeta(l: LocationDetail): string[] {
  const place = l.address ?? l.parent?.address;
  return [locationTypeLabels[l.type] ?? l.type, place ?? (l.parent ? `Inside ${l.parent.name}` : null), l.parent || l.children.length === 0 ? null : plural(l.children.length, "bin")].filter((w): w is string => !!w);
}

function LocationView({ location, orgId, refetch }: { location: LocationDetail; orgId: string | undefined; refetch: () => void }) {
  const isBin = location.parent != null;
  const [tab, setTab] = useLocationTab(isBin);
  const [selected, setSelected] = useState(0);
  const contents = useMemo(() => contentsOf(location), [location]);
  const verbs = useLocationVerbs(orgId, location, contents, refetch);
  const stored = location._count.assets + location._count.bulkAssets + location._count.kits;
  const mayUpdate = useCanDo("location", "update");
  const mayCreate = useCanDo("location", "create");
  const isMobile = useIsMobile();
  useKeyboardShortcut("e", () => verbs.openEdit?.(), !!verbs.openEdit);
  const truncated = location.assets.length >= 50 || location.bulkAssets.length >= 50 || location.kits.length >= 50;
  // The Contents count is the server's exact total; the list itself is capped at 50 a kind (its footer says so).
  const counts = { contents: location.stock.contents, bins: location.children.length, jobs: location._count.projects, files: location.media.length };

  const body: Record<Exclude<LocationTabKey, "overview">, React.ReactNode> = {
    contents: <ContentsTab items={contents} truncated={truncated} bins={location.children.map((b) => ({ id: b.id, name: b.name }))} menu={verbs.contentsMenu} bulk={verbs.contentsBulk} onStartCount={verbs.startCount} />,
    bins: <BinsTab bins={location.children} menu={verbs.binMenu} bulk={verbs.binBulk} />,
    jobs: <JobsTab projects={location.projects} />,
    history: <ActivityTimeline entityType="location" entityId={location.id} />,
    files: <FilesTab location={location} onChanged={refetch} />,
  };

  return (
    <SelectionReportContext.Provider value={setSelected}>
      <div className="space-y-5">
        <PageMeta title={location.name} />
        <DetailHeader
          title={location.name}
          status={locationStatusWord(location.fill, stored)}
          meta={headerMeta(location)}
          phoneIdentity={headerMeta(location).join(" · ")}
          primary={mayUpdate && selected === 0 && !isMobile ? { label: "Edit", onSelect: () => verbs.openEdit?.() } : undefined}
          menu={verbs.pageMenu}
        />
        <TabStrip items={locationTabItems(isBin, counts)} value={tab} onValueChange={(v) => setTab(v as LocationTabKey)} idPrefix="location" />
        {tab === "overview" ? (
          <LocationOverview location={location} openTab={setTab} onLabels={verbs.printLabels} />
        ) : (
          <div className="flex gap-8">
            <div className="min-w-0 flex-1" role="tabpanel" aria-labelledby={`location-${tab}`}>{body[tab]}</div>
            <LocationRail location={location} />
          </div>
        )}
      </div>
      {mayUpdate ? (
        <LocationSheetHost
          mode="edit"
          location={{
            id: location.id, name: location.name, address: location.address, latitude: location.latitude, longitude: location.longitude,
            type: location.type, isDefault: location.isDefault, notes: location.notes, parentId: location.parent?.id ?? null, tags: location.tags, capacity: location.capacity,
          }}
          onSaved={refetch}
        />
      ) : null}
      {verbs.dialogs}
      {verbs.putAwayDialog}
      {verbs.countDialog}
      {mayCreate ? <LocationSheetHost mode="new" onSaved={refetch} /> : null}
      {isMobile && selected === 0 && verbs.putAwayOpen ? <PinnedAboveBottomNav><Button className="h-11 w-full" onClick={verbs.putAwayOpen}>Scan</Button></PinnedAboveBottomNav> : null}
    </SelectionReportContext.Provider>
  );
}
