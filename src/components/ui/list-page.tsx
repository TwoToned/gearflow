"use client";

import * as React from "react";

import { BulkBar, PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import { LineRowList, type LeadColumn, type LineRowListSection } from "@/components/ui/line-row";
import {
  ListEmpty,
  emptySegmentOf,
  ListFooter,
  ListHead,
  ListSegments,
  ListSkeleton,
  ListToolbar,
  type HeadWords,
  type ListEmptyCopy,
  type ListFilterDef,
  PrimaryButton,
  type ListPrimary,
  type ListSecondary,
  type ListSegment,
  type ViewWord,
} from "@/components/ui/list-page-parts";
import { useColumnVisibility } from "@/hooks/use-column-visibility";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  clearFilters,
  hasActiveFilters,
  LIST_PAGE_SIZE,
  serializeListState,
  setFilter,
  toggleSort,
  withPatch,
  type ListUrlSpec,
  type ListUrlState,
} from "@/lib/list-url-state";
import type { ActionItem, ActionMenuSpec, BulkAction, FactColumn, LineRowData, ListSort } from "@/lib/primitives/types";
import { useRowSelection } from "@/lib/primitives/use-row-selection";

/**
 * `ListPage` (UX unification §9b): the one list-page shell. It owns the chrome
 * (title, segments, search, filter words, view words, footer, empty state, the
 * phone's sticky primary) and the URL state (D11: the URL is the state); rows
 * render through `LineRowList` (§13). The page supplies a config and the
 * already-queried rows; it does not own state of its own.
 *
 * Rows for ONE page come in via `rows`; on a phone the page accumulates them
 * (`Show 25 more`) instead of paging. `rows` need not be memoised.
 */

export interface ListPageProps {
  /** A module constant: it keys the URL-state memo. */
  spec: ListUrlSpec;
  title: string;
  /** Plural noun for the footer: "jobs". */
  noun: string;
  /** Singular noun for the bulk bar: "job". */
  bulkNoun: string;
  searchPlaceholder: string;
  segments: ListSegment[];
  filters: ListFilterDef[];
  /** Defaults to Table only; give 2+ to show view words. */
  views?: ViewWord[];
  columns: FactColumn[];
  /** Enables ⋯ › Columns for the `optional` columns; the opt-in is kept in localStorage `colVis[columnsKey]`. */
  columnsKey?: string;
  rows: LineRowData[];
  total: number;
  loading: boolean;
  itemHeader: string;
  itemSortKey?: string;
  leading?: (row: LineRowData) => React.ReactNode;
  /** Desktop: a real column before the Job/Item title (Jobs `#`, mono). */
  leadColumn?: LeadColumn;
  primary?: ListPrimary;
  /**
   * One line under the rows, above the pager, for a figure the list owns that is not a row count (the Finance hub's
   * `Total outstanding`, Timesheets' hours). Plain content: it is the surface's own derived text, never a second pager.
   */
  footer?: React.ReactNode;
  pageMenu?: ActionMenuSpec;
  /** Built from the selected ids (visible rows only). */
  bulk?: (ids: string[]) => BulkAction[];
  empty: ListEmptyCopy;
  /** A one-line note under the toolbar (e.g. a truncated derived segment). */
  notice?: string;
  /** Trailing toolbar slot: the saved-views menu. */
  toolbarExtra?: React.ReactNode;
  /** A non-table view (`board`): rendered instead of the table; chrome stays. */
  renderView?: (view: string) => React.ReactNode | null;
  /** Additive (UX Phase 15, Q-I2): page-level view words in the head, each its own route. */
  headWords?: HeadWords;
  /** Additive (UX Phase 13): a muted sub line under the title, and the phone's title switcher menu. */
  subline?: React.ReactNode;
  titleMenu?: ActionMenuSpec;
  /**
   * The mono count after the title; defaults to the `All` segment's count. `null` prints none: a page whose title names
   * something other than its rows (Timesheets sits under the `Crew` workspace title) must not count its rows after it.
   */
  count?: number | string | null;
  /** Per-segment empty sentences (`Nothing needs attention`), shown when no search or filter is active. */
  segmentEmpty?: Record<string, ListEmptyCopy>;
  /** A quiet button beside the primary (`Scan to find`); on a phone an icon button in the sticky bar. */
  secondary?: ListSecondary;
  /**
   * Table grouping (`Group ▾`): consecutive rows with the same `key` sit under one section head with a mono
   * count. The page sorts by the group key (the list never regroups client-side); omit for a flat table.
   */
  grouping?: { key: (row: LineRowData) => string; title: (key: string) => string };
  /**
   * A card view for one `view` word (Assets Grid): same chrome, same rows, selection and bulk; `card` draws one
   * row. The footer and empty states are the table's.
   */
  cardView?: { view: string; card: (row: LineRowData, select: { selected: boolean; toggle: (shift: boolean) => void }) => React.ReactNode };
}

