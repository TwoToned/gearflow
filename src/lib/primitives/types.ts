/**
 * The shared contract between the UX unification primitives (spec §5,
 * docs/designs/ux-unification-2026-10.md). Phase 1a OWNS this file; Phase 1b
 * and every surface phase import from it and never redeclare these shapes
 * (R-3.1). A change here goes through 1a (or the overseer after 1a merges).
 *
 * Types only: no React runtime import, so `src/lib/row-actions/*` builders
 * and tests can use it.
 */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { ColorIntent } from "@/lib/status-colors";

// ─── ActionMenu (§5.2) ───────────────────────────────────────────────────

/** Fixed groups in a fixed order (principle 2). The renderer sorts by this. */
export const ACTION_GROUPS = ["edit", "organise", "documents", "reporting", "danger"] as const;
export type ActionGroupKey = (typeof ACTION_GROUPS)[number];

/** @public Contract for the surface phases. */
export interface ActionConfirm {
  title: string;
  /** Says what happens downstream (reservations, documents, history). */
  body: string;
  confirmLabel: string;
}

export interface ActionItem {
  key: string;
  label: string;
  group: ActionGroupKey;
  onSelect: () => void | Promise<void>;
  icon?: LucideIcon;
  /** Single-key shortcut shown in the menu; E / M / D stay (§5.2). */
  kbd?: string;
  /** A trailing muted figure (`Templates 3`, `Overbookings 2`): a count or short state word, never a verb. Absent = none. */
  meta?: string;
  /** Red and last. Must carry `confirm` (playbook §3.4). */
  danger?: boolean;
  confirm?: ActionConfirm;
  /** One level of sub-items (e.g. Move to ▸ case). */
  children?: ActionItem[];
  /** A tick on the choice that is current (`Set status`: the status the job is in). Selecting it is the builder's no-op. */
  current?: boolean;
}

/**
 * Built by one function per row kind (`src/lib/row-actions/<kind>.ts`). The
 * builder evaluates every `when` itself: an action that does not apply is
 * ABSENT from the spec, never disabled (principle 2), so there is no
 * `disabled` field.
 */
export interface ActionMenuSpec {
  items: ActionItem[];
}

export type RowActionBuilder<Row, Ctx> = (row: Row, ctx: Ctx) => ActionMenuSpec;

/** A bulk verb. The label carries the count: `Force return 3` (playbook §3.5). */
/** @public Contract for the surface phases. */
export interface BulkAction extends Omit<ActionItem, "label" | "children"> {
  label: (count: number) => string;
  /** `primary` draws the verb as the bar's one red action (e.g. `Sub-hire 3 short`). Default is the outline verb. */
  emphasis?: "primary";
  /** One sub-level (e.g. `Set status ▾`); the count stays in the parent label. */
  children?: BulkAction[];
}

/** @public Contract for the surface phases. */
export type BulkActionBuilder<Row, Ctx> = (rows: Row[], ctx: Ctx) => BulkAction[];

// ─── Status (§5.3, D91) ──────────────────────────────────────────────────

/** Input to `StatusWord`: a dot and a word, never a filled pill. */
export interface StatusValue {
  label: string;
  intent: ColorIntent;
  /** Closed stage: neutral outline dot (D2). */
  outline?: boolean;
}

// ─── State glyphs (§5.4) ─────────────────────────────────────────────────

export type StateGlyphKey =
  | "priceHidden"
  | "hiddenOnDocs"
  | "excludedFromRoi"
  | "optional"
  | "manualPrice"
  | "needsCheck"
  | "plannedCase"
  | "accessoriesModified";

export interface StateGlyph {
  key: StateGlyphKey;
  /** Tooltip text, e.g. `Planned → LX-04`. */
  tooltip: string;
}

// ─── LineRow (§5.1) ──────────────────────────────────────────────────────

