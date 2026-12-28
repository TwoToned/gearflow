"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Layers, Package, Truck } from "lucide-react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { KindTag } from "@/components/ui/kind-tag";
import { ROW_GRIP_SPACER_CLASS } from "@/components/ui/row-grip";
import { StateGlyphs } from "@/components/ui/state-glyph";
import { StatusWord } from "@/components/ui/status-word";
import { useIsMobile } from "@/hooks/use-mobile";
import { factText, isBlankFact, splitPhoneFacts } from "@/lib/primitives/facts";
import type { Fact, FactColumn, LineRowData, LineRowSectionData, ListSort, RowChip, RowFlag, RowSelection } from "@/lib/primitives/types";
import { plural } from "@/lib/plural";
import { intentStyles } from "@/lib/status-colors";
import { cn } from "@/lib/utils";

/**
 * The one row (UX unification §5.1). Desktop: a `<tr>`; the parent picks the
 * fact columns. Phone: a 60-64 px card with facts folded into the subtitle,
 * the first qty/money fact on the right, a 22 px checkbox and an always-visible
 * 40 px ⋯ (D39). One level of 44 px children with no actions. Whole row opens;
 * calm language: hairlines, no card chrome, flags as dot-words, tags muted.
 *
 * Hierarchy: a category / case head is a tinted `card` band (semibold title, count pill), never a row look-alike.
 * A container (a kit row, a Project Group or sub-hire head) is a semibold title led by its kind icon. A nested row
 * (kit member, accessory, a group's member) steps in one 28 px step per depth WITH its box: a top-level row's box
 * sits in the fixed 48 px select column (header, rows, heads line up there); a nested row's box moves into its
 * title cell, after a 1 px guide rail under its parent's box (`NestRails`), and its words are quieter (ink-2,
 * regular). The drag grip lives in the title cell before the chevron (prototype `.grip`).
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

/**
 * Nesting geometry (desktop): a nested row's title cell pads by depth and its box (`-ml-3` into the pad) lands one
 * 28 px step right of its parent's box: depth 1 at x+30, depth 2 at x+58 of the title cell (the top-level box is
 * the select column's, at 26 px). `LINK_PAD` lines an action row / chip row up with the members' titles.
 */
const INDENT = ["", "pl-5", "pl-12", "pl-19"] as const;
const LINK_PAD = ["pl-8", "pl-13", "pl-20", "pl-27"] as const;
/** Phone: one 36 px step per depth; the box starts at the pad (`PHONE_INDENT`), its centre 26 px + 36 per depth. */
const PHONE_INDENT = ["pl-1", "pl-10", "pl-19", "pl-28"] as const;
/** Phone: an action / chip row at a depth starts where that depth's titles do (after the box slot). */
const PHONE_LINK_PAD = ["pl-10", "pl-22", "pl-31", "pl-40"] as const;
const indentOf = (depth: number, table: readonly string[] = INDENT): string => table[Math.min(depth, table.length - 1)];

/**
 * The guide rails of a nested row: one 1 px line per level, each under the box of the row it belongs to, so a
 * kit's or group's members read as one block hanging off it. Desktop splits them: rail 1 (under a top-level box)
 * lives in the select cell, rails 2+ in the title cell. Phone draws all of them in the card. The host is `relative`.
 */
function NestRails({ depth, at }: { depth: number; at: "select" | "title" | "phone" }) {
  const levels = Array.from({ length: Math.max(depth, 0) }, (_, i) => i + 1);
  const xs =
    at === "select" ? (depth > 0 ? [25] : []) : at === "title" ? levels.filter((k) => k >= 2).map((k) => 28 * (k - 1) + 1) : levels.map((k) => 25 + 36 * (k - 1));
  return (
    <>
      {xs.map((x) => (
        <span key={x} aria-hidden="true" data-nest-rail className="pointer-events-none absolute inset-y-0 w-px bg-line-2" style={{ left: x }} />
      ))}
    </>
  );
}

/** A nested row's box slot in its title cell: the box, or (nothing to tick) a same-width spacer so titles align. */
function NestBox({ row, selection, selectable }: { row: LineRowData; selection?: RowSelection; selectable: boolean }) {
  if (selection && selectable) return <SelectBox row={row} selection={selection} className="-my-2 -ml-3" />;
  return <span aria-hidden="true" className="-ml-3 w-11 shrink-0" />;
}

/** The icon that leads a container's title: a kit, a Project Group, a sub-hire. */
type ContainerKind = "kit" | "group" | "subhire";
const CONTAINER_ICON = { kit: Package, group: Layers, subhire: Truck } as const;
const rowContainer = (row: LineRowData): ContainerKind | undefined => (row.kind === "kit" || row.kind === "group" ? row.kind : undefined);
const sectionContainer = (s: LineRowSectionData): ContainerKind | undefined =>
  s.depth !== 1 ? undefined : s.kindTag?.tone === "purple" ? "subhire" : "group";

