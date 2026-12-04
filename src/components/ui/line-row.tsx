"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { StateGlyphs } from "@/components/ui/state-glyph";
import { StatusWord } from "@/components/ui/status-word";
import { useIsMobile } from "@/hooks/use-mobile";
import { factText, splitPhoneFacts } from "@/lib/primitives/facts";
import type { Fact, FactColumn, LineRowData, LineRowSectionData, ListSort, RowChip, RowFlag, RowSelection } from "@/lib/primitives/types";
import { intentStyles } from "@/lib/status-colors";
import { cn } from "@/lib/utils";

/**
 * The one row (UX unification §5.1). Desktop: a `<tr>`; the parent picks the
 * fact columns. Phone: a 60-64 px card with facts folded into the subtitle,
 * the first qty/money fact on the right, a 22 px checkbox and an always-visible
 * 40 px ⋯ (D39). One level of 44 px children with no actions. Whole row opens;
 * calm language: hairlines, no card chrome, flags as dot-words, tags muted.
 *
 * Render rows inside `<LineRowList>`, which supplies the table (desktop) or
 * the list (phone) and the select-page header.
 */

const INTERACTIVE = "button, a, input, [role='checkbox'], [role='menu'], [data-no-open]";

/** Wraps a row's main element (the `<tr>` / the phone card) so a caller can attach behaviour (e.g. a sortable ref). Generic: no library in the primitive. */
export type WrapRow = (row: LineRowData, rowEl: React.ReactElement) => React.ReactElement;

/**
 * A real desktop column BEFORE the title (a job's mono `#`, Logistics' When): own header and cell, sortable like
 * any column. Phone ignores it (the phone card folds the same fact into its sub-line).
 */
export interface LeadColumn {
  header: string;
  /** The cell body for a row; return null for a row with nothing there. */
  cell: (row: LineRowData) => React.ReactNode;
  className?: string;
  sortKey?: string;
}

/**
 * Row expansion, controlled or defaulted. `open` set = the caller owns it (Expand all / Collapse all): a toggle
 * calls `onChange`. Without it each row owns its state, starting at `defaultOpen`.
 */
export interface RowExpansion {
  open?: ReadonlySet<string>;
  onChange?: (id: string, open: boolean) => void;
  defaultOpen?: boolean;
}

/** `[expanded, set]` for one row under the list's `RowExpansion`. */
function useRowExpansion(id: string, expansion: RowExpansion | undefined): [boolean, (next: boolean) => void] {
  const [own, setOwn] = React.useState(expansion?.defaultOpen ?? false);
  const controlled = expansion?.open !== undefined;
  const expanded = controlled ? expansion.open!.has(id) : own;
  const set = (next: boolean) => {
    if (!controlled) setOwn(next);
    expansion?.onChange?.(id, next);
  };
  return [expanded, set];
}

interface RowProps {
  row: LineRowData;
  columns: FactColumn[];
  selection?: RowSelection;
  wrapRow?: WrapRow;
  /** Desktop only: wraps an expanded CHILD row (accessory) the same way, for a surface that drags them. */
  wrapChild?: WrapRow;
  /** Desktop only: rendered in the select cell, before the checkbox. */
  dragHandle?: (row: LineRowData) => React.ReactNode;
  leading?: (row: LineRowData) => React.ReactNode;
  leadColumn?: LeadColumn;
  expansion?: RowExpansion;
}

function FlagWord({ flag }: { flag: RowFlag }) {
  const styles = intentStyles[flag.tone];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-caption font-medium", styles.text)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", styles.dot)} />
      {flag.label}
    </span>
  );
}

function Tags({ tags, hidden }: { tags?: string[]; hidden?: boolean }) {
  if (hidden || !tags?.length) return null;
  return <span className="t-mono text-muted">· {tags.join(" · ")}</span>;
}

