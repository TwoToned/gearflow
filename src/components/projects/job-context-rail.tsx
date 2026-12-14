"use client";
// use-client: interactive — open-panel state, media query, readiness subscription (R-8.1.1)

import * as React from "react";
import { Activity, CalendarDays, CircleCheck, MapPin, Users } from "lucide-react";

import {
  ActivitySection,
  LocationSection,
  ScheduleSection,
  TeamSection,
  type ProjectContextRailProject,
} from "@/components/projects/project-context-rail";
import { ReadinessRow } from "@/components/projects/overview/readiness-section";
import { useReadinessFix } from "@/components/projects/use-readiness-fix";
import type { JobTabTarget } from "@/lib/job-tabs";
import { useProjectReadiness } from "@/hooks/use-project-readiness";
import { readinessVerdict } from "@/lib/job-readiness-verdict";
import { DESKTOP_MEDIA_QUERY } from "@/lib/breakpoints";
import { RAIL_LABELS, railPanelsFor, readinessDot, type RailPanel } from "@/lib/job-rail";
import type { ReadinessCheck, ReadinessFix } from "@/lib/project-readiness-checks";
import { cn, focusRing } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

const ICONS: Record<RailPanel, LucideIcon> = {
  readiness: CircleCheck,
  schedule: CalendarDays,
  location: MapPin,
  team: Users,
  activity: Activity,
};

const DESKTOP_QUERY = DESKTOP_MEDIA_QUERY;

/** `md` and up (a tablet included): the icon rail. On a phone there is no rail at all: Overview already says
 *  When · Where · Who and Recent, so stacking them again under every tab was the same facts twice and an
 *  unbounded activity feed at the bottom of each one. Defaults to desktop where `matchMedia` is absent (SSR, jsdom). */
function useIsDesktop(): boolean {
  return React.useSyncExternalStore(
    (notify) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
      const mql = window.matchMedia(DESKTOP_QUERY);
      mql.addEventListener("change", notify);
      return () => mql.removeEventListener("change", notify);
    },
    () => (typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY).matches : true),
    () => true,
  );
}

function ReadinessPanel({
  checks,
  status,
  onFix,
}: {
  checks: ReadinessCheck[] | null;
  status: string;
  onFix: (fix: ReadinessFix) => void;
}) {
  if (!checks) return <p className="text-ui-text text-muted">Checking readiness…</p>;
  // The Overview's own words (`readinessVerdict`); `unknown` sits with the things to sort, never with the clear.
  const verdict = readinessVerdict(checks, status);
  const failing = [...(verdict.leadCheck ? [verdict.leadCheck] : []), ...verdict.rows];
  return (
    <div className="space-y-2">
      <p className="text-ui-text font-semibold text-ink">{verdict.headline}</p>
      {verdict.lead && !verdict.leadCheck ? <p className="text-caption text-muted">{verdict.lead}</p> : null}
      {failing.length > 0 ? (
        <ul aria-label="Things to sort">
          {failing.map((c) => (
            <ReadinessRow key={c.id} check={c} onFix={onFix} />
          ))}
        </ul>
      ) : null}
      {verdict.clear.length > 0 ? (
        <p className="t-micro text-muted">
          {verdict.clear.length} {verdict.clear.length === 1 ? "check" : "checks"} clear · {verdict.clear.map((c) => c.title).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function DrawerBody({
  panel,
  projectId,
  orgId,
  project,
  checks,
  status,
  onFix,
}: {
  panel: RailPanel;
  projectId: string;
  orgId: string | undefined;
  project: ProjectContextRailProject;
  checks: ReadinessCheck[] | null;
  status: string;
  onFix: (fix: ReadinessFix) => void;
}) {
  switch (panel) {
    case "readiness":
      return <ReadinessPanel checks={checks} status={status} onFix={onFix} />;
    case "schedule":
      return <ScheduleSection project={project} />;
    case "location":
      return <LocationSection project={project} />;
    case "team":
      return <TeamSection projectId={projectId} project={project} />;
    case "activity":
      return orgId ? <ActivitySection projectId={projectId} orgId={orgId} /> : null;
  }
}

function RailButton({ panel, on, dot, onToggle }: { panel: RailPanel; on: boolean; dot: boolean; onToggle: () => void }) {
  const Icon = ICONS[panel];
  const label = RAIL_LABELS[panel];
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      aria-expanded={on}
      title={label}
      onClick={onToggle}
      className={cn(
        "relative inline-flex size-9 items-center justify-center rounded-[10px] text-muted hover:bg-elev hover:text-ink",
        on && "bg-elev text-ink",
        focusRing,
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {dot ? <span data-slot="rail-dot" className="absolute right-1.5 top-1.5 size-[7px] rounded-full bg-action-red" /> : null}
    </button>
  );
}

/**
 * The job's standing context beside every tab but Overview (prototype
 * `renderRail()`): on desktop a sticky icon rail (Readiness with a red dot when
 * a check fails · Schedule · Location · Team · Activity) and a 300px drawer that
 * opens beside it. The drawer is CLOSED by default, so the tab keeps the full
 * width; clicking the active icon closes it. The open panel is remembered per
 * tab in component state (never storage). From `md` (a tablet) up; on a phone it
 * renders nothing (Overview carries the same facts once).
 *
 * Readiness reads the SAME hook and verdict words the Overview uses, and every
 * row links to the tab that owns its fix (`onFix`, `useReadinessFix`).
 */
export function JobContextRail({
  projectId,
  orgId,
  project,
  status,
  activeTab,
  onOpenTab,
  onOpenDiscussion,
}: {
  projectId: string;
  orgId: string | undefined;
  project: ProjectContextRailProject;
  status: string;
  activeTab: string;
  onOpenTab: (tab: JobTabTarget) => void;
  onOpenDiscussion: () => void;
}) {
  const onFix = useReadinessFix(projectId, onOpenTab, onOpenDiscussion);
  const isDesktop = useIsDesktop();
  const [openByTab, setOpenByTab] = React.useState<Record<string, RailPanel | null>>({});
  const open = openByTab[activeTab] ?? null;
  const isTemplate = !!project.isTemplate;
  const { checks } = useProjectReadiness(projectId, orgId, isDesktop && !isTemplate, status);

  if (!isDesktop) return null;

  const toggle = (panel: RailPanel) => setOpenByTab((m) => ({ ...m, [activeTab]: m[activeTab] === panel ? null : panel }));
  return (
    <div className="sticky top-4 flex shrink-0 items-start gap-3 self-start">
      <nav aria-label="Job context" className="flex flex-col gap-1 rounded-[12px] border border-line bg-paper-2 p-1">
        {railPanelsFor(isTemplate).map((p) => (
          <RailButton key={p} panel={p} on={open === p} dot={p === "readiness" && readinessDot(checks)} onToggle={() => toggle(p)} />
        ))}
      </nav>
      {open ? (
        <section
          aria-label={RAIL_LABELS[open]}
          className="w-[300px] shrink-0 space-y-3 [&>div]:border-b-0 [&>div]:pb-0"
        >
          <DrawerBody panel={open} projectId={projectId} orgId={orgId} project={project} checks={checks} status={status} onFix={onFix} />
        </section>
      ) : null}
    </div>
  );
}