function ContainerIcon({ kind }: { kind?: ContainerKind }) {
  if (!kind) return null;
  const Icon = CONTAINER_ICON[kind];
  return <Icon aria-hidden="true" data-container-icon={kind} className="size-4 shrink-0 text-muted" />;
}

/** A fact column's header and cells: end-aligned figures, one line when `nowrap`, plus the column's own classes. */
/**
 * A fact column's cell / header class. A start-aligned column right after an end-aligned one takes a wider left gap
 * (`pl-6`): with only the shared `px-2` the two columns' text met in the middle (`— —` read as one dash, `0 —`).
 */
const columnClass = (c: FactColumn, prev?: FactColumn) =>
  cn("px-2", c.align === "end" && "text-right", c.align !== "end" && prev?.align === "end" && "pl-6", c.nowrap && "whitespace-nowrap", c.hideOnTablet && "max-lg:hidden", c.className);

/**
 * The item (title) cell takes the rest of the row and TRUNCATES (never wraps the row's words): `max-w-0` +
 * `w-full` is the table idiom for "fill, then ellipsise", with a floor so it never collapses.
 */
const TITLE_CELL = "w-full min-w-32 max-w-0 lg:min-w-40";

/** `data-depth` only on a nested row (a top-level row carries none). */
const depthAttr = (depth: number) => (depth > 0 ? depth : undefined);

/** The fixed select column (header, rows, children, heads): 48 px, the 44 px box flush after a 4 px inset. */
const SELECT_CELL = "w-12 pl-1 pr-0";