/**
 * @public Contract for the surface phases.
 *
 * `text` is a TEXT row, not a record: the operator's own words across the row (a job's text line, `Stage left`).
 * `LineRow` renders it quiet and full-width BEFORE the normal row (like a `link` row short-circuits): no select box
 * and never in `visibleRowIds`, no facts, cells, kind tag, flags, glyphs, chips or children. `title` is the words
 * (the accessible name and the phone's text), `titleNode` its desktop inline editor, `menu` its ⋯ and `onOpen` the
 * whole-row open (the phone's tap). It is sortable like any row: `wrapRow` wraps it and `dragHandle` sits before the
 * words. At depth 1 (a Project Group's member) it is indented with the faint `↳`, like any nested row.
 */
export type RowKind =
  | "text"
  | "gear"
  | "kit"
  | "group"
  | "subhire"
  | "custom"
  | "sale"
  | "container"
  | "service"
  | "accessory"
  | "crew"
  | "asset"
  | "job"
  | "client"
  | "supplier";

/**
 * A typed fact. The parent decides which facts become desktop columns; the
 * phone folds them into the subtitle with the first qty/money fact on the
 * right. Money uses the same unit the row stores; `null` is BLANK, never $0
 * (CLAUDE.md "$0 is a PRICE").
 */
export type Fact =
  | { kind: "qty"; value: number; of?: number; unit?: string }
  /** `exact`: cents when the amount has them (`$37.50`), on a surface that prints cents beside it; lists stay whole dollars. */
  | { kind: "money"; amount: number | null; exact?: boolean }
  | {
      kind: "availability";
      state: "ok" | "short" | "unknown";
      free?: number;
      /** usable total, so `2 of 10 free` */
      of?: number;
      short?: number;
      /** A shortage only pencilled work causes: warning-coloured like its flag, not the red of a hard one. */
      soft?: boolean;
    }
  | { kind: "time"; at: string }
  | { kind: "dateRange"; start: string; end: string }
  | { kind: "place"; label: string }
  | { kind: "people"; names: string[] }
  | { kind: "text"; label: string };

/** Inline dot-word after the title: `Short 2` (error), `Needs check` (warning). */
export interface RowFlag {
  label: string;
  /** `info` is a neutral fact word (a category head's `Combined price`), never a problem. */
  tone: "error" | "warning" | "info" | "primary" | "success" | "neutral";
  /** The flag repeats a desktop column (`Short 2` beside the Availability column), so only the phone, which has no columns, prints it. */
  phoneOnly?: boolean;
}

/**
 * The line's KIND, named once right after its title (prototype `.tag` / `.tag-kit` / `.tag-grp` / `.tag-sub`):
 * a small tinted tag, so a Kit, a Project Group and a sub-hire never read alike. The hue is the kind's, from the
 * module hues: `amber` = gear (a kit, a sale from the fleet), `blue` = a Project Group, `purple` = a sub-hire,
 * `neutral` = anything else (`Custom`, `Container`, `Sale · new stock`). Presentational only.
 */
export interface RowKindTag {
  label: string;
  tone: "amber" | "blue" | "purple" | "neutral";
}

/** One small tinted chip under an expanded row (a unit: `SK-0012 · LX-04`); click is the caller's verb. */
export interface RowChip {
  id: string;
  label: string;
  /** Muted text after the label (`· LX-04`). */
  note?: string;
  intent: ColorIntent;
  /** Trailing state glyph (`✓`, `✕`, `…`). */
  glyph?: string;
  /** Hover/title text (`1 check failed: Lens clean`). */
  title?: string;
  onSelect?: () => void | Promise<void>;
  /** The unit's own ⋯ (spec §9.4: Move to case… · Run the check only · Where it has been · Report a fault). */
  menu?: ActionMenuSpec;
}

