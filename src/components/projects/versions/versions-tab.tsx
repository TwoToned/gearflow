"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { ActionMenu } from "@/components/ui/action-menu";
import { CARD_PAD_X, CardDetail, CardHeadline, CardLabel, CardStack, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusWord } from "@/components/ui/status-word";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStableNow } from "@/hooks/use-stable-now";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanDo } from "@/lib/use-permissions";
import { buildVersionRowActions } from "@/lib/row-actions/version-row";
import { formatCurrency } from "@/lib/formatters";
import { versionDate, versionDiffLine, versionFactLine, versionHeading, versionTitle, type VersionRowFacts } from "@/lib/versions-tab";
import { cn } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";
import { useProjectVersion, type ProjectVersionSummary } from "@/components/projects/project-version-context";
import { RenameVersionDialog, SaveVersionDialog } from "@/components/projects/versions/version-dialogs";
import { VersionsTabPrimary } from "@/components/projects/versions/versions-tab-primary";
import { useProjectVersionWrites } from "@/hooks/use-project-version-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { showError } from "@/lib/show-error";
import { toast } from "sonner";

/**
 * The Versions tab (UX Phase 8, D19; spec §7b.4), on the record-card kit (DESIGN.md
 * "Record cards, one size smaller"): a lead card that answers "which version is
 * live" (its name, and what following it means), then ONE flush card holding the
 * dated list, newest first. Each row is mono date · `v3 · Live` · name · `● Live`
 * / `● Viewing`, one fact line (`44 lines · 36 planned · quote sent`), one derived
 * diff line vs the previous version, and the total on the right; the facts print
 * on the row only, never again in the lead card. Clicking a row OPENS (views) that version; the row ⋯ holds
 * the verbs (`buildVersionRowActions`). The facts come from ONE bounded read
 * (`versionsPreview.versionRowFacts`, newest few versions); a row without facts
 * still renders its title and date.
 *
 * The primary, `Save as new version`, sits in the tab row (`JOB_TAB_PRIMARY`);
 * a phone gets its red sticky bar here. Make live and Compare open the ONE
 * dialog and the ONE sheet that `VersionOverlays` hosts.
 */
export function VersionsTab({ projectId, orgId }: { projectId: string; orgId: string | undefined }) {
  const isMobile = useIsMobile();
  const router = useRouter();
  const ctx = useProjectVersion();
  const { versions, isLoadingVersions, liveVersion, viewingNumber, setViewingNumber, openCompare, openMakeLive } = ctx;
  const canPublish = useCanDo("invoice", "publish");
  const canRename = useCanDo("project", "update");
  // `now` is the query's arg (its subscription key): a mount-time snapshot, never a fresh Date.now().
  const now = useStableNow();
  const factsRead = useAuthedQuery(api.versionsPreview.versionRowFacts, orgId ? { organizationId: orgId, projectId, now } : "skip");
  const factsById = useMemo(() => new Map<string, VersionRowFacts>((factsRead?.rows ?? []).map((r) => [r.versionId, r])), [factsRead]);

  const [renameTarget, setRenameTarget] = useState<ProjectVersionSummary | null>(null);
  const [copyFrom, setCopyFrom] = useState<ProjectVersionSummary | null>(null);
  const { deleteVersion } = useProjectVersionWrites(projectId);
  const remove = useServerMutation({
    mutationFn: (v: ProjectVersionSummary) => deleteVersion(v.id),
    onSuccess: (r) => toast.success(`Deleted v${r.number}`),
    onError: (e: Error) => showError(e, { fallbackTitle: "Couldn't delete" }),
  });

  const ordered = useMemo(() => [...versions].sort((a, b) => b.number - a.number), [versions]);
  const newestDraft = ordered.find((v) => !v.isLive);

  // Never the empty state while the list is still loading.
  if (isLoadingVersions) {
    return (
      <RecordCard flush role="status" aria-label="Loading versions" className="divide-y divide-line">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn("flex min-h-16 items-center gap-3 py-2 md:min-h-[56px]", CARD_PAD_X)}>
            <Skeleton className="hidden h-4 w-24 md:block" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-64" />
            </div>
          </div>
        ))}
      </RecordCard>
    );
  }
  if (ordered.length === 0) {
    return <EmptyState title="No versions yet" description="A version is saved when the job is created. Save another to try a different plan." />;
  }

  // A draft compares with the live version; the live row compares with the version before it
  // (`Compare with v2…`), falling back to the one on screen / the newest draft when nothing is older.
  const compareWith = (v: ProjectVersionSummary): ProjectVersionSummary | null => {
    if (!liveVersion || ordered.length < 2) return null;
    if (!v.isLive) return liveVersion;
    const previous = ordered.find((x) => x.number < v.number);
    return previous ?? ordered.find((x) => x.number === viewingNumber && !x.isLive) ?? newestDraft ?? null;
  };

  // `Compare two versions…` (the heading ⋯): live against its previous version, or the newest draft.
  const compareTarget = liveVersion ? compareWith(liveVersion) : null;
  const tabMenu = {
    items: [
      ...(compareTarget
        ? [{ key: "compare", label: "Compare two versions…", group: "reporting" as const, onSelect: () => openCompare({ kind: "version", number: null }, { kind: "version", number: compareTarget.number }) }]
        : []),
      { key: "finance", label: "Quotes and invoices in Finance", group: "reporting" as const, onSelect: () => router.push(`/projects/${projectId}?tab=finance`) },
    ],
  };

  const rowMenu = (v: ProjectVersionSummary) => {
    const other = compareWith(v);
    return buildVersionRowActions(
      v,
      { canPublish, canRename, onScreen: v.isLive ? viewingNumber == null : v.number === viewingNumber, compareWith: other?.number ?? null },
      {
        open: () => setViewingNumber(v.isLive ? null : v.number),
        makeLive: () => openMakeLive(v),
        compare: () => other && openCompare({ kind: "version", number: null }, { kind: "version", number: v.isLive ? other.number : v.number }),
        rename: () => setRenameTarget(v),
        saveCopy: () => setCopyFrom(v),
        remove: () => remove.mutate(v),
      },
    );
  };

  return (
    <div className={cn(isMobile && "pb-24")}>
      <CardStack>
        <LiveCard live={liveVersion} />
        <RecordCard flush aria-labelledby="versions-title">
          <div className={cn("flex items-center justify-between gap-2 py-2.5", CARD_PAD_X)}>
            <CardTitle id="versions-title">
              Versions <span className="t-mono font-normal text-faint">{ordered.length}</span>
            </CardTitle>
            <ActionMenu spec={tabMenu} label="Versions actions" />
          </div>
          <ul aria-label="Versions" className="divide-y divide-line border-t border-line">
            {ordered.map((v) => (
              <VersionRow
                key={v.id}
                v={v}
                facts={factsById.get(v.id)}
                viewing={v.isLive ? viewingNumber == null : v.number === viewingNumber}
                onOpen={() => setViewingNumber(v.isLive ? null : v.number)}
                menu={rowMenu(v)}
              />
            ))}
          </ul>
          <TruncatedNote truncated={!!factsRead?.truncated} />
        </RecordCard>
      </CardStack>
      {isMobile ? <VersionsTabPrimary projectId={projectId} sticky /> : null}

      <RenameVersionDialog target={renameTarget} projectId={projectId} onClose={() => setRenameTarget(null)} />
      <SaveVersionDialog
        open={copyFrom != null}
        onOpenChange={(o) => !o && setCopyFrom(null)}
        projectId={projectId}
        fromVersion={copyFrom}
        onSaved={(created) => setViewingNumber(created.number)}
      />
    </div>
  );
}