interface RowProps {
  row: LineRowData;
  /** 1 = a row of a nested section (a Project Group's member): indented, `↳`, quieter. Default 0. */
  depth?: number;
  columns: FactColumn[];
  selection?: RowSelection;
  wrapRow?: WrapRow;
  /** Desktop only: wraps an expanded CHILD row (accessory) the same way, for a surface that drags them. */
  wrapChild?: WrapRow;
  /** Desktop only: the grip, rendered in the title cell before the chevron. */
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
  return <span className="t-mono min-w-0 truncate text-muted">· {tags.join(" · ")}</span>;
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
  const text = cell.cases ? `${cell.tags} · ${cell.cases}` : cell.tags;
  // One line: at least 10rem, at most 16rem, then an ellipsis (the whole text on hover).
  return (
    <span title={text} className="t-mono block min-w-40 max-w-64 truncate text-muted">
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
function ChipRow({ chips, span, depth = 1 }: { chips?: RowChip[]; span?: number; depth?: number }) {
  if (!chips?.length) return null;
  if (!span) {
    return (
      <div className={cn("relative py-1.5 pr-3", indentOf(depth, PHONE_LINK_PAD))}>
        <NestRails depth={depth} at="phone" />
        <ChipList chips={chips} />
      </div>
    );
  }
  return (
    <tr data-chip-row>
      <td className="relative"><NestRails depth={depth} at="select" /></td>
      <td colSpan={span} className={cn("relative py-1.5 pr-3", indentOf(depth, LINK_PAD))}>
        <NestRails depth={depth} at="title" />
        <ChipList chips={chips} />
      </td>
    </tr>
  );
}

/** A row expands when it has child rows or chips. */
const hasExpansion = (row: LineRowData) => !!(row.children?.length || row.chips?.length);

function Title({ row, linkRef, quiet }: { row: LineRowData; linkRef: React.Ref<HTMLAnchorElement>; quiet?: boolean }) {
  // A container (kit, group) is semibold and never quiet; a nested plain line is quieter than a top-level one.
  const container = !!rowContainer(row);
  const cls = cn("min-w-0 truncate text-ui-text", container ? "font-semibold text-ink" : quiet ? "font-normal text-ink-2" : "font-medium text-ink");
  // A node title is as wide as its words, like a plain one, so the tag and flags sit beside it. Only while it is being
  // edited does it grow, to a readable field, still with the tags beside it.
  if (row.titleNode) return <span className="min-w-0 has-[input]:max-w-lg has-[input]:grow has-[input]:basis-60">{row.titleNode}</span>;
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

/** The row's box. The Checkbox itself is 15 px on desktop and 22 px on a phone (prototype `.cb`). */
function SelectBox({ row, selection, className }: { row: LineRowData; selection: RowSelection; className?: string }) {
  return (
    <Checkbox
      className={className}
      aria-label={`Select ${row.title}`}
      checked={selection.isSelected(row.id)}
      // Radix fires onCheckedChange without the event, so read shift from the click.
      onClick={(e) => {
        e.preventDefault();
        selection.toggle(row.id, { shift: e.shiftKey });
      }}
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
  if (id === "status" && row.status) return <span className="whitespace-nowrap"><StatusWord status={row.status} /></span>;
  return <FactBody fact={row.facts[id]} />;
}

/** A filled cell's classes: figures in mono, one line for a figure or an availability, red/amber when short. */
function factClass(fact: Fact): string {
  const right = fact.kind === "qty" || fact.kind === "money";
  const short = fact.kind === "availability" && fact.state === "short";
  const warn = short ? (fact.soft ? intentStyles.warning.text : "text-t-out") : undefined;
  // A figure or an availability (`0 of 1 free`) is one line, always.
  const oneLine = right || fact.kind === "availability";
  return cn("text-table-cell", right && "font-mono tabular-nums", oneLine && "whitespace-nowrap", warn ?? "text-ink-2");
}

function FactBody({ fact }: { fact?: Fact }) {
  if (!fact) return null;
  // A blank cell is ONE dash in every column: a blank money cell in mono read narrower than a text one beside it
  // (Suppliers: `—  —  —  –`).
  if (isBlankFact(fact)) return <span className="text-table-cell text-ink-2">—</span>;
  return <span className={factClass(fact)}>{factText(fact)}</span>;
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

/** A child row's title cell: rails, its box (or spacer), lead, then title (or node), flags, tags, extras over the sub-line. */
function ChildTitleCell({ child, columns, depth, selection }: { child: LineRowData; columns: FactColumn[]; depth: number; selection?: RowSelection }) {
  return (
    <td className={cn(TITLE_CELL, "relative text-table-cell text-ink-2", indentOf(depth))}>
      <NestRails depth={depth} at="title" />
      <div className="flex min-w-0 items-center gap-2">
        <NestBox row={child} selection={selection} selectable={isSelectableChild(child)} />
        {child.lead}
        <div className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("min-w-0 truncate", child.struck && "text-muted line-through")}>{child.titleNode ?? child.title}</span>
            {child.kindTag && <KindTag tag={child.kindTag} />}
            {child.flags?.filter((f) => !f.phoneOnly).map((f) => <FlagWord key={f.label} flag={f} />)}
            <Tags tags={child.tags} hidden={hasTagColumn(columns)} />
            {child.titleExtras}
          </span>
          {child.subtitle && <div className="truncate text-caption text-muted">{child.subtitle}</div>}
        </div>
      </div>
    </td>
  );
}

function ChildLinkRow({ child, span, depth }: { child: LineRowData & { link: NonNullable<LineRowData["link"]> }; span: number; depth: number }) {
  return (
    <tr data-child-row data-link-row className="h-9">
      <td className="relative"><NestRails depth={depth} at="select" /></td>
      <td colSpan={span - 1} className={cn("relative", indentOf(depth, LINK_PAD))}>
        <NestRails depth={depth} at="title" />
        <LinkButton link={child.link} />
      </td>
    </tr>
  );
}

function ChildDesktop({ child, columns, span, selection, wrapChild, leadColumn, depth }: { child: LineRowData; columns: FactColumn[]; span: number; selection?: RowSelection; wrapChild?: WrapRow; leadColumn?: LeadColumn; depth: number }) {
  if (child.link) return <ChildLinkRow child={child as LineRowData & { link: NonNullable<LineRowData["link"]> }} span={span + (leadColumn ? 1 : 0)} depth={depth} />;
  const tr = (
    <tr data-child-row data-depth={depth} data-row-id={wrapChild ? child.id : undefined} className="group/row h-11">
      <td className={cn(SELECT_CELL, "relative")}><NestRails depth={depth} at="select" /></td>
      {leadColumn && <td className={cn("px-2", leadColumn.className)}>{leadColumn.cell(child)}</td>}
      <ChildTitleCell child={child} columns={columns} depth={depth} selection={selection} />
      {columns.map((c, i) => (
        <td key={c.id} className={columnClass(c, columns[i - 1])}>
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

function MaybeSelect({ row, selection }: { row: LineRowData; selection?: RowSelection }) {
  return selection && row.selectable !== false ? <SelectBox row={row} selection={selection} /> : null;
}

function LeadingSlot({ row, leading }: { row: LineRowData; leading?: (row: LineRowData) => React.ReactNode }) {
  return leading ? <>{leading(row)}</> : null;
}

/**
 * A row's title cell: (nested: rails + its box) grip, toggle, leading slot, then the title line (container icon,
 * title, kind tag, flags, glyphs, tags, extras) over the sub-line, which lines up under the title.
 */
function RowTitleCell({ row, columns, leading, linkRef, toggle, grip, depth, selection }: { row: LineRowData; columns: FactColumn[]; leading?: RowProps["leading"]; linkRef: React.Ref<HTMLAnchorElement>; toggle: React.ReactNode; grip: React.ReactNode; depth: number; selection?: RowSelection }) {
  return (
    <td className={cn(TITLE_CELL, "relative py-1.5 pr-3", indentOf(depth))}>
      <NestRails depth={depth} at="title" />
      <div className="flex min-w-0 items-center gap-2">
        {depth > 0 && <NestBox row={row} selection={selection} selectable={row.selectable !== false} />}
        {grip}
        {toggle}
        <LeadingSlot row={row} leading={leading} />
        <div className="min-w-0 flex-1">
          {/* Wraps: in a narrow column the flags drop under the title rather than crushing it to `T…` (an asset tag
              beside `job overdue`); the title still truncates when it alone is wider than the column. */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <ContainerIcon kind={rowContainer(row)} />
            <Title row={row} linkRef={linkRef} quiet={depth > 0} />
            {row.kindTag && <KindTag tag={row.kindTag} />}
            {row.flags?.filter((f) => !f.phoneOnly).map((f) => <FlagWord key={f.label} flag={f} />)}
            <StateGlyphs glyphs={row.glyphs} />
            <Tags tags={row.tags} hidden={hasTagColumn(columns)} />
            {row.titleExtras}
          </div>
          {row.subtitle && !row.subtitleOnPhone && <div className="truncate text-caption text-muted">{row.subtitle}</div>}
        </div>
      </div>
    </td>
  );
}

function DesktopRow({ row, columns, selection, wrapRow, wrapChild, dragHandle, leading, leadColumn, expansion, depth = 0 }: RowProps) {
  const [expanded, setExpanded] = useRowExpansion(row.id, expansion);
  const { linkRef, open, openable } = useWholeRowOpen(row);
  const toggle = hasExpansion(row) ? <ExpandToggle open={expanded} onToggle={() => setExpanded(!expanded)} /> : null;
  const tr = (
      <tr
        data-row-id={row.id}
        data-depth={depthAttr(depth)}
        onClick={open}
        className={cn("group/row h-12 border-t border-line hover:bg-elev", openable && "cursor-pointer")}
      >
        <td className={cn(SELECT_CELL, "relative")}>
          {depth > 0 ? <NestRails depth={depth} at="select" /> : <MaybeSelect row={row} selection={selection} />}
        </td>
        {leadColumn && <td className={cn("px-2 py-1.5", leadColumn.className)}>{leadColumn.cell(row)}</td>}
        <RowTitleCell row={row} columns={columns} leading={leading} linkRef={linkRef} toggle={toggle} grip={dragHandle?.(row)} depth={depth} selection={selection} />
        {columns.map((c, i) => (
          <td key={c.id} className={columnClass(c, columns[i - 1])}>
            <Cell row={row} id={c.id} />
          </td>
        ))}
        <td className="w-11 px-1 text-right">{row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}</td>
      </tr>
  );
  return (
    <>
      {applyWrap(wrapRow, row, tr)}
      {expanded && <DesktopExpansion row={row} columns={columns} selection={selection} wrapChild={wrapChild} leadColumn={leadColumn} depth={depth + 1} />}
    </>
  );
}

/** What an expanded desktop row shows under it: its unit chips, then its children, one level deeper. */
function DesktopExpansion({ row, columns, selection, wrapChild, leadColumn, depth }: Pick<RowProps, "row" | "columns" | "selection" | "wrapChild" | "leadColumn"> & { depth: number }) {
  return (
    <>
      <ChipRow chips={row.chips} span={columns.length + 2 + (leadColumn ? 1 : 0)} depth={depth} />
      {row.children?.map((c) => <ChildDesktop key={c.id} child={c} columns={columns} span={columns.length + 3} selection={selection} wrapChild={wrapChild} leadColumn={leadColumn} depth={depth} />)}
    </>
  );
}

function PhoneChildLink({ link, depth }: { link: NonNullable<LineRowData["link"]>; depth: number }) {
  return (
    <div data-child-row data-link-row className={cn("relative flex min-h-11 items-center pr-3", indentOf(depth, PHONE_LINK_PAD))}>
      <NestRails depth={depth} at="phone" />
      <LinkButton link={link} className="min-h-11" />
    </div>
  );
}

/** A phone child's right edge: its first fact, the accessory's state word, and its actions. */
function PhoneChildTail({ child }: { child: LineRowData }) {
  return (
    <>
      {Object.values(child.facts)
        .slice(0, 1)
        .map((f) => (
          <FactBody key={f.kind} fact={f} />
        ))}
      {child.status && child.kind === "accessory" && <StatusWord status={child.status} />}
      <ChildActions child={child} />
    </>
  );
}

function PhoneChild({ child, selection, depth }: { child: LineRowData; selection?: RowSelection; depth: number }) {
  if (child.link) return <PhoneChildLink link={child.link} depth={depth} />;
  return (
    <div data-child-row data-depth={depth} className={cn("relative flex min-h-11 items-center gap-2 py-1 pr-3 text-table-cell text-ink-2", indentOf(depth, PHONE_INDENT))}>
      <NestRails depth={depth} at="phone" />
      {/* The box slot is kept when there is nothing to tick, so a kit's members line up with ticked siblings. */}
      {selection && isSelectableChild(child) ? <SelectBox row={child} selection={selection} /> : <span aria-hidden="true" className="w-11 shrink-0" />}
      {child.lead}
      <span className={cn("min-w-0 flex-1 truncate", child.struck && "text-muted line-through")}>
        {child.titleNode ?? child.title}
        {child.subtitle && <span className="block truncate text-caption text-muted">{child.subtitle}</span>}
      </span>
      {child.kindTag && <KindTag tag={child.kindTag} />}
      {child.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
      <PhoneChildTail child={child} />
    </div>
  );
}

/**
 * The phone card's title line: the title (and its container icon / glyphs) ONLY. The kind tag and flags never share
 * it: on a 375px card `Sub-hire · Price hidden · Returned` squeezed `Digital Mixer` to nothing. They lead the sub-line.
 */
function TitleLine({ row, linkRef, quiet }: { row: LineRowData; linkRef: React.Ref<HTMLAnchorElement>; quiet?: boolean }) {
  return (
    <>
      <ContainerIcon kind={rowContainer(row)} />
      <Title row={row} linkRef={linkRef} quiet={quiet} />
      <StateGlyphs glyphs={row.glyphs} />
    </>
  );
}

/** The phone card's sub-line: the kind tag and flag words first (one line, never wrapping), then the muted text. */
function PhoneSubLine({ row, sub }: { row: LineRowData; sub: React.ReactNode }) {
  const lead = !!(row.kindTag || row.flags?.length);
  if (!lead) return sub ? <div className="truncate text-caption text-muted">{sub}</div> : null;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-caption text-muted">
      {row.kindTag && <KindTag tag={row.kindTag} />}
      {row.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
      {sub && <span className="min-w-0 truncate">{sub}</span>}
    </div>
  );
}

/** The right-hand fact and the folded rest: the row's own total-first card (`row.phone`), else the first qty/money fact. */
function phoneFacts(row: LineRowData, columns: FactColumn[]): { right?: Fact; folded: Fact[] } {
  // The card prints `row.status` as its own word on the right, so a Status column saying the same word never folds in
  // too (`Available · … Available`).
  const notStatus = (f: Fact) => !row.status || factText(f) !== row.status.label;
  const split = splitPhoneFacts(columns.map((c) => c.id), row.facts);
  if (!row.phone) return { right: split.right, folded: split.folded.filter(notStatus) };
  const hidden = new Set(row.phone.hide ?? []);
  const folded = columns
    .filter((c) => !hidden.has(c.id))
    .map((c) => row.facts[c.id])
    .filter((f): f is Fact => !!f && !isBlankFact(f))
    .filter(notStatus);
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

/**
 * A folded fact's words. A count column (`countNoun`) has no header beside it on a phone, so its number takes the noun
 * (`2 open orders`, `1 open order`), never a lone `2` under the title. Any other text folds as it is (a job number).
 */
function foldedFactText(fact: Fact, countNoun: string | undefined): string {
  const text = factText(fact);
  const n = Number(text);
  return countNoun && /^\d+$/.test(text) ? plural(n, countNoun) : text;
}

/** The sub-line: plain text joins the folded facts with a dot; a node subtitle is shown as given with the facts after it. */
function phoneSubtitle(subtitle: React.ReactNode, folded: Fact[], columns: FactColumn[], facts: Record<string, Fact>): React.ReactNode {
  const nounOf = (f: Fact) => columns.find((c) => facts[c.id] === f)?.countNoun;
  const texts = folded.map((f) => foldedFactText(f, nounOf(f)));
  if (subtitle != null && typeof subtitle !== "string") {
    const rest = texts.join(" · ");
    return rest ? <>{subtitle} · {rest}</> : subtitle;
  }
  return [subtitle, ...texts].filter(Boolean).join(" · ");
}

function PhoneRow({ row, columns, selection, wrapRow, leading, expansion, depth = 0 }: RowProps) {
  const [expanded, setExpanded] = useRowExpansion(row.id, expansion);
  const { linkRef, open, openable } = useWholeRowOpen(row);
  const { right, folded } = phoneFacts(row, columns);
  const sub = phoneSubtitle(row.subtitle, folded, columns, row.facts);
  const nested = depth > 0;
  const toggle = hasExpansion(row) ? <ExpandToggle open={expanded} onToggle={() => setExpanded(!expanded)} /> : null;
  const card = (
    <div data-row-id={row.id} data-depth={depthAttr(depth)} className="border-t border-line">
      <div
        onClick={open}
        className={cn("relative flex min-h-[62px] items-center gap-1 pr-1", indentOf(depth, PHONE_INDENT), openable && "cursor-pointer")}
      >
        <NestRails depth={depth} at="phone" />
        <MaybeSelect row={row} selection={selection} />
        {toggle}
        <LeadingSlot row={row} leading={leading} />
        <div className="min-w-0 flex-1 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <TitleLine row={row} linkRef={linkRef} quiet={nested} />
          </div>
          <PhoneSubLine row={row} sub={sub} />
        </div>
        <PhoneCardEnd row={row} right={right} />
      </div>
      {expanded && <PhoneExpansion row={row} selection={selection} depth={depth + 1} />}
    </div>
  );
  return applyWrap(wrapRow, row, card);
}

/** The phone card's right edge (status, figure) and its ⋯. */
function PhoneCardEnd({ row, right }: { row: LineRowData; right?: Fact }) {
  return (
    <>
      {(right || row.status) && <PhoneRight row={row} fact={right} />}
      {row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}
    </>
  );
}

/** What an expanded phone card shows under it: its unit chips, then its children, one level deeper. */
function PhoneExpansion({ row, selection, depth }: { row: LineRowData; selection?: RowSelection; depth: number }) {
  return (
    <>
      <ChipRow chips={row.chips} depth={depth} />
      {row.children?.map((c) => <PhoneChild key={c.id} child={c} selection={selection} depth={depth} />)}
    </>
  );
}

/** A top-level action row (`+ Add to <group>`): no record, so no select box, cells or menu. */
function LinkRow({ row, columns, phone, leadColumn, depth = 0 }: { row: LineRowData & { link: NonNullable<LineRowData["link"]> }; columns: FactColumn[]; phone: boolean; leadColumn?: LeadColumn; depth?: number }) {
  if (phone) {
    return (
      <div data-row-id={row.id} data-link-row className={cn("relative flex min-h-11 items-center border-t border-line pr-3", indentOf(depth, PHONE_LINK_PAD))}>
        <NestRails depth={depth} at="phone" />
        <LinkButton link={row.link} className="min-h-11" />
      </div>
    );
  }
  return (
    <tr data-row-id={row.id} data-link-row className="h-9 border-t border-line">
      <td className="relative"><NestRails depth={depth} at="select" /></td>
      <td colSpan={columns.length + 2 + (leadColumn ? 1 : 0)} className={cn("relative", indentOf(depth, LINK_PAD))}>
        <NestRails depth={depth} at="title" />
        <LinkButton link={row.link} />
      </td>
    </tr>
  );
}

/** A text row is never ticked: no box, and never one of `visibleRowIds`. */
const isTextRow = (row: LineRowData) => row.kind === "text";

/** The words of a text row: the desktop inline editor when given, else the plain words (they wrap, never truncate). */
function TextWords({ row, phone }: { row: LineRowData; phone?: boolean }) {
  if (row.titleNode && !phone) return <span className="min-w-0 flex-1">{row.titleNode}</span>;
  return <span className="min-w-0 flex-1 break-words text-ui-text text-ink-2">{row.title}</span>;
}

type TextRowProps = Pick<RowProps, "row" | "columns" | "wrapRow" | "dragHandle" | "leadColumn" | "depth"> & { phone: boolean };

/** The phone text row: the words and the ⋯ on one quiet line; a tap is the row's `onOpen`. */
function PhoneTextRow({ row, depth = 0 }: Pick<TextRowProps, "row" | "depth">) {
  const { open, openable } = useWholeRowOpen(row);
  return (
    <div
      data-row-id={row.id}
      data-depth={depthAttr(depth)}
      data-text-row
      onClick={open}
      className={cn("relative flex min-h-11 items-center gap-1 border-t border-line pr-1", indentOf(depth, PHONE_INDENT), openable && "cursor-pointer")}
    >
      <NestRails depth={depth} at="phone" />
      {/* No box to tick, but the slot is kept so the words line up with the titles around them. */}
      <span aria-hidden="true" className="w-11 shrink-0" />
      <span className="flex min-w-0 flex-1 py-2"><TextWords row={row} phone /></span>
      {row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}
    </div>
  );
}

/**
 * A text row (`kind: "text"`, see `RowKind`): the operator's words across the row, quiet (ink-2, regular weight,
 * no fill), with nothing a record has: no box, cells, facts or tags. Grip and ⋯ like every other row; nested = the rails and an empty box slot, like a member.
 */
function TextRow({ row, columns, wrapRow, dragHandle, leadColumn, phone, depth = 0 }: TextRowProps) {
  const { open, openable } = useWholeRowOpen(row);
  if (phone) return applyWrap(wrapRow, row, <PhoneTextRow row={row} depth={depth} />);
  const tr = (
    <tr data-row-id={row.id} data-depth={depthAttr(depth)} data-text-row onClick={open} className={cn("group/row h-10 border-t border-line hover:bg-elev", openable && "cursor-pointer")}>
      <td className={cn(SELECT_CELL, "relative")}><NestRails depth={depth} at="select" /></td>
      <td colSpan={columns.length + 1 + (leadColumn ? 1 : 0)} className={cn("relative py-1.5 pr-3", indentOf(depth))}>
        <NestRails depth={depth} at="title" />
        <div className="flex min-w-0 items-center gap-2">
          {depth > 0 && <NestBox row={row} selectable={false} />}
          {dragHandle?.(row)}
          <TextWords row={row} />
        </div>
      </td>
      <td className="w-11 px-1 text-right">{row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}</td>
    </tr>
  );
  return applyWrap(wrapRow, row, tr);
}

function LineRow(props: RowProps) {
  const phone = useIsMobile();
  if (isTextRow(props.row)) return <TextRow {...props} phone={phone} />;
  if (props.row.link) return <LinkRow row={props.row as LineRowData & { link: NonNullable<LineRowData["link"]> }} columns={props.columns} phone={phone} leadColumn={props.leadColumn} depth={props.depth} />;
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
  // A text row (`kind: "text"`) is never ticked.
  return sections.flatMap((s) =>
    (s.collapsed ?? collapsedIds?.has(s.section.id))
      ? []
      : s.rows.filter((r) => r.selectable !== false && !isTextRow(r)).flatMap((r) => [r.id, ...(r.children?.filter(isSelectableChild).map((c) => c.id) ?? [])]),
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
  const rowEl = (r: LineRowData, depth = 0) => (
    <LineRow key={r.id} row={r} columns={columns} selection={selection} wrapRow={wrapRow} wrapChild={wrapChild} dragHandle={dragHandle} leading={leading} leadColumn={leadColumn} expansion={expansion} depth={depth} />
  );
  if (!props.sections) return <>{props.rows.map((r) => rowEl(r))}</>;
  return (
    <>
      {props.sections.map((s) => {
        if (s.headless) return <React.Fragment key={s.section.id}>{s.rows.map((r) => rowEl(r))}</React.Fragment>;
        const collapsed = s.collapsed ?? owned.has(s.section.id);
        return (
          <React.Fragment key={s.section.id}>
            <LineRowSection
              section={s.section}
              columns={columns}
              leadColumn={leadColumn}
              collapsed={collapsed}
              wrapSection={wrapSection}
              gripSpace={!!dragHandle}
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
            {/* A nested section (a Project Group) is a line in its category: its rows are its members, one level in. */}
            {!collapsed && s.rows.map((r) => rowEl(r, s.section.depth === 1 ? 1 : 0))}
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
          <th className={SELECT_CELL}>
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
          {columns.map((c, i) => (
            <HeaderCell
              key={c.id}
              label={c.header}
              sortKey={c.sortKey}
              sort={sort}
              onSort={onSort}
              className={columnClass(c, columns[i - 1])}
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
  phone,
  gripSpace,
}: {
  section: LineRowSectionData;
  collapsed: boolean;
  onToggle: () => void;
  /** Column mode: the amount and ⋯ live in their own cells, not in the head. */
  withCells?: boolean;
  phone?: boolean;
  /** Desktop, a nested head in a list whose rows carry a grip: hold the grip's width so its chevron lines up with theirs. */
  gripSpace?: boolean;
}) {
  const nested = section.depth === 1;
  // The box sits in the same 48 px select column as every row's (desktop always; phone only when there is one).
  const slot = !phone || !!section.selectState;
  return (
    <div className={sectionHeadClass(slot, !nested)}>
      {slot && <SectionSelectSlot section={section} />}
      {gripSpace && nested && !phone && <span aria-hidden="true" className={ROW_GRIP_SPACER_CLASS} />}
      <ExpandToggle open={!collapsed} onToggle={onToggle} />
      <SectionTitle section={section} nested={nested} phone={phone} />
      {section.hint && <span className="hidden text-caption text-muted md:inline">{section.hint}</span>}
      {!withCells && <SectionHeadTail section={section} />}
    </div>
  );
}

/** A head's flex line; a category / case head (a band) is a little taller than a row's 44 px. */
function sectionHeadClass(slot: boolean, band: boolean): string {
  return cn("flex w-full items-center gap-2 pr-1", band ? "min-h-12" : "min-h-11", !slot && "pl-1");
}

/** The head's slot in the 48 px select column (`-mr-2` eats the flex gap, so the chevron starts where a row's title cell does). */
function SectionSelectSlot({ section }: { section: LineRowSectionData }) {
  return <span className="-mr-2 inline-flex w-12 shrink-0 items-center pl-1">{section.selectState && <SectionBox section={section} />}</span>;
}

/**
 * Title, kind tag, count, note, flags, extras, then the sub-line. A category / case head is a heading (semibold,
 * the count in a pill); a nested head is a container line (its kind icon, semibold).
 */
function SectionTitle({ section, nested, phone }: { section: LineRowSectionData; nested: boolean; phone?: boolean }) {
  // On a phone the title keeps the line (`Audio Systems Hire` was cut to `A…` by `Combined price` and the subtotal):
  // the kind tag, note and flags move to the sub-line.
  return (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 items-center gap-2">
        <ContainerIcon kind={sectionContainer(section)} />
        <span className="min-w-0 truncate text-ui-text font-semibold text-ink">{section.title}</span>
        {!phone && section.kindTag && <KindTag tag={section.kindTag} />}
        <SectionCount count={section.count} nested={nested} />
        {!phone && <SectionWords section={section} withTag={false} />}
        {section.extras}
      </span>
      <SectionSubLine section={section} phone={!!phone} />
    </span>
  );
}

/** A head's count: plain mono on a nested head, a pill on a category / case head. */
function SectionCount({ count, nested }: { count: LineRowSectionData["count"]; nested: boolean }) {
  if (count == null) return null;
  if (nested) return <span className="t-mono text-muted">{count}</span>;
  return (
    <span data-section-count className="t-mono rounded-full bg-elev px-1.5 leading-5 text-muted">
      {count}
    </span>
  );
}

/** A head's note and flag words (and its kind tag when `withTag`). */
function SectionWords({ section, withTag }: { section: LineRowSectionData; withTag: boolean }) {
  return (
    <>
      {withTag && section.kindTag && <KindTag tag={section.kindTag} />}
      {section.note && <span className="truncate text-caption text-muted">{section.note}</span>}
      {section.flags?.map((f) => <FlagWord key={f.label} flag={f} />)}
    </>
  );
}

/** Under a head's title: the subtitle, led on a phone by the kind tag, note and flags. */
function SectionSubLine({ section, phone }: { section: LineRowSectionData; phone: boolean }) {
  const hasWords = !!(section.kindTag || section.note || section.flags?.length);
  const subtitle = phone ? (section.phoneSubtitle ?? section.subtitle) : section.subtitle;
  if (phone && hasWords) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-caption font-normal text-muted">
        <SectionWords section={section} withTag />
        {/* The words and the subtitle are one sentence: dot-joined like every sub-line (`Group · 16 · $2,400 less $600`). */}
        {subtitle && (
          <>
            <span aria-hidden="true">·</span>
            <span className="min-w-0 truncate">{subtitle}</span>
          </>
        )}
      </span>
    );
  }
  return subtitle ? <span className="block truncate text-caption font-normal text-muted">{subtitle}</span> : null;
}

/** The amount and ⋯ at the end of a head that does not give them their own cells. */
function SectionHeadTail({ section }: { section: LineRowSectionData }) {
  return (
    <>
      {section.amount !== undefined && <FactBody fact={{ kind: "money", amount: section.amount, exact: section.amountExact }} />}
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
    <tr data-section-id={section.id} data-depth={section.depth ?? 0} className={cn("group/row", sectionBand(section))}>
      <td colSpan={leadColumn ? 3 : 2} className="p-0">
        {head}
      </td>
      {columns.map((c, i) => (
        <td key={c.id} className={columnClass(c, columns[i - 1])}>
          {section.cells?.[c.id]}
        </td>
      ))}
      <td className="w-11 px-1 text-right">
        {section.menu && <ActionMenu spec={section.menu} label={`${section.title} actions`} />}
      </td>
    </tr>
  );
}

/**
 * A category / case head is a HEADING, never a row look-alike: a `card` band under a `line-2` rule (desktop and
 * phone). A nested head (a Project Group, a sub-hire) is a container LINE in its category: a hairline, no band.
 */
function sectionBand(section: LineRowSectionData): string {
  if (section.depth === 1) return "border-t border-line";
  return "border-t border-line-2 bg-card";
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
  gripSpace,
}: {
  section: LineRowSectionData;
  columns: FactColumn[];
  leadColumn?: LeadColumn;
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  wrapSection?: (el: React.ReactElement) => React.ReactElement;
  /** The list's rows carry a drag grip (desktop): a nested head keeps that width so the chevrons line up. */
  gripSpace?: boolean;
}) {
  const isMobile = useIsMobile();
  const [inner, setInner] = React.useState(defaultCollapsed);
  const isCollapsed = collapsed ?? inner;
  const toggle = () => {
    setInner(!isCollapsed);
    onCollapsedChange?.(!isCollapsed);
  };
  const withCells = !isMobile && !!section.cells && Object.keys(section.cells).length > 0;
  const head = <SectionHead section={section} collapsed={isCollapsed} onToggle={toggle} withCells={withCells} phone={isMobile} gripSpace={gripSpace} />;
  const el = isMobile ? <div data-section-id={section.id} className={sectionBand(section)}>{head}</div> : sectionRow({ section, columns, head, leadColumn, withCells });
  return wrapSection ? wrapSection(el) : el;
}

/** The desktop section head row: column mode (cells per column) or one full-width cell. */
function sectionRow({ section, columns, head, leadColumn, withCells }: { section: LineRowSectionData; columns: FactColumn[]; head: React.ReactNode; leadColumn?: LeadColumn; withCells: boolean }) {
  if (withCells) return sectionCellsRow({ section, columns, head, leadColumn });
  return (
    <tr data-section-id={section.id} data-depth={section.depth ?? 0} className={cn("group/row", sectionBand(section))}>
      <td colSpan={columns.length + 3 + (leadColumn ? 1 : 0)} className="p-0">
        {head}
      </td>
    </tr>
  );
}
