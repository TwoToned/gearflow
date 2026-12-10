"use client";
// use-client: interactive — Convex subscriptions + the PM editor toggle (R-8.1.1)

import * as React from "react";
import Link from "next/link";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { collapseRecent, type RecentSelf } from "@/lib/recent-activity";
import { useReadinessArgs } from "@/hooks/use-project-readiness";
import { useNavItems } from "@/hooks/use-nav-items";
import { useOpenJobEdit } from "@/hooks/use-open-job-edit";
import { api } from "../../../../convex/_generated/api";
import { ProjectManagersPanel } from "@/components/projects/project-managers-panel";
import { formatDate } from "@/lib/formatters";
import { timeAgo } from "@/lib/collaboration-colors";
import { rentalDatesLabel } from "@/lib/job-header";
import { projectScheduleRows, directionsHref, type ProjectContextProject } from "@/lib/project-context";
import { OverviewLabel, OverviewLine, OverviewLinks, OverviewTextButton, OverviewTextLink } from "./overview-parts";

/**
 * When · Where · Who, then Recent — the Overview's facts columns (spec §6b,
 * UX Phase 7; were the #1063 Schedule/Location/Team/Activity cards).
 *
 * Every other tab shows the same facts in the page sidebar
 * (`project-context-rail.tsx`); which schedule rows exist and whether there
 * are directions come from `@/lib/project-context`, shared with the rail, so
 * the two renderings can't disagree about the facts (R-3.1). `Edit dates` and
 * Where's `Edit` open the job edit sheet in place (`?edit=1`).
 */


function scheduleLine(project: ProjectContextProject): string | null {
  const rows = projectScheduleRows(project);
  if (rows.length === 0) return null;
  return rows.map((r) => `${r.label} ${formatDate(r.date ?? null)}${r.time ? ` ${r.time}` : ""}`).join(" · ");
}

export function OverviewWhen({ project, onOpenLogistics }: { project: ProjectContextProject; onOpenLogistics: () => void }) {
  const openEdit = useOpenJobEdit();
  const rental = rentalDatesLabel(project.rentalStartDate, project.rentalEndDate);
  const jobWindow = scheduleLine(project);
  return (
    <div className="min-w-0">
      <OverviewLabel>When</OverviewLabel>
      {rental ? (
        <OverviewLine>
          Rental <b className="font-semibold">{rental}</b>
        </OverviewLine>
      ) : (
        <OverviewLine muted>No rental dates set</OverviewLine>
      )}
      <OverviewLine muted>{jobWindow ?? "No job window — same as the rental dates"}</OverviewLine>
      <OverviewLinks>
        <OverviewTextButton onClick={openEdit}>Edit dates</OverviewTextButton>
        <OverviewTextButton onClick={onOpenLogistics}>Logistics ›</OverviewTextButton>
      </OverviewLinks>
    </div>
  );
}

export function OverviewWhere({ project }: { project: ProjectContextProject }) {
  const openEdit = useOpenJobEdit();
  const loc = project.location;
  const directions = directionsHref(project);
  return (
    <div className="min-w-0">
      <OverviewLabel>Where</OverviewLabel>
      {loc ? (
        <>
          <OverviewLine>
            <b className="font-semibold">{loc.name}</b>
          </OverviewLine>
          {loc.address || directions ? (
            <OverviewLine muted>
              {loc.address}
              {loc.address && directions ? " · " : null}
              {directions ? (
                <OverviewTextLink href={directions} target="_blank" rel="noopener noreferrer">
                  directions
                </OverviewTextLink>
              ) : null}
            </OverviewLine>
          ) : null}
          {project.accessNote ? <OverviewLine muted>{project.accessNote}</OverviewLine> : null}
        </>
      ) : (
        <OverviewLine muted>No location set</OverviewLine>
      )}
      <OverviewLinks>
        <OverviewTextButton onClick={openEdit}>Edit</OverviewTextButton>
      </OverviewLinks>
    </div>
  );
}

/** Crew count from the readiness read the page already holds (same args → one subscription). */
function useCrewCounts(projectId: string, orgId: string | undefined, enabled: boolean) {
  const readiness = useAuthedQuery(api.projectReadiness.forProject, useReadinessArgs(projectId, orgId, enabled));
  return readiness ? { total: readiness.crew.activeCount, unconfirmed: readiness.crew.unconfirmedCount } : null;
}

/** `Priya Shah · Hilton Sydney · 0412 345 678` on ONE line (mockup), the email muted beneath. */
function SiteContactLine({ project }: { project: ProjectContextProject }) {
  const { siteContactName: name, siteContactPhone: phone, siteContactEmail: email, client } = project;
  if (!name && !client) return <OverviewLine muted>No site contact</OverviewLine>;
  const parts: React.ReactNode[] = [];
  if (client) {
    parts.push(
      <Link key="client" href={`/clients/${client.id}`} className="hover:underline">
        {client.name}
      </Link>,
    );
  }
  if (phone) {
    parts.push(
      <a key="phone" className="tap-area font-mono tabular-nums hover:underline" href={`tel:${phone}`}>
        {phone}
      </a>,
    );
  }
  return (
    <>
      <OverviewLine>
        {name ? <b className="font-semibold">{name}</b> : <span className="text-muted">No site contact</span>}
        {parts.map((p, i) => (
          <span key={i} className="text-muted">
            {" "}· {p}
          </span>
        ))}
      </OverviewLine>
      {email ? (
        <OverviewLine muted className="truncate">
          <a className="tap-area hover:underline" href={`mailto:${email}`}>{email}</a>
        </OverviewLine>
      ) : null}
    </>
  );
}