const SEARCH_DEBOUNCE_MS = 200;

/** Local input value, written to the URL with `replace` after a pause, resynced on Back. */
function useDebouncedSearch(state: ListUrlState, setState: (s: ListUrlState, m: "push" | "replace") => void) {
  const [value, setValue] = React.useState(state.q);
  const latest = React.useRef({ state, setState });
  React.useEffect(() => {
    latest.current = { state, setState };
  });
  // Back/Forward changed `q` under us: adopt it (derive-during-render, not an effect).
  const [seenQ, setSeenQ] = React.useState(state.q);
  if (seenQ !== state.q) {
    setSeenQ(state.q);
    setValue(state.q);
  }
  React.useEffect(() => {
    if (value === latest.current.state.q) return;
    const t = setTimeout(() => {
      const { state: s, setState: set } = latest.current;
      set(withPatch(s, { q: value }), "replace");
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [value]);
  return [value, setValue] as const;
}

/** Everything that changes WHICH rows match (not which page), as one string. */
function queryKey(state: ListUrlState, spec: ListUrlSpec): string {
  const p = serializeListState({ ...state, page: 1, view: "" }, { ...spec, views: undefined });
  return p.toString();
}

/** Phone: rows from earlier pages stay on screen as the next page is appended. */
function useAccumulatedRows(rows: LineRowData[], resetKey: string, enabled: boolean) {
  const [prior, setPrior] = React.useState<{ key: string; rows: LineRowData[] }>({ key: "", rows: [] });
  const priorRows = enabled && prior.key === resetKey ? prior.rows : [];
  const seen = new Set(priorRows.map((r) => r.id));
  const combined = [...priorRows, ...rows.filter((r) => !seen.has(r.id))];
  const keep = () => setPrior({ key: resetKey, rows: combined });
  return { rows: combined, keep };
}

/** The phone's primary: fixed above the bottom nav, replaced by BulkBar while rows are selected. */
function StickyPrimary({ primary, secondary }: { primary: ListPrimary; secondary?: ListSecondary }) {
  // Same dock as BulkBar, so "above the nav" is defined once (the shell's 3.5rem tab row + safe area).
  const Icon = secondary?.icon;
  return (
    <PinnedAboveBottomNav>
      <div className="flex gap-2">
        {secondary && Icon && (
          <Button variant="line" className="w-11 shrink-0 px-0" aria-label={secondary.label} onClick={secondary.onSelect}>
            <Icon className="size-5" aria-hidden="true" />
          </Button>
        )}
        <PrimaryButton primary={primary} className="flex-1" />
      </div>
    </PinnedAboveBottomNav>
  );
}

/** Consecutive rows with one group key become one section (page-local: the page is sorted by the key). */
function groupSections(rows: LineRowData[], grouping: NonNullable<ListPageProps["grouping"]>): LineRowListSection[] {
  const out: LineRowListSection[] = [];
  for (const r of rows) {
    const key = grouping.key(r);
    const last = out.at(-1);
    if (last && last.section.id === `g:${key}`) last.rows.push(r);
    else out.push({ section: { id: `g:${key}`, title: grouping.title(key) }, rows: [r] });
  }
  return out.map((s) => ({ ...s, section: { ...s.section, count: s.rows.length } }));
}

function CardGrid({ rows, c, cardView }: { rows: LineRowData[]; c: Controller; cardView: NonNullable<ListPageProps["cardView"]> }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {rows.map((r) => (
        <React.Fragment key={r.id}>
          {cardView.card(r, { selected: c.selection.isSelected(r.id), toggle: (shift) => c.selection.toggle(r.id, { shift }) })}
        </React.Fragment>
      ))}
    </div>
  );
}

function useSortProps(state: ListUrlState, setState: (s: ListUrlState) => void) {
  const sort: ListSort = { key: state.sortBy, dir: state.sortOrder };
  const onSort = (key: string) => setState(toggleSort(state, key));
  return { sort, onSort };
}

/** State, accumulated rows and selection for one ListPage render. */
function useListController(props: ListPageProps) {
  const isMobile = useIsMobile();
  const { state, setState } = useListUrlState(props.spec);
  const [search, setSearch] = useDebouncedSearch(state, setState);
  const { sort, onSort } = useSortProps(state, setState);
  const resetKey = queryKey(state, props.spec);
  const { rows, keep } = useAccumulatedRows(props.rows, resetKey, isMobile);
  const ids = React.useMemo(() => rows.map((r) => r.id), [rows]);
  const selection = useRowSelection(ids);
  const clearSelection = selection.clear;
  React.useEffect(() => {
    clearSelection();
  }, [resetKey, clearSelection]);
  const showMore = (page: number) => {
    if (isMobile) keep();
    setState(withPatch(state, { page }), isMobile ? "replace" : "push");
  };
  const clear = () => setState(clearFilters(state));
  return { isMobile, state, setState, search, setSearch, sort, onSort, rows, ids, selection, showMore, clear };
}

type Controller = ReturnType<typeof useListController>;

/** The rows: the card view when its word is chosen, else the line-row list (sectioned under a Group on desktop). */
function RowsArea({ props, c }: { props: ListPageProps; c: Controller }) {
  const { rows } = c;
  if (rows.length === 0) return null;
  if (props.cardView && c.state.view === props.cardView.view) return <CardGrid rows={rows} c={c} cardView={props.cardView} />;
  const list = (
    <LineRowList
      {...(props.grouping && !c.isMobile ? { sections: groupSections(rows, props.grouping) } : { rows })}
      columns={props.columns}
      selection={c.selection}
      itemHeader={props.itemHeader}
      itemSortKey={props.itemSortKey}
      sort={c.sort}
      onSort={c.onSort}
      leading={props.leading}
      leadColumn={props.leadColumn}
    />
  );
  if (c.isMobile) return list;
  // Desktop: a table wider than the page (many opt-in columns, a narrow window) scrolls inside its own frame, so the
  // row ⋯ is never clipped off the right edge by the shell's `overflow-x-clip` main.
  return (
    <div data-slot="list-scroll" className="min-w-0 overflow-x-auto">
      {list}
    </div>
  );
}

function ListBody({ props, c }: { props: ListPageProps; c: Controller }) {
  const { rows } = c;
  return (
    <>
      {props.loading && rows.length === 0 && <ListSkeleton />}
      {!props.loading && rows.length === 0 && (
        <ListEmpty
          filtered={hasActiveFilters(c.state)}
          none={props.empty}
          onClear={c.clear}
          noun={props.noun}
          segmentCopy={props.segmentEmpty?.[c.state.seg]}
          emptySegment={emptySegmentOf(props.segments, c.state.seg, () => c.setState(withPatch(c.state, { seg: "all" })))}
        />
      )}
      <RowsArea props={props} c={c} />
      {props.footer && (
        <div data-slot="list-footer-line" className="flex flex-wrap items-center gap-x-4 border-t border-line py-2 text-caption text-muted">
          {props.footer}
        </div>
      )}
      <ListFooter
        total={props.total}
        page={c.state.page}
        pageSize={LIST_PAGE_SIZE}
        shown={rows.length}
        noun={props.noun}
        onPage={c.showMore}
      />
    </>
  );
}

/** The BulkBar while rows are selected; on a phone the sticky primary otherwise. */
function ListAction({ props, c }: { props: ListPageProps; c: Controller }) {
  const { selection, ids } = c;
  if (selection.count > 0 && props.bulk) {
    const selected = ids.filter((id) => selection.selected.has(id));
    return <BulkBar selection={selection} actions={props.bulk(selected)} noun={props.bulkNoun} />;
  }
  if (c.isMobile && props.primary && selection.count === 0) return <StickyPrimary primary={props.primary} secondary={props.secondary} />;
  return null;
}

/** The page ⋯ with ⋯ › Columns merged in (only when the list has optional columns). */
function withColumnsItem(menu: ActionMenuSpec | undefined, item: ActionItem | undefined): ActionMenuSpec | undefined {
  if (!item) return menu;
  return { items: [...(menu?.items ?? []), item] };
}

export function ListPage(props: ListPageProps) {
  const cols = useColumnVisibility(props.columnsKey, props.columns);
  const c = useListController({ ...props, columns: cols.columns });
  const { state, setState } = c;
  const view = props.renderView?.(state.view) ?? null;
  const allCount = props.segments.find((s) => s.key === "all")?.count;
  const headCount = props.count === null ? undefined : (props.count ?? allCount);
  return (
    <div className="flex flex-col gap-3">
      <ListHead
        title={props.title}
        primary={props.primary}
        pageMenu={withColumnsItem(props.pageMenu, cols.item)}
        headWords={props.headWords}
        subline={props.subline}
        titleMenu={props.titleMenu}
        count={headCount}
        secondary={props.secondary}
        views={props.views}
        view={state.view}
        onView={(v) => setState(withPatch(state, { view: v }))}
      />
      {props.segments.length > 0 && (
        <ListSegments segments={props.segments} value={state.seg} onChange={(seg) => setState(withPatch(state, { seg }))} />
      )}
      <ListToolbar
        search={c.search}
        onSearch={c.setSearch}
        placeholder={props.searchPlaceholder}
        filters={props.filters}
        chosen={state.filters}
        onFilter={(k, v) => setState(setFilter(state, k, v))}
        canClear={props.filters.length > 0 && hasActiveFilters(state)}
        onClear={c.clear}
        extra={props.toolbarExtra}
      />
      {props.notice && <p className="text-caption text-muted">{props.notice}</p>}
      {view ?? <ListBody props={{ ...props, columns: cols.columns }} c={c} />}
      <ListAction props={props} c={c} />
    </div>
  );
}
