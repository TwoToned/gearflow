"use client";

import { Search } from "lucide-react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import { packingFiltersActive, type PackingFilters, type PackingStatusFilter } from "@/lib/packing-tab";
import { cn, focusRing } from "@/lib/utils";

const STATUS_LABELS: Record<PackingStatusFilter, string> = {
  all: "Any status",
  planned: "Planned",
  packed: "Packed",
  unplanned: "Unplanned",
};

/**
 * A filter WORD (§7b.2): bare text that reads its own value (`Category ▾`, then
 * `Category: Lighting ▾` once set) and opens a menu, never a bordered input.
 */
function FilterWord({ label, value, items }: { label: string; value: string | null; items: ActionItem[] }) {
  return (
    <ActionMenu
      spec={{ items }}
      label={`${label} filter`}
      trigger={
        <button
          type="button"
          aria-label={label}
          className={cn("rounded-sm text-ui-text hover:text-ink [@media(pointer:coarse)]:min-h-11", value ? "font-medium text-ink" : "text-muted", focusRing)}
        >
          {value ? `${label}: ${value}` : label} ▾
        </button>
      }
    />
  );
}

/**
 * The Packing toolbar (§7b.2): a bare search, `Category ▾` and `Status ▾`
 * filter words that read their value, `Clear` and the tab ⋯. The tab's `+ Add
 * case` is the TAB ROW's primary (`PackingTabPrimary`, outline); the phone gets
 * the red sticky bar in the tab body, replaced by the bulk bar while anything is
 * ticked.
 */
export function PackingToolbar({
  filters,
  onFilters,
  categories,
  tabMenu,
}: {
  filters: PackingFilters;
  onFilters: (next: PackingFilters) => void;
  categories: readonly string[];
  /** Print all labels, Manifest, Select the unplanned, Show every line, Open the warehouse page. On a
   *  phone it is the same ⋯, opening as a 48 px bottom sheet, so none of these is lost there. */
  tabMenu: ActionMenuSpec;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-40 flex-1 md:max-w-64">
        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <Input
          type="search"
          value={filters.search}
          onChange={(e) => onFilters({ ...filters, search: e.target.value })}
          placeholder="Search lines"
          aria-label="Search lines"
          className="pl-8 text-base md:text-ui-text"
        />
      </div>

      <FilterWord
        label="Category"
        value={filters.category}
        items={[
          { key: "all", label: "All categories", group: "edit", onSelect: () => onFilters({ ...filters, category: null }) },
          ...categories.map((c) => ({ key: c, label: c, group: "edit" as const, onSelect: () => onFilters({ ...filters, category: c }) })),
        ]}
      />
      <FilterWord
        label="Status"
        value={filters.status === "all" ? null : STATUS_LABELS[filters.status]}
        items={(Object.keys(STATUS_LABELS) as PackingStatusFilter[]).map((k) => ({
          key: k,
          label: STATUS_LABELS[k],
          group: "edit" as const,
          onSelect: () => onFilters({ ...filters, status: k }),
        }))}
      />

      {packingFiltersActive(filters) && (
        <Button variant="ghost" size="sm" onClick={() => onFilters({ search: "", category: null, status: "all" })}>
          Clear
        </Button>
      )}

      <div className="ml-auto flex items-center gap-1">
        {tabMenu.items.length > 0 && <ActionMenu spec={tabMenu} label="Packing actions" />}
      </div>
    </div>
  );
}
