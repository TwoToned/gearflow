"use client";

/**
 * The status WORD that is also a menu (spec §8), for a service and for a crew call. With no
 * `onSelect` the caller cannot change it, so it is the plain word, never a disabled control.
 */
import { ChevronDown } from "lucide-react";

import { StatusWord } from "@/components/ui/status-word";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CREW_STATUSES } from "@/lib/row-actions/crew";
import { canCrewCall } from "../../../../convex/lib/crewCallTransitions";
import type { StatusValue } from "@/lib/primitives/types";
import { getStatusIntent } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";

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