export interface LineRowData {
  id: string;
  kind: RowKind;
  title: string;
  /**
   * The muted line under the title. Plain text folds the phone's facts into it; a node (the Logistics where-line
   * with its pin icon and `Directions` link) is shown as given, with the folded facts after it.
   */
  subtitle?: ReactNode;
  /**
   * The subtitle repeats a desktop column (a quote's job name, beside the Job column), so desktop drops it; the phone,
   * which has no columns, keeps it.
   */
  subtitleOnPhone?: boolean;
  /** Muted text after a middle dot. */
  tags?: string[];
  /** The kind tag right after the title (`Kit`, `Sub-hire`); see `RowKindTag`. */
  kindTag?: RowKindTag;
  glyphs?: StateGlyph[];
  flags?: RowFlag[];
  /** Keyed by the parent's column ids. */
  facts: Record<string, Fact>;
  status?: StatusValue;
  /**
   * Desktop `status` column only: red dot-words that REPLACE the status word while any exist
   * (`Short 2`, `1 damaged`). Never stored; the caller derives them.
   */
  statusFlags?: RowFlag[];
  /**
   * Desktop `tag` column only: the mono tag text and, muted after a dot, the case(s). When a list has a
   * `tag` column the title no longer prints `tags` inline (the column carries them).
   */
  tagsCell?: { tags: string; cases?: string };
  /** Chips shown under the row when it is expanded (units of a serialised line), before `children`. */
  chips?: RowChip[];
  menu?: ActionMenuSpec;
  /** ONLY for kind "accessory" (§9.5 `Pack n with parent`); never on other kinds
   *  (playbook §10). One quiet text button; `LineRow` ignores it elsewhere. */
  primary?: { label: string; onSelect: () => void | Promise<void> };
  /**
   * @public Desktop-only cell overrides keyed by the parent's column ids
   * (inline-edit inputs, a `7/12` stepper, a `not with parent` chip). A cell
   * here WINS over `facts` for that column, on parent rows and on child rows.
   * Phone ignores `cells` entirely: it folds `facts` into the subtitle and
   * opens the row (`onOpen` / the RowEditorSheet) to edit.
   */
  cells?: Record<string, ReactNode>;
  /** Desktop: small controls after the title, flags and tags (the serial indicator, the discussion badge). Phone carries them in the row sheet. */
  titleExtras?: ReactNode;
  /** Desktop: replaces the plain title text (an inline-editable name), at its own width so tags and flags follow it. `title` stays the accessible name. */
  titleNode?: ReactNode;
  /**
   * An action row, not a record: one quiet text button across the row (`+ Add to Foh rig`, `Edit accessories ·
   * 2 optional not added`). No select box, no cells, no menu; the row's other fields are ignored.
   */
  link?: { label: string; onSelect: () => void };
  /** Before the title on a CHILD row (an accessory's included circle, a crew member's avatar). */
  lead?: ReactNode;
  /**
   * A CHILD row of any kind that is actioned like an accessory: its own select box (ticked by its id, opt out with
   * `selectable: false`) and its own ⋯ (`menu`). Absent = a plain child with neither (kit members, group members).
   */
  actioned?: boolean;
  /** A child row that is off the job (a removed accessory): the title is struck through. */
  struck?: boolean;
  /**
   * Phone only, a total-first card: `right` replaces the first-qty/money rule (the bold figure on the right),
   * `under` is the small text beneath it (`×2`), and every fact id in `hide` stays out of the folded sub-line.
   */
  phone?: { right?: Fact; under?: string; hide?: string[] };
  /** One level: kit members, accessories, group members, bulk units, crew. 44 px, no actions. */
  children?: LineRowData[];
  /**
   * `false` = no select box and never part of `visibleRowIds`: derived rows the bulk verbs must never
   * touch (e.g. a sub-hire order's lines). On a CHILD row of kind "accessory" it is the opt-out of that
   * child's own checkbox (selected by its id). Default true.
   */
  selectable?: boolean;
  /** Whole-row open (desktop: navigate/expand; phone: the RowEditorSheet when editable). */
  href?: string;
  onOpen?: () => void;
}

/**
 * @public A section head (category, case, group): NOT a data row, so not a
 * `RowKind`. The caller renders the section's rows after it and hides them when
 * `collapsed`. Rendered by `LineRowSection`.
 */