function CrewLine({ crew, onOpenLogistics }: { crew: { total: number; unconfirmed: number } | null; onOpenLogistics: () => void }) {
  if (!crew) return null;
  const state = crew.total === 0 ? "none assigned" : crew.unconfirmed > 0 ? null : "all confirmed";
  return (
    <OverviewLine muted>
      Crew {crew.total}
      {state ? ` · ${state}` : null}
      {crew.unconfirmed > 0 ? <span className="text-warn"> · {crew.unconfirmed} unconfirmed</span> : null} ·{" "}
      <OverviewTextButton onClick={onOpenLogistics}>Logistics ›</OverviewTextButton>
    </OverviewLine>
  );
}

export function OverviewWho({
  projectId,
  orgId,
  project,
  onOpenLogistics,
}: {
  projectId: string;
  orgId: string | undefined;
  project: ProjectContextProject;
  onOpenLogistics: () => void;
}) {
  const [editingPms, setEditingPms] = React.useState(false);
  const openEdit = useOpenJobEdit();
  const crew = useCrewCounts(projectId, orgId, !project.isTemplate);
  const pms = (project.projectManagers ?? []).map((pm) => pm.user.name ?? pm.user.email);
  return (
    <div className="min-w-0">
      <OverviewLabel>Who</OverviewLabel>
      <SiteContactLine project={project} />
      {/* Worded like its neighbours (`No site contact`, `Crew 2 · all confirmed · Logistics ›`): never `PM none +`. */}
      <OverviewLine muted>
        {pms.length ? `PM ${pms.join(", ")}` : "No PM"} ·{" "}
        <OverviewTextButton aria-expanded={editingPms} onClick={() => setEditingPms((e) => !e)} aria-label="Edit job managers">
          {editingPms ? "Done" : pms.length ? "Change" : "Add"}
        </OverviewTextButton>
      </OverviewLine>
      {editingPms ? (
        <div className="mt-2 [&_>div:last-child]:border-b-0 [&_>div:last-child]:pb-0">
          <ProjectManagersPanel projectId={projectId} managers={project.projectManagers ?? []} />
        </div>
      ) : null}
      <CrewLine crew={crew} onOpenLogistics={onOpenLogistics} />
      <OverviewLine>
        <OverviewTextButton onClick={openEdit}>Edit</OverviewTextButton>
      </OverviewLine>
    </div>
  );
}

type LogRow = { id: string; userName?: string | null; summary?: string; createdAt: string | number };

/**
 * Recent: the AUDIT LOG (`activityLog.recentForProject`, bounded to four rows,
 * newest first) — not the sidebar's Activity, which is the collaboration feed.
 * `All activity ›` shows only when the user can open `/activity` (the NAV's own
 * gate, `useNavItems`), so it is never a dead link.
 */
export function OverviewRecent({
  projectId,
  orgId,
  self,
  onOpenDiscussion,
}: {
  projectId: string;
  orgId: string | undefined;
  /** The job's own number and name, so its lines say `the job` (`readableSummary`). */
  self?: RecentSelf;
  onOpenDiscussion?: () => void;
}) {
  // Read a few more than shown: consecutive identical rows collapse into one line (`collapseRecent`).
  const data = useAuthedQuery(api.activityLog.recentForProject, orgId ? { orgId, projectId, limit: 12 } : "skip");
  const canOpenActivity = !!useNavItems().byKey("activity");
  const items = collapseRecent((data?.items ?? []) as LogRow[], 4, self);
  const allHref = `/activity?entityType=project&entityId=${encodeURIComponent(projectId)}`;
  return (
    <div className="min-w-0">
      <OverviewLabel>Recent</OverviewLabel>
      {data === undefined ? (
        <OverviewLine muted>Loading activity…</OverviewLine>
      ) : items.length === 0 ? (
        <OverviewLine muted>Nothing has happened on this job yet.</OverviewLine>
      ) : (
        items.map(({ row: log, summary, times }) => (
          <OverviewLine key={log.id} muted>
            {log.userName ? <b className="font-semibold text-ink-2">{log.userName}</b> : null} {summary}{" "}
            <span className="text-faint">· {times > 1 ? `${times} times · ` : ""}{timeAgo(new Date(log.createdAt).getTime())}</span>
          </OverviewLine>
        ))
      )}
      <OverviewLinks>
        {canOpenActivity ? <OverviewTextLink href={allHref}>All activity ›</OverviewTextLink> : null}
        {onOpenDiscussion ? <OverviewTextButton onClick={onOpenDiscussion}>Discussion ›</OverviewTextButton> : null}
      </OverviewLinks>
    </div>
  );
}