/**
 * The lead card: which version is live and what that means. Its facts (lines, total, quote) are the live ROW's, so
 * they print there and not twice here.
 */
function LiveCard({ live }: { live: ProjectVersionSummary | null }) {
  if (!live) return null;
  return (
    <RecordCard tone="lead" aria-label="Live version" className="flex flex-col gap-1">
      <CardLabel>Live version</CardLabel>
      <CardHeadline>{versionHeading(live)}</CardHeadline>
      <CardDetail>
        v{live.number} is live — the warehouse, availability and invoices follow it. Every other version is a draft you can open, edit and make live.
      </CardDetail>
    </RecordCard>
  );
}

function TruncatedNote({ truncated }: { truncated: boolean }) {
  if (!truncated) return null;
  return <p className={cn("border-t border-line py-2.5 text-caption text-muted", CARD_PAD_X)}>Line, planned and money facts are shown for the newest versions only.</p>;
}

function VersionWord({ isLive, viewing }: { isLive: boolean; viewing: boolean }) {
  if (isLive) return <StatusWord status={{ label: "Live", intent: "success" }} className="text-caption" />;
  return viewing ? <StatusWord status={{ label: "Viewing", intent: "info" }} className="text-caption" /> : null;
}

function VersionRow({
  v,
  facts,
  viewing,
  onOpen,
  menu,
}: {
  v: ProjectVersionSummary;
  facts: VersionRowFacts | undefined;
  viewing: boolean;
  onOpen: () => void;
  menu: ReturnType<typeof buildVersionRowActions>;
}) {
  const factLine = versionFactLine(v, facts);
  const diffLine = versionDiffLine(facts?.diff ?? null);
  return (
    <li className={cn("flex min-h-16 items-center gap-2 py-2 md:min-h-[56px]", CARD_PAD_X)}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${versionTitle(v)}`}
        aria-current={viewing ? "true" : undefined}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[var(--r)] px-1 text-left hover:bg-elev/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
      >
        <span className="t-mono hidden w-24 shrink-0 text-muted md:block">{versionDate(v.createdAt)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className={cn("truncate text-ui-text text-ink", v.isLive && "font-semibold")}>{versionHeading(v)}</span>
            <VersionWord isLive={v.isLive} viewing={viewing} />
          </span>
          <span className="block truncate text-caption text-muted">
            <span className="md:hidden">{versionDate(v.createdAt)}{factLine ? " · " : ""}</span>
            {factLine}
          </span>
          {diffLine ? <span className="block truncate text-caption text-muted">{diffLine}</span> : null}
        </span>
        {/* Money facts exist for the newest few versions only; the rest print a dash, never a guess. */}
        <span className="t-mono shrink-0 text-ink">{facts ? formatCurrency(facts.total, undefined, { cents: false }) : "—"}</span>
      </button>
      <ActionMenu spec={menu} label={`v${v.number} actions`} />
    </li>
  );
}
