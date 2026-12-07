"use client";

/**
 * The small interactive pieces the Logistics rows hang in their cells (spec §8):
 * the service row's crew cell (role tag, avatar stack ringed by status, `3 of 4`,
 * `1 needed`, `3 to offer`) and the status WORD that is also a menu. Cells are
 * the one sanctioned way to put richer content into the one `LineRow` (desktop
 * only; the phone folds the same facts from `facts`).
 */
import { ChevronDown } from "lucide-react";

import { PersonAvatar } from "@/components/ui/avatar";
import { StatusWord } from "@/components/ui/status-word";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CREW_STATUSES } from "@/lib/row-actions/crew";
import { canCrewCall } from "../../../../convex/lib/crewCallTransitions";
import type { CrewCellModel } from "@/lib/logistics-model";
import type { StatusValue } from "@/lib/primitives/types";
import { getStatusIntent, intentStyles } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";

const MAX_AVATARS = 4;

/** Role tag, avatars ringed by status (4 then `+n`), the count, and the gaps in words. */
export function CrewCell({ model }: { model: CrewCellModel }) {
  const shown = model.people.slice(0, MAX_AVATARS);
  const extra = model.people.length - shown.length;
  return (
    <div className="flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap text-table-cell">
      {model.role && (
        <span
          className="min-w-0 shrink truncate rounded-[3px] border border-line px-1.5 text-caption font-medium text-ink-2"
          style={model.role.color ? { borderColor: model.role.color, color: model.role.color } : undefined}
        >
          {model.role.name}
        </span>
      )}
      {shown.length > 0 && (
        <span className="flex shrink-0 -space-x-1" aria-label="Crew on this service">
          {shown.map((p) => (
            <span
              key={p.id}
              title={`${p.name} · ${assignmentStatusLabels[p.status] ?? p.status}`}
              className={cn("rounded-full ring-2", intentStyles[getStatusIntent("assignment", p.status)].ring)}
            >
              <PersonAvatar name={p.name} src={p.image ?? undefined} className="size-6" />
            </span>
          ))}
          {extra > 0 && <span className="t-mono ml-2 self-center text-caption text-muted">+{extra}</span>}
        </span>
      )}
      <span className="t-mono shrink-0 text-ink-2">{model.count}</span>
      {model.needed > 0 && <span className="shrink-0 text-caption font-medium text-t-out">{model.needed} needed</span>}
      {model.toOffer > 0 && <span className="shrink-0 text-caption font-medium text-warn">{model.toOffer} to offer</span>}
    </div>
  );
}

interface StatusOption {
  key: string;
  label: string;
}

/**
 * A status as a dot-word that opens its own menu of the other statuses (the
 * mockup's pill menu). With no `onSelect` (the caller cannot edit it) it is the
 * plain word, never a disabled control.
 */
export function StatusMenu({
  status, options, onSelect, label, note,
}: {
  status: StatusValue;
  options: StatusOption[];
  onSelect?: (key: string) => void;
  label: string;
  /** A muted line at the top of the menu saying what picking does. */
  note?: string;
}) {
  if (!onSelect) return <StatusWord status={status} />;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          data-no-open
          className="inline-flex min-h-8 items-center gap-1 rounded-[var(--r)] px-1 outline-none hover:bg-elev focus-visible:ring-2 focus-visible:ring-red"
        >
          <StatusWord status={status} />
          <ChevronDown className="size-3 text-muted" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {note ? (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="max-w-56 text-caption font-normal text-muted">{note}</DropdownMenuLabel>
          </DropdownMenuGroup>
        ) : null}
        {options.map((o) => (
          <DropdownMenuItem key={o.key} onClick={() => onSelect(o.key)}>{o.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the crew status menu says it does: a hand-set status sends no mail (offers are their own verb). */
const CREW_STATUS_NOTE = "Sets the status. Nobody is emailed.";

/**
 * A crew call's status word as a menu of every other status the ONE verb table lets a
 * hand set reach (`canCrewCall(_, "set")`). Picking one calls `setStatusManyNative`
 * through the caller (an exact Undo in the toast); it never emails anyone.
 */
export function CrewStatusMenu({ status, name, onSelect }: { status: string; name: string; onSelect?: (status: string) => void }) {
  const value = { label: assignmentStatusLabels[status] ?? status, intent: getStatusIntent("assignment", status) };
  const options = canCrewCall(status, "set")
    ? CREW_STATUSES.filter((s) => s !== status).map((s) => ({ key: s, label: assignmentStatusLabels[s] ?? s }))
    : [];
  return (
    <StatusMenu status={value} options={options} onSelect={options.length ? onSelect : undefined} label={`${name} status`} note={CREW_STATUS_NOTE} />
  );
}

