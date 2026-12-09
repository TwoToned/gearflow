"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronDown, Search, X } from "lucide-react";

import { useFormatters } from "@/components/providers/format-provider";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { TabStrip } from "@/components/ui/tab-strip";
import { useIsMobile } from "@/hooks/use-mobile";
import { SCROLL_CLIP_FADE, useScrollClip } from "@/hooks/use-scroll-clip";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * The parts of `ListPage` (UX unification §9b): head, toolbar, filter word,
 * footer, empty state. Split so each stays a few branches; `ListPage` composes
 * them and owns the URL state and selection. Calm language: words, hairlines,
 * no filled pills; the one primary is a red `Button`.
 */

export interface ListSegment {
  key: string;
  label: string;
  /** Muted after the word; omit while loading. */
  count?: number;
  /** An exception word (`Needs you`, `Overdue`): prints red while its count is above 0 (spec 9b.2 #2). */
  alert?: boolean;
}

interface FilterOption {
  value: string;
  label: string;
}

export interface ListFilterDef {
  key: string;
  label: string;
  options: FilterOption[];
  /** One value at a time (Dates presets): choosing replaces, choosing it again clears. */
  single?: boolean;
  /** Name search inside the popover for long lists (clients, models). */
  search?: { value: string; onChange: (v: string) => void; placeholder: string };
}

export interface ListPrimary {
  label: string;
  /** What a click does. Absent when `menu` is given (the primary then opens the menu). */
  onSelect?: () => void;
  /**
   * A menu primary (`+ New ▾`): the one red button opens this menu instead of running a verb. Desktop is a
   * dropdown, phone the 48px bottom sheet (`ActionMenu`); items follow the same absent-not-disabled rule.
   */
  menu?: ActionMenuSpec;
}

/**
 * The one primary button, everywhere a `ListPrimary` shows (head, phone sticky bar, empty state): a plain red
 * button, or, with `menu`, the same button with a ▾ that opens the menu. A menu with no items renders nothing.
 */
export function PrimaryButton({ primary, size, className }: { primary: ListPrimary; size?: "sm"; className?: string }) {
  if (primary.menu) {
    if (primary.menu.items.length === 0) return null;
    return (
      <ActionMenu
        spec={primary.menu}
        label={primary.label}
        className={className ? "flex flex-1" : undefined}
        trigger={
          <Button size={size} className={className}>
            {primary.label}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </Button>
        }
      />
    );
  }
  return (
    <Button size={size} className={className} onClick={primary.onSelect}>
      {primary.label}
    </Button>
  );
}