/** An action row's one quiet text button (`+ Add to Foh rig`). */
function LinkButton({ link, className }: { link: NonNullable<LineRowData["link"]>; className?: string }) {
  return (
    <button
      type="button"
      onClick={link.onSelect}
      className={cn("min-h-8 rounded-sm px-1 text-caption font-medium text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      {link.label}
    </button>
  );
}

/** The `tag` column: mono tags, then the case(s) muted. */
function TagsCell({ cell }: { cell: NonNullable<LineRowData["tagsCell"]> }) {
  return (
    <span className="t-mono text-muted">
      {cell.tags}
      {cell.cases && <span> · {cell.cases}</span>}
    </span>
  );
}

/** A list with a `tag` column prints tags there, not after the title. */
const hasTagColumn = (columns: FactColumn[]) => columns.some((c) => c.id === "tag");

/** Chips under an expanded row (e.g. a serialised line's units), tinted by intent. */
function ChipList({ chips }: { chips: RowChip[] }) {
  return (
    <div className="flex flex-wrap gap-1.5" data-row-chips>
      {chips.map((c) => {
        const styles = intentStyles[c.intent];
        return (
          <span key={c.id} className="inline-flex items-center">
            <button
              type="button"
              disabled={!c.onSelect}
              title={c.title}
              onClick={() => void c.onSelect?.()}
              className={cn("t-mono inline-flex min-h-7 items-center gap-1 rounded-[var(--r)] px-2 text-caption font-medium", styles.pill, c.onSelect && "hover:brightness-110")}
            >
              {c.label}
              {c.note && <span className="opacity-75">· {c.note}</span>}
              {c.glyph && <span aria-hidden="true">{c.glyph}</span>}
            </button>
            {c.menu && <ActionMenu spec={c.menu} label={`${c.label} actions`} />}
          </span>
        );
      })}
    </div>
  );
}

/** The expanded chips: a full-width `<tr>` on desktop (`span` given), a block on phone. */
function ChipRow({ chips, span }: { chips?: RowChip[]; span?: number }) {
  if (!chips?.length) return null;
  if (!span) return <div className="bg-paper-2/40 py-1.5 pl-4 pr-3"><ChipList chips={chips} /></div>;
  return (
    <tr data-chip-row className="bg-paper-2/40">
      <td />
      <td colSpan={span} className="py-1.5 pl-8 pr-3"><ChipList chips={chips} /></td>
    </tr>
  );
}

/** A row expands when it has child rows or chips. */
const hasExpansion = (row: LineRowData) => !!(row.children?.length || row.chips?.length);

function Title({ row, linkRef }: { row: LineRowData; linkRef: React.Ref<HTMLAnchorElement> }) {
  const cls = "min-w-0 truncate text-ui-text font-medium text-ink";
  if (row.titleNode) return <span className="min-w-0 flex-1">{row.titleNode}</span>;
  return row.href ? (
    <Link ref={linkRef} href={row.href} className={cn(cls, "outline-none focus-visible:underline")}>
      {row.title}
    </Link>
  ) : (
    <span className={cls}>{row.title}</span>
  );
}

/** Opens the row when the click lands on the row itself, not a control inside it. */
function useWholeRowOpen(row: LineRowData) {
  const linkRef = React.useRef<HTMLAnchorElement>(null);
  const open = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (row.onOpen) row.onOpen();
    else linkRef.current?.click();
  };
  return { linkRef, open, openable: !!(row.onOpen || row.href) };
}

function SelectBox({ row, selection, size }: { row: LineRowData; selection: RowSelection; size: "sm" | "lg" }) {
  return (
    <Checkbox
      aria-label={`Select ${row.title}`}
      checked={selection.isSelected(row.id)}
      // Radix fires onCheckedChange without the event, so read shift from the click.
      onClick={(e) => {
        e.preventDefault();
        selection.toggle(row.id, { shift: e.shiftKey });
      }}
      className={size === "lg" ? "[&>span]:size-[22px]" : undefined}
    />
  );
}

function ExpandToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-label={open ? "Collapse" : "Expand"}
      aria-expanded={open}
      onClick={onToggle}
      className="grid size-6 shrink-0 place-items-center text-muted hover:text-ink"
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}

/** A column's cell: the caller's override, else the status word, else the typed fact. */
function Cell({ row, id }: { row: LineRowData; id: string }) {
  if (row.cells?.[id] != null) return <>{row.cells[id]}</>;
  if (id === "tag" && row.tagsCell) return <TagsCell cell={row.tagsCell} />;
  if (id === "status" && row.statusFlags?.length) {
    return <span className="inline-flex flex-wrap items-center gap-x-2">{row.statusFlags.map((f) => <FlagWord key={f.label} flag={f} />)}</span>;
  }
  if (id === "status" && row.status) return <StatusWord status={row.status} />;
  return <FactBody fact={row.facts[id]} />;
}

