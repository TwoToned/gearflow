"use client";

import * as React from "react";
import { Check, ChevronDown, MoreHorizontal, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { EquipmentView } from "@/hooks/use-equipment-client-view";
import {
  EQUIPMENT_FILTERS,
  EQUIPMENT_FILTER_LABELS,
  equipmentFilterButtonLabel,
  type EquipmentFilter,
  type EquipmentFilterState,
} from "@/lib/equipment-filter";
import { cn } from "@/lib/utils";
import { EquipmentViewWords } from "./equipment-client-view";

/**
 * The Equipment tab's toolbar (spec §7, prototype `.toolbar`): the view words on
 * the left; on the right `Find a line`, `Filter ▾`, the list ⋯ and the primary
 * `+ Add` (a slot: `EquipmentAdd` owns its popover). Find and Filter are the URL's
 * (`useEquipmentFilter`); the Client view is read-only so it keeps only the words.
 */

export interface EquipmentListMenuProps {
  /** `New group` / `New category`: structural, absent on a non-live version. */
  onNewGroup?: () => void;
  onNewCategory?: () => void;
  /** Sync verbs need the reorder permission. */
  onSyncAccessories?: () => void;
  onSyncKits?: () => void;
  syncingAccessories?: boolean;
  syncingKits?: boolean;
  showCost: boolean;
  onToggleCost: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}

export function EquipmentToolbar({
  view,
  onViewChange,
  filter,
  onQuery,
  onFilter,
  menu,
  add,
}: {
  view: EquipmentView;
  onViewChange: (v: EquipmentView) => void;
  filter: EquipmentFilterState;
  onQuery: (q: string) => void;
  onFilter: (f: EquipmentFilter) => void;
  menu: EquipmentListMenuProps;
  add: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <EquipmentViewWords value={view} onChange={onViewChange} />
      <div className="flex-1" />
      {view === "list" && (
        <>
          <FindBox value={filter.q} onChange={onQuery} />
          <FilterMenu value={filter.filter} onChange={onFilter} />
          <ListMenu {...menu} />
          {add}
        </>
      )}
    </div>
  );
}

function FindBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  return (
    <label className="flex h-11 w-full items-center gap-2 rounded-[var(--r)] border border-line-2 bg-card px-3 text-muted sm:w-52 md:h-8">
      <Search className="size-3.5 shrink-0" aria-hidden="true" />
      <input
        type="search"
        value={value}
        placeholder="Find a line"
        aria-label="Find a line"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        // 16 px below `md` (every phone layout, iPad portrait included) so iOS does not zoom on focus.
        className="min-w-0 flex-1 bg-transparent text-reading-body text-ink placeholder:text-muted focus:outline-none md:text-ui-text"
      />
      {value ? (
        <button type="button" aria-label="Clear find" onClick={() => onChange("")} className="shrink-0 text-muted hover:text-ink">
          <X className="size-3.5" />
        </button>
      ) : null}
    </label>
  );
}

function FilterMenu({ value, onChange }: { value: EquipmentFilter; onChange: (f: EquipmentFilter) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="line" size="sm" aria-label={`Filter: ${EQUIPMENT_FILTER_LABELS[value]}`} className={cn(value !== "all" && "border-ink")}>
          {equipmentFilterButtonLabel(value)}
          <ChevronDown className="size-3" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {EQUIPMENT_FILTERS.map((f) => (
          <DropdownMenuItem key={f} onSelect={() => onChange(f)} className="gap-2">
            <span className="flex size-4 items-center justify-center">{value === f ? <Check className="size-3.5" aria-hidden="true" /> : null}</span>
            {EQUIPMENT_FILTER_LABELS[f]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ListMenu(p: EquipmentListMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="More equipment actions">
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {p.onNewGroup && <DropdownMenuItem onClick={p.onNewGroup}>New group</DropdownMenuItem>}
        {p.onNewCategory && <DropdownMenuItem onClick={p.onNewCategory}>New category</DropdownMenuItem>}
        {p.onSyncAccessories && (
          <DropdownMenuItem disabled={p.syncingAccessories} onClick={p.onSyncAccessories}>
            {p.syncingAccessories ? "Syncing accessories…" : "Sync accessories from the catalog"}
          </DropdownMenuItem>
        )}
        {p.onSyncKits && (
          <DropdownMenuItem disabled={p.syncingKits} onClick={p.onSyncKits}>
            {p.syncingKits ? "Syncing kits…" : "Sync kits from the catalog"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={p.onExpandAll}>Expand all</DropdownMenuItem>
        <DropdownMenuItem onClick={p.onCollapseAll}>Collapse all</DropdownMenuItem>
        <DropdownMenuItem onClick={p.onToggleCost}>{p.showCost ? "Hide cost & margin" : "Show cost & margin"}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