/** A quiet button beside the primary (`Scan to find`): desktop only (a phone scans with the shell's Scan, which the page claims with `useScanTarget`). */
export interface ListSecondary {
  label: string;
  onSelect: () => void;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

// ─── Head ────────────────────────────────────────────────────────────────

/** One page-level view word in the head (`Planner  Timesheets`, §9h.2): a route, not a list param. */
interface HeadWord {
  key: string;
  label: string;
  href: string;
}

/** The head's view words and which one this page is. */
export interface HeadWords {
  words: HeadWord[];
  value: string;
}

/**
 * Page-level view words (Jobs' `Table  Board` position, §9h.2). Each word is a
 * link to its own route, so a deep link and Back keep working; the current one
 * is ink with an ink underline (`border-ink`). Desktop: in the head before ⋯ and the primary.
 * Phone: its own row under the title (44 px targets).
 */
function HeadWordLinks({ headWords }: { headWords: HeadWords }) {
  return (
    <nav aria-label="Views" className="flex items-center gap-4">
      {headWords.words.map((w) => {
        const on = w.key === headWords.value;
        return (
          <Link
            key={w.key}
            href={w.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center border-b-2 text-ui-text font-medium md:min-h-9",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red",
              on ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {w.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The muted mono count after a page title (`Jobs 38`): one look for every page head, the floor's included. */
export function HeadCount({ count }: { count: number | string }) {
  const { formatNumber } = useFormatters();
  return (
    <span className="ml-2 align-baseline font-sans text-ui-text font-normal tracking-normal tabular-nums text-muted t-mono" data-testid="head-count">
      {typeof count === "number" ? formatNumber(count) : count}
    </span>
  );
}

/** The title (`t-page-title`, the page h1 in every RVLT app); with a `switcher` (the phone's `People ▾`) it opens that menu as a bottom sheet. */
function HeadTitle({ title, switcher, count }: { title: string; switcher?: ActionMenuSpec; count?: number | string }) {
  const cnt = count === undefined ? null : <HeadCount count={count} />;
  if (!switcher || switcher.items.length === 0) {
    return (
      <h1 className="flex-1 t-page-title text-ink">
        {title}
        {cnt}
      </h1>
    );
  }
  return (
    <h1 className="flex-1 t-page-title text-ink">
      <ActionMenu
        spec={switcher}
        label={`Switch from ${title}`}
        trigger={
          <button type="button" className="inline-flex min-h-11 items-center gap-1 text-left">
            {title}
            <ChevronDown className="size-4 text-muted" aria-hidden="true" />
          </button>
        }
      />
      {cnt}
    </h1>
  );
}

/** The page ⋯ and, on desktop only, the one primary. */
function HeadActions({
  title,
  pageMenu,
  primary,
  secondary,
}: {
  title: string;
  pageMenu?: ActionMenuSpec;
  primary?: ListPrimary;
  secondary?: ListSecondary;
}) {
  return (
    <>
      {pageMenu && pageMenu.items.length > 0 && <ActionMenu spec={pageMenu} label={`${title} options`} />}
      {secondary && (
        <Button size="sm" variant="line" onClick={secondary.onSelect}>
          {secondary.label}
        </Button>
      )}
      {primary && <PrimaryButton primary={primary} size="sm" />}
    </>
  );
}

/** The head's `Table · Board · Grid` words, only when there are at least two and the page can switch. */
function viewWordsOf(views: ViewWord[] | undefined, view: string | undefined, onView: ((key: string) => void) | undefined) {
  if (!views || views.length < 2 || !onView) return null;
  return <ViewWords views={views} value={view ?? ""} onChange={onView} />;
}

export function ListHead({
  title,
  primary,
  pageMenu,
  headWords,
  subline,
  titleMenu,
  count,
  views,
  view,
  onView,
  secondary,
}: {
  title: string;
  primary?: ListPrimary;
  /** Desktop head: a quiet button before the primary. */
  secondary?: ListSecondary;
  pageMenu?: ActionMenuSpec;
  /** Additive (UX Phase 15, Q-I2): page-level view words, each its own route. */
  headWords?: HeadWords;
  /** Additive (UX Phase 13, §9f): the one muted fact about the whole set under the title. */
  subline?: React.ReactNode;
  /** Additive (UX Phase 13, C9): on a phone the title opens this (the People ▾ switcher); desktop keeps a plain title. */
  titleMenu?: ActionMenuSpec;
  /** The mono count printed after the title (`Jobs 38`). */
  count?: number | string;
  /** `Table · Board · Grid` live in the head, the active word underlined (spec 9b.2, S4). */
  views?: ViewWord[];
  view?: string;
  onView?: (key: string) => void;
}) {
  const isMobile = useIsMobile();
  const viewWords = viewWordsOf(views, view, onView);
  const words = (
    <>
      {headWords && <HeadWordLinks headWords={headWords} />}
      {viewWords}
    </>
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-center gap-2">
        <HeadTitle title={title} switcher={isMobile ? titleMenu : undefined} count={count} />
        {!isMobile && words}
        <HeadActions title={title} pageMenu={pageMenu} primary={isMobile ? undefined : primary} secondary={isMobile ? undefined : secondary} />
      </div>
      {subline && <p className="text-caption text-muted">{subline}</p>}
      {isMobile && words}
    </div>
  );
}

export function ListSegments({
  segments,
  value,
  onChange,
}: {
  segments: ListSegment[];
  value: string;
  onChange: (key: string) => void;
}) {
  return (
    <TabStrip
      aria-label="Segments"
      idPrefix="seg"
      value={value}
      onValueChange={onChange}
      items={segments.map((s) => ({ value: s.key, label: s.label, count: s.count, danger: s.alert }))}
    />
  );
}

// ─── Filter word ─────────────────────────────────────────────────────────

/** `Status` when idle; `Status: Booked` or `Status: 2 chosen` once something is picked. */
function filterWordLabel(def: ListFilterDef, chosen: string[]): string {
  if (chosen.length === 0) return def.label;
  if (chosen.length > 1) return `${def.label}: ${chosen.length} chosen`;
  const opt = def.options.find((o) => o.value === chosen[0]);
  return `${def.label}: ${opt?.label ?? chosen[0]}`;
}

function OptionRow({ option, checked, onToggle }: { option: FilterOption; checked: boolean; onToggle: () => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-1 text-ui-text text-ink hover:bg-paper-2">
      <Checkbox aria-label={option.label} checked={checked} onCheckedChange={onToggle} />
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
    </label>
  );
}

function FilterSearch({ search }: { search: NonNullable<ListFilterDef["search"]> }) {
  return (
    <Input
      aria-label={search.placeholder}
      placeholder={search.placeholder}
      value={search.value}
      onChange={(e) => search.onChange(e.target.value)}
      className="mb-2 h-9 text-base md:text-ui-text"
    />
  );
}

/**
 * One filter as a word that opens a multi-select (Radix Popover, never a Base UI
 * popup). Chosen values print in the word with a ✕ beside it that clears just
 * this filter.
 */
export function FilterWord({
  def,
  chosen,
  onChange,
}: {
  def: ListFilterDef;
  chosen: string[];
  onChange: (values: string[]) => void;
}) {
  const active = chosen.length > 0;
  const toggle = (value: string) => {
    if (def.single) return onChange(chosen.includes(value) ? [] : [value]);
    onChange(chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value]);
  };
  return (
    <span className="inline-flex shrink-0 items-center">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded text-ui-text hover:text-ink md:min-h-9",
              active ? "font-medium text-ink" : "text-ink-2",
            )}
          >
            {filterWordLabel(def, chosen)}
            <ChevronDown className="size-3.5 text-muted" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="max-h-80 w-64 overflow-y-auto p-2">
          {def.search && <FilterSearch search={def.search} />}
          {def.options.length === 0 && <p className="px-1 py-2 text-caption text-muted">No options</p>}
          {def.options.map((o) => (
            <OptionRow key={o.value} option={o} checked={chosen.includes(o.value)} onToggle={() => toggle(o.value)} />
          ))}
        </PopoverContent>
      </Popover>
      {active && (
        <button
          type="button"
          aria-label={`Clear ${def.label}`}
          onClick={() => onChange([])}
          className="grid size-11 place-items-center text-muted hover:text-ink md:size-9"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

// ─── Toolbar ─────────────────────────────────────────────────────────────

export interface ViewWord {
  key: string;
  label: string;
}

function ViewWords({ views, value, onChange }: { views: ViewWord[]; value: string; onChange: (key: string) => void }) {
  return (
    <span role="group" aria-label="View" className="inline-flex items-center gap-4">
      {views.map((v) => (
        <button
          key={v.key}
          type="button"
          aria-pressed={v.key === value}
          onClick={() => onChange(v.key)}
          className={cn(
            "inline-flex min-h-11 items-center border-b-2 text-ui-text font-medium md:min-h-9",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red",
            v.key === value ? "border-red text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {v.label}
        </button>
      ))}
    </span>
  );
}

export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filters,
  chosen,
  onFilter,
  canClear,
  onClear,
  extra,
}: {
  search: string;
  onSearch: (q: string) => void;
  placeholder: string;
  filters: ListFilterDef[];
  chosen: Record<string, string[]>;
  onFilter: (key: string, values: string[]) => void;
  canClear: boolean;
  onClear: () => void;
  /** Trailing slot: the saved-views menu. */
  extra?: React.ReactNode;
}) {
  // Phone: a word cut by the Views slot fades out instead of ending in a hard `Date|` edge (the strip scrolls).
  const [filtersEl, setFiltersEl] = React.useState<HTMLDivElement | null>(null);
  const clipped = useScrollClip(filtersEl, "x");
  return (
    <div data-slot="list-toolbar" className="flex flex-col gap-1 md:flex-row md:items-center md:gap-3">
      <div className="relative md:w-72 md:shrink-0">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <Input
          type="search"
          aria-label="Search"
          placeholder={placeholder}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="h-11 pl-9 text-base md:h-9 md:text-ui-text"
        />
      </div>
      {/* Phone: the filter words and Views share one line (the words scroll, Views stays at the end); desktop drops this
          wrapper (`md:contents`) so search, words and Views are one row. */}
      <div data-slot="list-filter-row" className="flex min-w-0 items-center gap-2 md:contents">
        {/* Filter words: a scrolled strip on a phone (no scrollbar track), a wrapping row on desktop. Never `overflow-visible`
            without wrap: the words would slide under the trailing Views slot. */}
        <div
          ref={setFiltersEl}
          data-slot="list-filters"
          data-clipped={clipped ? "true" : undefined}
          className={cn(
            "no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto md:flex-wrap md:overflow-visible",
            clipped && cn(SCROLL_CLIP_FADE.x, "md:[mask-image:none]"),
          )}
        >
          {filters.map((f) => (
            <FilterWord key={f.key} def={f} chosen={chosen[f.key] ?? []} onChange={(v) => onFilter(f.key, v)} />
          ))}
          {canClear && (
            <button type="button" onClick={onClear} className="min-h-11 shrink-0 text-ui-text text-muted hover:text-ink md:min-h-9">
              Clear filters
            </button>
          )}
        </div>
        <div data-slot="list-toolbar-extra" className="flex shrink-0 items-center gap-3 md:self-start">
          {extra}
        </div>
      </div>
    </div>
  );
}

// ─── Footer ──────────────────────────────────────────────────────────────

function pageRange(total: number, page: number, pageSize: number): { from: number; to: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  return { from, to: Math.min(total, page * pageSize), pages };
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        className="grid size-9 place-items-center text-muted hover:text-ink disabled:opacity-40"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
      </button>
      <span className="t-mono tabular-nums text-ink-2">
        {page} / {pages}
      </span>
      <button
        type="button"
        aria-label="Next page"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        className="grid size-9 place-items-center text-muted hover:text-ink disabled:opacity-40"
      >
        <ChevronRight className="size-4" aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * Desktop: `38 jobs · 1–25 ‹ 1 / 2 ›` (one page: `3 jobs`, no range). Phone: `Show 25 more · 13 left`
 * (the last batch: `Show 13 more`), then `38 jobs` (the page accumulates rows; no pager).
 */
export function ListFooter({
  total,
  page,
  pageSize,
  shown,
  noun,
  onPage,
}: {
  total: number;
  page: number;
  pageSize: number;
  /** Phone: rows currently on screen (accumulated). */
  shown: number;
  /** Plural noun: "jobs". */
  noun: string;
  onPage: (p: number) => void;
}) {
  const isMobile = useIsMobile();
  const { from, to, pages } = pageRange(total, page, pageSize);
  if (total === 0) return null;
  const word = total === 1 ? noun.replace(/s$/, "") : noun;
  if (isMobile) {
    const more = Math.min(pageSize, total - shown);
    return (
      <div className="flex flex-col items-stretch py-3 text-caption text-muted">
        {more > 0 ? (
          <button
            type="button"
            onClick={() => onPage(page + 1)}
            className="min-h-12 w-full border-t border-line text-ui-text font-medium text-blue hover:bg-paper-2"
          >
            Show {more} more{total - shown - more > 0 ? ` · ${total - shown - more} left` : ""}
          </button>
        ) : (
          <span className="text-center">
            {total} {word}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between border-t border-line py-2 text-caption text-muted">
      <span>
        {/* The range only says something once there is a second page: `3 records`, never `3 records · 1–3`. */}
        {total} {word}
        {pages > 1 && ` · ${from}–${to}`}
      </span>
      {pages > 1 && <Pager page={page} pages={pages} onPage={onPage} />}
    </div>
  );
}

// ─── Empty and loading ───────────────────────────────────────────────────

export interface ListEmptyCopy {
  title: string;
  description?: string;
  /** The next action when nothing exists yet. */
  action?: ListPrimary;
}

/** The segment a list is on when it is empty but All is not (see `emptySegmentOf`). */
interface EmptySegment {
  label: string;
  onShowAll: () => void;
}

/**
 * The current segment when it holds nothing while All has rows: a non-All segment with a known zero
 * count, and an All count above zero. `undefined` otherwise (All itself, counts still loading, a list
 * with no All), so the first-run copy only ever shows when there is truly nothing.
 */
export function emptySegmentOf(segments: ListSegment[], seg: string, onShowAll: () => void): EmptySegment | undefined {
  const current = segments.find((s) => s.key === seg);
  const all = segments.find((s) => s.key === "all");
  if (!current || current.key === "all" || current.count !== 0 || !all?.count) return undefined;
  return { label: current.label, onShowAll };
}

/** "None yet" says what to do next; "nothing matches" offers Clear filters. */
export function ListEmpty({
  filtered,
  none,
  onClear,
  noun,
  segmentCopy,
  emptySegment,
}: {
  filtered: boolean;
  none: ListEmptyCopy;
  onClear: () => void;
  /** Plural noun: `No jobs match that`. */
  noun?: string;
  /** A segment with its own empty sentence (`Nothing needs attention`); used when no search or filter is active. */
  segmentCopy?: ListEmptyCopy;
  /** An empty segment (not All) while All has rows: `Nothing in Expired` + `Show all quotes`, never the first-run copy. */
  emptySegment?: EmptySegment;
}) {
  if (segmentCopy && !filtered) {
    return <EmptyState title={segmentCopy.title} description={segmentCopy.description} />;
  }
  if (emptySegment && !filtered) {
    return (
      <EmptyState
        title={`Nothing in ${emptySegment.label}`}
        action={
          <Button variant="line" size="sm" onClick={emptySegment.onShowAll}>
            {noun ? `Show all ${noun}` : "Show all"}
          </Button>
        }
      />
    );
  }
  if (filtered) {
    return (
      <EmptyState
        title={noun ? `No ${noun} match that` : "Nothing matches"}
        description="Loosen a filter or clear them."
        action={
          <Button variant="line" size="sm" onClick={onClear}>
            Clear filters
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      title={none.title}
      description={none.description}
      action={
        none.action ? <PrimaryButton primary={none.action} size="sm" /> : undefined
      }
    />
  );
}

export function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}