function FactBody({ fact }: { fact?: Fact }) {
  if (!fact) return null;
  const right = fact.kind === "qty" || fact.kind === "money";
  const warn = fact.kind === "availability" && fact.state === "short";
  return (
    <span className={cn("text-table-cell", right && "font-mono tabular-nums", warn ? "text-t-out" : "text-ink-2")}>
      {factText(fact)}
    </span>
  );
}

/** `primary` is sanctioned for accessory rows only (§9.5); ignored (dev warning) elsewhere. */
function allowedPrimary(row: LineRowData): LineRowData["primary"] {
  if (!row.primary) return undefined;
  if (row.kind === "accessory") return row.primary;
  if (process.env.NODE_ENV !== "production") {
    // eslint-disable-next-line no-console -- dev-only guard for a rejected pattern
    console.warn(`LineRow: ignoring \`primary\` on a "${row.kind}" row; it is only for accessory rows (playbook §10).`);
  }
  return undefined;
}

/** A child has no actions unless it is an accessory or opts in with `actioned` (Logistics crew: its own checkbox and ⋯) (its quiet text button and ⋯). */
function ChildActions({ child }: { child: LineRowData }) {
  const primary = allowedPrimary(child); // also warns on a misplaced `primary`
  if (child.kind !== "accessory" && !child.actioned) return null;
  return (
    <span className="inline-flex items-center justify-end gap-1">
      {primary && (
        <button type="button" onClick={() => void primary.onSelect()} className="min-h-11 px-2 text-caption font-medium text-ink-2 hover:text-ink">
          {primary.label}
        </button>
      )}
      {child.menu && <ActionMenu spec={child.menu} label={`${child.title} actions`} />}
    </span>
  );
}

/** A child row is ticked on its own when it is an accessory or `actioned` (unless `selectable: false`), or an `actioned` child (a Logistics crew call). */
const isSelectableChild = (c: LineRowData) => (c.kind === "accessory" || c.actioned === true) && c.selectable !== false;

