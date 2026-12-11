"use client";

/**
 * A service's crew, folded under its row in the day card (opened from the row's people cell, or
 * `Expand all`). Each call is one line: avatar, name with its tags (`preferred`, the advisory
 * `Booked: …` / `Pencilled: …` clash, `no email`), role · window · rate, the status word that is its
 * own menu (`CrewStatusMenu`, the ONE call-verb table, nobody emailed) and the call's ⋯ (`crewActions`:
 * edit, offer, message, preferred, remove). Under them: `+ Add crew` (`· n needed` when short), `Send n
 * offers` when calls wait on one, and `Request availability`. The rate is individual pay: present only
 * when the server sent it, never `$0`.
 */
import type { ReactNode } from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { PersonAvatar } from "@/components/ui/avatar";
import { crewShort, rateText, type LogisticsAssignment, type LogisticsService } from "@/lib/logistics-model";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { phaseLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";
import type { CrewAssignmentRow } from "./crew-view";
import { CrewStatusMenu } from "./crew-ui";
import type { Conflict } from "./use-logistics-data";

export interface CrewPanelDeps {
  crewById: ReadonlyMap<string, CrewAssignmentRow>;
  conflicts: Record<string, Conflict>;
  menuFor: (a: CrewAssignmentRow) => ActionMenuSpec | undefined;
  /** Absent = the caller cannot change a status: the word is plain. */
  onSetStatus?: (a: LogisticsAssignment, status: string) => void;
  /** Each link is absent for a caller who cannot edit crew. */
  onAddCrew?: (serviceId: string) => void;
  onSendOffers?: (ids: string[]) => void;
  onRequestAvailability?: () => void;
}

const nameOf = (a: LogisticsAssignment) => `${a.crewMember.firstName} ${a.crewMember.lastName}`;

/** `Bump in · 08:00 – 12:00`: the call's phase and its own times (from the project crew row). */
function windowText(row: CrewAssignmentRow | undefined): string {
  if (!row) return "";
  const times = [row.startTime, row.endTime].filter(Boolean).join(" – ");
  return [row.phase ? (phaseLabels[row.phase] ?? row.phase) : "", times].filter(Boolean).join(" · ");
}

function CallTags({ a, row, conflict }: { a: LogisticsAssignment; row?: CrewAssignmentRow; conflict?: Conflict }) {
  const noEmail = row && !row.crewMember.email;
  return (
    <>
      {a.preferred && <span className="text-caption text-muted">preferred</span>}
      {conflict && <span className={cn("text-caption font-medium", conflict.severity === "hard" ? "text-t-out" : "text-warn")}>{conflict.label}</span>}
      {noEmail && <span className="text-caption text-muted">no email</span>}
    </>
  );
}

function CallLine({ s, a, d }: { s: LogisticsService; a: LogisticsAssignment; d: CrewPanelDeps }) {
  const row = d.crewById.get(a.id);
  const facts = [row?.crewRole?.name ?? s.crewRole?.name, windowText(row), rateText(a)].filter(Boolean).join(" · ");
  const menu = row ? d.menuFor(row) : undefined;
  return (
    <li className="flex min-h-11 items-center gap-2.5 py-1">
      <PersonAvatar name={nameOf(a)} src={a.crewMember.image ?? undefined} className="size-7" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="truncate text-ui-text text-ink">{nameOf(a)}</span>
          <CallTags a={a} row={row} conflict={d.conflicts[a.id]} />
        </div>
        {facts && <div className="t-mono truncate text-caption text-muted">{facts}</div>}
      </div>
      <CrewStatusMenu status={a.status} name={nameOf(a)} onSelect={d.onSetStatus ? (st) => d.onSetStatus!(a, st) : undefined} />
      {menu && <ActionMenu spec={menu} label={`${nameOf(a)} actions`} />}
    </li>
  );
}

function PanelLink({ onClick, tone, children }: { onClick: () => void; tone?: "short"; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("inline-flex min-h-9 items-center text-caption font-medium hover:underline", tone === "short" ? "text-t-out" : "text-link")}
    >
      {children}
    </button>
  );
}

function CrewLinks({ s, d }: { s: LogisticsService; d: CrewPanelDeps }) {
  const short = crewShort(s);
  const pending = s.crewAssignments.filter((a) => a.status === "PENDING").map((a) => a.id);
  if (!d.onAddCrew && !d.onRequestAvailability) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      {d.onAddCrew && (
        <PanelLink onClick={() => d.onAddCrew!(s.id)} tone={short > 0 ? "short" : undefined}>
          {short > 0 ? `+ Add crew · ${short} needed` : "+ Add crew"}
        </PanelLink>
      )}
      {d.onSendOffers && pending.length > 0 && (
        <PanelLink onClick={() => d.onSendOffers!(pending)}>{`Send ${pending.length} offer${pending.length === 1 ? "" : "s"}`}</PanelLink>
      )}
      {d.onRequestAvailability && <PanelLink onClick={d.onRequestAvailability}>Request availability</PanelLink>}
    </div>
  );
}

/**
 * The folded detail of one service: an optional `detail` line first (the phone's where-line), the
 * service's own note, its calls, then the crew links. A caller who cannot edit crew sees plain words.
 */
export function CrewPanel({ s, d, detail, className }: { s: LogisticsService; d: CrewPanelDeps; detail?: ReactNode; className?: string }) {
  const note = s.notes?.trim();
  return (
    <div data-no-open className={cn("border-t border-line bg-paper-2/60", className)} aria-label={`${s.title} crew`} role="group">
      {detail}
      {note && <p className="py-1 text-caption text-ink-2">{note}</p>}
      {s.crewAssignments.length > 0 && (
        <ul>
          {s.crewAssignments.map((a) => <CallLine key={a.id} s={s} a={a} d={d} />)}
        </ul>
      )}
      <CrewLinks s={s} d={d} />
    </div>
  );
}
