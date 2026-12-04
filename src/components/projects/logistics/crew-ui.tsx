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
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusWord } from "@/components/ui/status-word";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CrewCellModel } from "@/lib/logistics-model";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { getStatusIntent, intentStyles } from "@/lib/status-colors";
import { assignmentStatusLabels } from "@/lib/status-labels";
import { cn } from "@/lib/utils";

const MAX_AVATARS = 4;

/** Role tag, avatars ringed by status (4 then `+n`), the count, and the gaps in words. */
export function CrewCell({ model }: { model: CrewCellModel }) {
  const shown = model.people.slice(0, MAX_AVATARS);
  const extra = model.people.length - shown.length;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-table-cell">
      {model.role && (
        <span
          className="rounded-[3px] border border-line px-1.5 text-caption font-medium text-ink-2"
          style={model.role.color ? { borderColor: model.role.color, color: model.role.color } : undefined}
        >
          {model.role.name}
        </span>
      )}
      {shown.length > 0 && (
        <span className="flex -space-x-1" aria-label="Crew on this service">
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
      <span className="t-mono text-ink-2">{model.count}</span>
      {model.needed > 0 && <span className="text-caption font-medium text-t-out">{model.needed} needed</span>}
      {model.toOffer > 0 && <span className="text-caption font-medium text-warn">{model.toOffer} to offer</span>}
    </div>
  );
}

export interface StatusOption {
  key: string;
  label: string;
}

/**
 * A status as a dot-word that opens its own menu of the other statuses (the
 * mockup's pill menu). With no `onSelect` (the caller cannot edit it) it is the
 * plain word, never a disabled control.
 */
export function StatusMenu({
  status, options, onSelect, label,
}: {
  status: StatusValue;
  options: StatusOption[];
  onSelect?: (key: string) => void;
  label: string;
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
        {options.map((o) => (
          <DropdownMenuItem key={o.key} onClick={() => onSelect(o.key)}>{o.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A crew call's status menu plus its ⋯, side by side in the status cell. */
export function StatusAndActions({
  status, options, onSelect, label, menu,
}: {
  status: StatusValue;
  options: StatusOption[];
  onSelect?: (key: string) => void;
  label: string;
  menu?: ActionMenuSpec;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <StatusMenu status={status} options={options} onSelect={onSelect} label={label} />
      {menu && <ActionMenu spec={menu} label={`${label} actions`} />}
    </span>
  );
}
