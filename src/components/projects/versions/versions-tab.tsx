"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { ActionMenu } from "@/components/ui/action-menu";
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
 * The Versions tab (UX Phase 8, D19; spec §7b.4): a dated list in the
 * Discussion rendering, newest first. Each row is mono date · `v3 · Live` ·
 * name · `● Live` / `● Viewing`, one fact line (`44 lines · 36 planned · quote
 * sent`), one derived diff line vs the previous version, and the total on the
 * right. No cards. Clicking a row OPENS (views) that version; the row ⋯ holds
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
      <div role="status" aria-label="Loading versions" className="divide-y divide-line">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex min-h-16 items-center gap-3 py-2 md:min-h-[56px]">
            <Skeleton className="hidden h-4 w-24 md:block" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-64" />
            </div>
          </div>
        ))}
      </div>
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
      <div className="flex items-center justify-between pb-1">
        <h2 className="text-overline uppercase tracking-wide text-muted">
          Versions <span className="t-mono text-faint">{ordered.length}</span>
        </h2>
        <ActionMenu spec={tabMenu} label="Versions actions" />
      </div>
      <ul aria-label="Versions" className="divide-y divide-line">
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
      <VersionsNotes liveNumber={liveVersion?.number} truncated={!!factsRead?.truncated} />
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

function VersionsNotes({ liveNumber, truncated }: { liveNumber: number | undefined; truncated: boolean }) {
  return (
    <>
      {liveNumber !== undefined && (
        <p className="pt-3 text-caption text-muted">
          v{liveNumber} is live — the warehouse, availability and invoices follow it. Every other version is a draft you can open, edit and make live.
        </p>
      )}
      {truncated && <p className="pt-3 text-caption text-muted">Line, planned and money facts are shown for the newest versions only.</p>}
    </>
  );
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
    <li className="flex min-h-16 items-center gap-2 py-2 md:min-h-[56px]">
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