/** A child row's title cell: lead, title (or node), flags, tags, extras, then the sub-line. */
function ChildTitleCell({ child, columns }: { child: LineRowData; columns: FactColumn[] }) {
  return (
    <td className="pl-8 text-table-cell text-ink-2">
      <span className="inline-flex min-w-0 items-center gap-2">
        {child.lead}
        <span className={cn("font-medium", child.struck && "text-muted line-through")}>{child.titleNode ?? child.title}</span>
        {child.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
        <Tags tags={child.tags} hidden={hasTagColumn(columns)} />
        {child.titleExtras}
      </span>
      {child.subtitle && <div className="truncate text-caption text-muted">{child.subtitle}</div>}
    </td>
  );
}

function ChildLinkRow({ child, span }: { child: LineRowData & { link: NonNullable<LineRowData["link"]> }; span: number }) {
  return (
    <tr data-child-row data-link-row className="h-9 bg-paper-2/40">
      <td />
      <td colSpan={span - 1} className="pl-8"><LinkButton link={child.link} /></td>
    </tr>
  );
}

function ChildDesktop({ child, columns, span, selection, wrapChild, leadColumn }: { child: LineRowData; columns: FactColumn[]; span: number; selection?: RowSelection; wrapChild?: WrapRow; leadColumn?: LeadColumn }) {
  if (child.link) return <ChildLinkRow child={child as LineRowData & { link: NonNullable<LineRowData["link"]> }} span={span + (leadColumn ? 1 : 0)} />;
  const tr = (
    <tr data-child-row data-row-id={wrapChild ? child.id : undefined} className="h-11 bg-paper-2/40">
      <td className="pl-2">{selection && isSelectableChild(child) && <SelectBox row={child} selection={selection} size="sm" />}</td>
      {leadColumn && <td className={cn("px-2", leadColumn.className)}>{leadColumn.cell(child)}</td>}
      <ChildTitleCell child={child} columns={columns} />
      {columns.map((c) => (
        <td key={c.id} className={cn("px-2", c.align === "end" && "text-right")}>
          <Cell row={child} id={c.id} />
        </td>
      ))}
      <td colSpan={Math.max(span - columns.length - 2, 1)} className="px-1 text-right">
        <ChildActions child={child} />
      </td>
    </tr>
  );
  return applyWrap(wrapChild, child, tr);
}

function applyWrap(wrap: WrapRow | undefined, row: LineRowData, el: React.ReactElement): React.ReactElement {
  return wrap ? wrap(row, el) : el;
}

function MaybeSelect({ row, selection, size }: { row: LineRowData; selection?: RowSelection; size: "sm" | "lg" }) {
  return selection && row.selectable !== false ? <SelectBox row={row} selection={selection} size={size} /> : null;
}

function LeadingSlot({ row, leading }: { row: LineRowData; leading?: (row: LineRowData) => React.ReactNode }) {
  return leading ? <>{leading(row)}</> : null;
}

/** A top-level row's title cell: toggle, leading slot, title, flags, glyphs, tags, extras and the sub-line. */
function RowTitleCell({ row, columns, leading, linkRef, toggle }: { row: LineRowData; columns: FactColumn[]; leading?: RowProps["leading"]; linkRef: React.Ref<HTMLAnchorElement>; toggle: React.ReactNode }) {
  return (
    <td className="min-w-0 py-1.5 pr-3">
      <div className="flex min-w-0 items-center gap-2">
        {toggle}
        <LeadingSlot row={row} leading={leading} />
        <Title row={row} linkRef={linkRef} />
        {row.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
        <StateGlyphs glyphs={row.glyphs} />
        <Tags tags={row.tags} hidden={hasTagColumn(columns)} />
        {row.titleExtras}
      </div>
      {row.subtitle && <div className="truncate text-caption text-muted">{row.subtitle}</div>}
    </td>
  );
}

function DesktopRow({ row, columns, selection, wrapRow, wrapChild, dragHandle, leading, leadColumn, expansion }: RowProps) {
  const [expanded, setExpanded] = useRowExpansion(row.id, expansion);
  const { linkRef, open, openable } = useWholeRowOpen(row);
  const toggle = hasExpansion(row) ? <ExpandToggle open={expanded} onToggle={() => setExpanded(!expanded)} /> : null;
  const tr = (
      <tr
        data-row-id={row.id}
        onClick={open}
        className={cn("group/row h-12 border-t border-line hover:bg-elev", openable && "cursor-pointer")}
      >
        <td className="w-11 px-1">
          <span className="inline-flex items-center">
            {dragHandle?.(row)}
            <MaybeSelect row={row} selection={selection} size="sm" />
          </span>
        </td>
        {leadColumn && <td className={cn("px-2 py-1.5", leadColumn.className)}>{leadColumn.cell(row)}</td>}
        <RowTitleCell row={row} columns={columns} leading={leading} linkRef={linkRef} toggle={toggle} />
        {columns.map((c) => (
          <td key={c.id} className={cn("px-2", c.align === "end" && "text-right")}>
            <Cell row={row} id={c.id} />
          </td>
        ))}
        <td className="w-11 px-1 text-right">{row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}</td>
      </tr>
  );
  return (
    <>
      {applyWrap(wrapRow, row, tr)}
      {expanded && <ChipRow chips={row.chips} span={columns.length + 2 + (leadColumn ? 1 : 0)} />}
      {expanded && row.children?.map((c) => <ChildDesktop key={c.id} child={c} columns={columns} span={columns.length + 3} selection={selection} wrapChild={wrapChild} leadColumn={leadColumn} />)}
    </>
  );
}

function PhoneChild({ child, selection }: { child: LineRowData; selection?: RowSelection }) {
  if (child.link) {
    return (
      <div data-child-row data-link-row className="flex min-h-11 items-center bg-paper-2/40 pl-4 pr-3">
        <LinkButton link={child.link} className="min-h-11" />
      </div>
    );
  }
  return (
    <div data-child-row className="flex min-h-11 items-center gap-2 bg-paper-2/40 py-1 pl-4 pr-3 text-table-cell text-ink-2">
      {selection && isSelectableChild(child) && <SelectBox row={child} selection={selection} size="lg" />}
      {child.lead}
      <span className={cn("min-w-0 flex-1 truncate", child.struck && "text-muted line-through")}>
        {child.titleNode ?? child.title}
        {child.subtitle && <span className="block truncate text-caption text-muted">{child.subtitle}</span>}
      </span>
      {child.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
      {Object.values(child.facts)
        .slice(0, 1)
        .map((f) => (
          <FactBody key={f.kind} fact={f} />
        ))}
      {child.status && child.kind === "accessory" && <StatusWord status={child.status} />}
      <ChildActions child={child} />
    </div>
  );
}

function TitleLine({ row, linkRef }: { row: LineRowData; linkRef: React.Ref<HTMLAnchorElement> }) {
  return (
    <>
      <Title row={row} linkRef={linkRef} />
      {row.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
      <StateGlyphs glyphs={row.glyphs} />
    </>
  );
}

/** The right-hand fact and the folded rest: the row's own total-first card (`row.phone`), else the first qty/money fact. */
function phoneFacts(row: LineRowData, columns: FactColumn[]): { right?: Fact; folded: Fact[] } {
  const split = splitPhoneFacts(columns.map((c) => c.id), row.facts);
  if (!row.phone) return split;
  const hidden = new Set(row.phone.hide ?? []);
  const folded = columns
    .filter((c) => !hidden.has(c.id))
    .map((c) => row.facts[c.id])
    .filter((f): f is Fact => !!f && !(f.kind === "money" && f.amount == null));
  return { right: row.phone.right, folded };
}

/** The phone card's right edge (S2): the status word, then the figure (bold on a total-first card) with `×qty` under it. */
function PhoneRight({ row, fact }: { row: LineRowData; fact?: Fact }) {
  return (
    <span className="flex shrink-0 flex-col items-end">
      {row.status && <StatusWord status={row.status} />}
      {fact && (
        <span className={row.phone ? "font-semibold text-ink" : undefined}>
          <FactBody fact={fact} />
        </span>
      )}
      {row.phone?.under && <span className="text-caption text-muted">{row.phone.under}</span>}
    </span>
  );
}

/** The sub-line: plain text joins the folded facts with a dot; a node subtitle is shown as given with the facts after it. */
function phoneSubtitle(subtitle: React.ReactNode, folded: Fact[]): React.ReactNode {
  if (subtitle != null && typeof subtitle !== "string") {
    const rest = folded.map(factText).join(" · ");
    return rest ? <>{subtitle} · {rest}</> : subtitle;
  }
  return [subtitle, ...folded.map(factText)].filter(Boolean).join(" · ");
}

function PhoneRow({ row, columns, selection, wrapRow, leading, expansion }: RowProps) {
  const [expanded, setExpanded] = useRowExpansion(row.id, expansion);
  const { linkRef, open, openable } = useWholeRowOpen(row);
  const { right, folded } = phoneFacts(row, columns);
  const sub = phoneSubtitle(row.subtitle, folded);
  const hasChildren = hasExpansion(row);
  const card = (
    <div data-row-id={row.id} className="border-t border-line">
      <div
        onClick={open}
        className={cn("flex min-h-[62px] items-center gap-1 pl-1 pr-1", openable && "cursor-pointer")}
      >
        <MaybeSelect row={row} selection={selection} size="lg" />
        {hasChildren && <ExpandToggle open={expanded} onToggle={() => setExpanded(!expanded)} />}
        <LeadingSlot row={row} leading={leading} />
        <div className="min-w-0 flex-1 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <TitleLine row={row} linkRef={linkRef} />
          </div>
          {sub && <div className="truncate text-caption text-muted">{sub}</div>}
        </div>
        {(right || row.status) && <PhoneRight row={row} fact={right} />}
        {row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}
      </div>
      {expanded && <ChipRow chips={row.chips} />}
      {expanded && row.children?.map((c) => <PhoneChild key={c.id} child={c} selection={selection} />)}
    </div>
  );
  return applyWrap(wrapRow, row, card);
}

/** A top-level action row (`+ Add to <group>`): no record, so no select box, cells or menu. */
function LinkRow({ row, columns, phone, leadColumn }: { row: LineRowData & { link: NonNullable<LineRowData["link"]> }; columns: FactColumn[]; phone: boolean; leadColumn?: LeadColumn }) {
  if (phone) {
    return (
      <div data-row-id={row.id} data-link-row className="flex min-h-11 items-center border-t border-line pl-10 pr-3">
        <LinkButton link={row.link} className="min-h-11" />
      </div>
    );
  }
  return (
    <tr data-row-id={row.id} data-link-row className="h-9 border-t border-line">
      <td />
      <td colSpan={columns.length + 2 + (leadColumn ? 1 : 0)} className="pl-8"><LinkButton link={row.link} /></td>
    </tr>
  );
}

function LineRow(props: RowProps) {
  const phone = useIsMobile();
  if (props.row.link) return <LinkRow row={props.row as LineRowData & { link: NonNullable<LineRowData["link"]> }} columns={props.columns} phone={phone} leadColumn={props.leadColumn} />;
  return phone ? <PhoneRow {...props} /> : <DesktopRow {...props} />;
}

/** One section of a sectioned list: its head data and the rows that follow it. */
export interface LineRowListSection {
  section: LineRowSectionData;
  rows: LineRowData[];
  /**
   * Rows with NO head: they continue the previous section's block (e.g. loose
   * lines that sit after a nested group in a user-ordered list). `section`
   * only supplies the id; collapse is the caller's (omit the rows to hide them).
   */
  headless?: boolean;
  /** Controlled collapse; omit for list-owned state (`defaultCollapsed` is false). */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}

/**
 * Ids of the rows a user can see, in DOM order: pass this to `useRowSelection`
 * so shift-range and select-page skip rows hidden by a collapsed section and
 * rows with `selectable: false` (they render no checkbox).
 * `collapsedIds` is only needed for sections whose collapse the list owns
 * (i.e. no `collapsed` given); controlled sections use their own flag.
 */
export function visibleRowIds(sections: LineRowListSection[], collapsedIds?: ReadonlySet<string>): string[] {
  // A `selectable: false` row (no checkbox) is skipped, along with its children; selectable accessory children follow their parent.
  return sections.flatMap((s) =>
    (s.collapsed ?? collapsedIds?.has(s.section.id))
      ? []
      : s.rows.filter((r) => r.selectable !== false).flatMap((r) => [r.id, ...(r.children?.filter(isSelectableChild).map((c) => c.id) ?? [])]),
  );
}

interface ListShared {
  columns: FactColumn[];
  selection?: RowSelection;
  className?: string;
  wrapRow?: WrapRow;
  wrapChild?: WrapRow;
  dragHandle?: (row: LineRowData) => React.ReactNode;
  wrapSection?: (el: React.ReactElement) => React.ReactElement;
  /** Desktop header over the title column (default "Item"; a jobs list says "Job"). */
  itemHeader?: string;
  /** Sort key for the title column header; with `onSort` it becomes a sort button. */
  itemSortKey?: string;
  /** Current sort; headers whose `sortKey` matches get `aria-sort`. */
  sort?: ListSort;
  /** Called with the clicked header's `sortKey`; the caller owns the direction. Headers are plain text without it. */
  onSort?: (sortKey: string) => void;
  /** Desktop + phone: a slot before the title (an asset thumbnail). */
  leading?: (row: LineRowData) => React.ReactNode;
  /** Desktop: a real column before the title (Jobs `#`, Logistics When). */
  leadColumn?: LeadColumn;
  /** Controlled (`open`) or defaulted (`defaultOpen`) row expansion; absent = each row owns it, closed. */
  expansion?: RowExpansion;
}

function ariaSortOf(sort: ListSort | undefined, key: string | undefined): React.AriaAttributes["aria-sort"] {
  if (!key || sort?.key !== key) return key ? "none" : undefined;
  return sort.dir === "asc" ? "ascending" : "descending";
}

function HeaderCell({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string;
  sortKey?: string;
  sort?: ListSort;
  onSort?: (sortKey: string) => void;
  className?: string;
}) {
  const sortable = !!(sortKey && onSort);
  const active = sortable && sort?.key === sortKey;
  return (
    <th className={cn("font-semibold", className)} aria-sort={sortable ? ariaSortOf(sort, sortKey) : undefined}>
      {sortable ? (
        <button
          type="button"
          onClick={() => onSort(sortKey)}
          className={cn("inline-flex min-h-9 items-center gap-1 font-semibold hover:text-ink", active && "text-ink")}
        >
          {label}
          <span aria-hidden="true" className="text-badge">
            {active ? (sort.dir === "asc" ? "↑" : "↓") : ""}
          </span>
        </button>
      ) : (
        label
      )}
    </th>
  );
}

/** Flat `rows` XOR grouped `sections` (mutually exclusive). */
export type LineRowListProps = ListShared &
  ({ rows: LineRowData[]; sections?: never } | { sections: LineRowListSection[]; rows?: never });

function ListBody(props: LineRowListProps) {
  const { columns, selection, wrapRow, wrapChild, dragHandle, wrapSection, leading, leadColumn, expansion } = props;
  const [owned, setOwned] = React.useState<ReadonlySet<string>>(() => new Set());
  const rowEl = (r: LineRowData) => (
    <LineRow key={r.id} row={r} columns={columns} selection={selection} wrapRow={wrapRow} wrapChild={wrapChild} dragHandle={dragHandle} leading={leading} leadColumn={leadColumn} expansion={expansion} />
  );
  if (!props.sections) return <>{props.rows.map(rowEl)}</>;
  return (
    <>
      {props.sections.map((s) => {
        if (s.headless) return <React.Fragment key={s.section.id}>{s.rows.map(rowEl)}</React.Fragment>;
        const collapsed = s.collapsed ?? owned.has(s.section.id);
        return (
          <React.Fragment key={s.section.id}>
            <LineRowSection
              section={s.section}
              columns={columns}
              leadColumn={leadColumn}
              collapsed={collapsed}
              wrapSection={wrapSection}
              onCollapsedChange={(c) => {
                setOwned((prev) => {
                  const next = new Set(prev);
                  if (c) next.add(s.section.id);
                  else next.delete(s.section.id);
                  return next;
                });
                s.onCollapsedChange?.(c);
              }}
            />
            {!collapsed && s.rows.map(rowEl)}
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * The list: ONE table with ONE header (select-page box on desktop) or a plain
 * list on phone. Pass flat `rows`, or `sections` (each a `LineRowSection` head
 * followed by its rows in the same `<tbody>`; collapsed sections hide their
 * rows). Selection covers the VISIBLE rows in DOM order: derive the ids you
 * give `useRowSelection` with `visibleRowIds`.
 */
export function LineRowList(props: LineRowListProps) {
  const { columns, selection, className, itemHeader = "Item", itemSortKey, sort, onSort } = props;
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <div className={className}>
        <ListBody {...props} />
      </div>
    );
  }
  return (
    <table className={cn("w-full border-collapse", className)}>
      <thead>
        <tr className="h-9 text-left text-badge font-semibold text-muted">
          <th className="w-11 px-1">
            {selection && (
              <Checkbox
                aria-label="Select page"
                checked={selection.pageState === "all" ? true : selection.pageState === "some" ? "indeterminate" : false}
                onCheckedChange={() => selection.togglePage()}
              />
            )}
          </th>
          {props.leadColumn && <HeaderCell label={props.leadColumn.header} sortKey={props.leadColumn.sortKey} sort={sort} onSort={onSort} className={cn("px-2", props.leadColumn.className)} />}
          <HeaderCell label={itemHeader} sortKey={itemSortKey} sort={sort} onSort={onSort} />
          {columns.map((c) => (
            <HeaderCell
              key={c.id}
              label={c.header}
              sortKey={c.sortKey}
              sort={sort}
              onSort={onSort}
              className={cn("px-2", c.align === "end" && "text-right")}
            />
          ))}
          <th className="w-11" />
        </tr>
      </thead>
      <tbody>
        <ListBody {...props} />
      </tbody>
    </table>
  );
}

function SectionHead({
  section,
  collapsed,
  onToggle,
  withCells,
}: {
  section: LineRowSectionData;
  collapsed: boolean;
  onToggle: () => void;
  /** Column mode: the amount and ⋯ live in their own cells, not in the head. */
  withCells?: boolean;
}) {
  return (
    <div className={cn("flex min-h-11 w-full items-center gap-2 px-1", section.depth === 1 && "pl-6")}>
      {section.selectState && <SectionBox section={section} />}
      <ExpandToggle open={!collapsed} onToggle={onToggle} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-ui-text font-semibold text-ink">{section.title}</span>
          {section.count != null && <span className="t-mono text-muted">{section.count}</span>}
          {section.note && <span className="truncate text-caption text-muted">{section.note}</span>}
          {section.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
          {section.extras}
        </span>
        {section.subtitle && <span className="block truncate text-caption font-normal text-muted">{section.subtitle}</span>}
      </span>
      {section.hint && <span className="hidden text-caption text-muted md:inline">{section.hint}</span>}
      {!withCells && <SectionHeadTail section={section} />}
    </div>
  );
}

/** The amount and ⋯ at the end of a head that does not give them their own cells. */
function SectionHeadTail({ section }: { section: LineRowSectionData }) {
  return (
    <>
      {section.amount !== undefined && <FactBody fact={{ kind: "money", amount: section.amount }} />}
      {section.menu && <ActionMenu spec={section.menu} label={`${section.title} actions`} />}
    </>
  );
}

/** Desktop head in column mode: one `<tr>`, the head across select+item, then a cell per column. */
function sectionCellsRow({
  section,
  columns,
  head,
  leadColumn,
}: {
  section: LineRowSectionData;
  columns: FactColumn[];
  head: React.ReactNode;
  leadColumn?: LeadColumn;
}) {
  return (
    <tr data-section-id={section.id} data-depth={section.depth ?? 0} className={sectionBand(section)}>
      <td colSpan={leadColumn ? 3 : 2} className="p-0">
        {head}
      </td>
      {columns.map((c) => (
        <td key={c.id} className={cn("px-2", c.align === "end" && "text-right")}>
          {section.cells?.[c.id]}
        </td>
      ))}
      <td className="w-11 px-1 text-right">
        {section.menu && <ActionMenu spec={section.menu} label={`${section.title} actions`} />}
      </td>
    </tr>
  );
}

function sectionBand(section: LineRowSectionData): string {
  return cn("border-t border-line", section.depth === 1 ? "bg-paper-2/20" : "bg-paper-2/40");
}

function SectionBox({ section }: { section: LineRowSectionData }) {
  const state = section.selectState;
  return (
    <Checkbox
      aria-label={`Select all in ${section.title}`}
      checked={state === "all" ? true : state === "some" ? "indeterminate" : false}
      onCheckedChange={() => section.onToggleSelect?.()}
    />
  );
}

/**
 * A section head (category / case / group) beside `LineRowList`: title, mono
 * count, derived subtotal, flag dot-words, optional ⋯, collapse toggle and an
 * optional tri-state "tick all" box. Render it as a sibling before the
 * section's rows; hide the rows when `collapsed`. Desktop: a full-width `<tr>`
 * (put it in the same `<tbody>`, so pass `columns` for the span); phone: a
 * hairline head. `wrapSection` lets a caller attach a droppable (generic, no
 * library here). Collapse is uncontrolled unless `collapsed` is given.
 */
export function LineRowSection({
  section,
  columns,
  leadColumn,
  collapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  wrapSection,
}: {
  section: LineRowSectionData;
  columns: FactColumn[];
  leadColumn?: LeadColumn;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  wrapSection?: (el: React.ReactElement) => React.ReactElement;
}) {
  const isMobile = useIsMobile();
  const [inner, setInner] = React.useState(defaultCollapsed);
  const isCollapsed = collapsed ?? inner;
  const toggle = () => {
    setInner(!isCollapsed);
    onCollapsedChange?.(!isCollapsed);
  };
  const withCells = !isMobile && !!section.cells && Object.keys(section.cells).length > 0;
  const head = <SectionHead section={section} collapsed={isCollapsed} onToggle={toggle} withCells={withCells} />;
  const el = isMobile ? <div data-section-id={section.id} className={sectionBand(section)}>{head}</div> : sectionRow({ section, columns, head, leadColumn, withCells });
  return wrapSection ? wrapSection(el) : el;
}

/** The desktop section head row: column mode (cells per column) or one full-width cell. */
function sectionRow({ section, columns, head, leadColumn, withCells }: { section: LineRowSectionData; columns: FactColumn[]; head: React.ReactNode; leadColumn?: LeadColumn; withCells: boolean }) {
  if (withCells) return sectionCellsRow({ section, columns, head, leadColumn });
  return (
    <tr data-section-id={section.id} data-depth={section.depth ?? 0} className={sectionBand(section)}>
      <td colSpan={columns.length + 3 + (leadColumn ? 1 : 0)} className="p-0">
        {head}
      </td>
    </tr>
  );
}