export interface LineRowSectionData {
  id: string;
  title: string;
  /** Mono count after the title (`3`); omit for none. */
  count?: number;
  /** The kind tag right after the title (a Project Group's `Group · 3`, a sub-hire's `Sub-hire`). */
  kindTag?: RowKindTag;
  /** A muted line under the title (a group's `3 members · $1,200 bundle`, a category's own subtitle). */
  subtitle?: string;
  /**
   * The phone's sub-line when it says more than the desktop's: the desktop prints a column the phone folds (a group's
   * `$2,400 less $600` is its Unit cell), so the desktop `subtitle` leaves it out and the phone puts it back.
   */
  phoneSubtitle?: string;
  /** Desktop + phone: small controls after the flags (a group's discussion badge). */
  extras?: ReactNode;
  /** Derived subtotal; `null` is BLANK (never $0), `undefined` omits it. Never stored. */
  amount?: number | null;
  /** The subtotal prints cents when it has them, as the rows' `exact` money facts do. */
  amountExact?: boolean;
  /** Muted words after the count (`12 packed`). */
  note?: string;
  /** Dot-words after the count (`Sealed`, `Packing`, `Active`), same look as row flags. */
  flags?: RowFlag[];
  /** Muted right-aligned words in place of a ⋯ (`drop here to take out of a case`). */
  hint?: string;
  menu?: ActionMenuSpec;
  /** Tri-state "tick all in this section", driven by the caller. Absent = no box. */
  selectState?: "none" | "some" | "all";
  onToggleSelect?: () => void;
  /**
   * 1 = a nested section (a Project Group or sub-hire inside a category). Its head sits at ROW level (checkbox in
   * the select column, no band, like the line it is) and its rows render as CHILDREN of it: indented, `↳`, quieter.
   * Default 0 (a category / case head).
   */
  depth?: 0 | 1;
  /**
   * Desktop only: cell overrides by column id (same ids as `FactColumn.id`),
   * e.g. an inline-editable price on a group head. Setting any turns the head
   * from one full-width cell into aligned columns, and the head then OMITS
   * `amount` (put the figure in the matching column's cell). Phone ignores it.
   */
  cells?: Record<string, ReactNode>;
}

// `primary` exists for ONE row kind only (the warehouse accessory row, §9.5).
// Playbook §3.4 and §10 rejected per-row buttons everywhere else.

export interface FactColumn {
  id: string;
  header: string;
  align?: "start" | "end";
  /** Columns beyond 8 are opt-in from ⋯ › Columns (playbook §3.8). */
  optional?: boolean;
  /** Makes the header a sort button (needs `LineRowList`'s `onSort`); the key the caller sorts by. */
  sortKey?: string;
  /**
   * Desktop: keep this column's cells on ONE line (status words, money, qty, availability, dates): the item cell
   * truncates instead (it takes the rest of the row and ellipsises). qty / money / availability facts are always one
   * line; this extends it to the whole cell, `cells` overrides included (an inline price over its discount).
   */
  nowrap?: boolean;
  /** Desktop: extra classes on the column's header and cells (a min width, e.g. `min-w-24`). */
  className?: string;
  /**
   * Desktop: drop this column below `lg` (the 72px-rail tablet range, an iPad in portrait at 820px), where the
   * full set no longer fits beside the rail. For a secondary fact the row's own page also shows; never the money
   * or the status.
   */
  hideOnTablet?: boolean;
  /**
   * The cell is a bare COUNT of this noun (`open order`): a phone, which has no header beside it, folds it as
   * `2 open orders`, never a lone `2`. Explicit, because a bare number can be an id too (a job number).
   */
  countNoun?: string;
}

/** The list's current sort: the active `sortKey` and its direction. */
export interface ListSort {
  key: string;
  dir: "asc" | "desc";
}

// ─── Selection (playbook §3.5) ───────────────────────────────────────────

/** Returned by 1a's `useRowSelection(visibleIds)`; BulkBar (1b) reads it. */
export interface RowSelection {
  selected: ReadonlySet<string>;
  isSelected: (id: string) => boolean;
  /** State of the list header's select-page box. */
  pageState: "none" | "some" | "all";
  /** Shift extends over the visible range in DOM order. */
  toggle: (id: string, opts?: { shift?: boolean }) => void;
  togglePage: () => void;
  clear: () => void;
  count: number;
}

// ─── Totals (§5.6) ───────────────────────────────────────────────────────

/** A derived footer total; never stored (FEATUREDOCS/74). */
/** @public Contract for the surface phases. */
export interface TotalLine {
  label: string;
  amount: number | null;
  /** Muted sub-line, e.g. `incl. GST`. */
  note?: ReactNode;
}
