import { Archive, ClipboardCheck, Copy, DollarSign, ExternalLink, Pencil, Printer, RotateCcw } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Models list verbs (UX Phase 14, 14a-1). An omitted handler means the caller cannot do it, so the
 * item is ABSENT, never disabled. One definition feeds the row ⋯ and the bulk bar.
 *
 * Not here on purpose: Archive / Restore live on the model page (`buildModelPageActions`, each with its
 * exact Undo), and Add accessory (needs the model accessories editor adapted for many models).
 */
export interface ModelActionCtx {
  onOpen: () => void;
  /** Opens the model edit sheet (`?edit-model=<id>`, Phase 12). */
  onEdit?: () => void;
  /** The bulk Edit rates / Assign checks dialogs, for this one model. */
  onEditRates?: () => void;
  onAssignChecks?: () => void;
  onDuplicate?: () => void;
  /** `model:delete`; absent on an archived row. */
  onArchive?: () => void;
  /** `model:update`; present only on an archived row. */
  onRestore?: () => void;
}

/** The facts about a model row the menu depends on. */
export interface ModelRowFacts {
  name: string;
  /** `false` = archived (`isActive`); absent is active. */
  isActive?: boolean | null;
}

type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

/**
 * The row's ⋯ (prototype §9b.5): Open · Edit · Edit rates… · Assign checks… · Duplicate… · Archive… (red,
 * last) or Restore on an archived row. Add accessory and Print labels stay on the model page (they need the
 * model's own accessories / units). Archive is the model page's soft archive with its exact Undo.
 */
function listArchiveItem(row: ModelRowFacts, ctx: ModelActionCtx): ActionItem | undefined {
  return (
    ctx.onArchive && {
      key: "archive",
      label: "Archive…",
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onArchive,
      confirm: {
        title: `Archive ${row.name}?`,
        body: "The model is hidden from new quotes and pickers, and no new job lines can use it. Its assets, existing lines, reservations and availability are not touched. You can restore it from its page.",
        confirmLabel: "Archive model",
      },
    }
  );
}

/** Pricing and checks only make sense on an active model. */
function activeOnlyItems(ctx: ModelActionCtx): Entry[] {
  return [
    ctx.onEditRates && { key: "edit-rates", label: "Edit rates…", group: "organise", icon: DollarSign, onSelect: ctx.onEditRates },
    ctx.onAssignChecks && { key: "assign-checks", label: "Assign checks…", group: "organise", icon: ClipboardCheck, onSelect: ctx.onAssignChecks },
  ];
}

export function buildModelActions(ctx: ModelActionCtx, row: ModelRowFacts = { name: "this model" }): ActionMenuSpec {
  const archived = row.isActive === false;
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      ...(archived ? [] : activeOnlyItems(ctx)),
      ctx.onDuplicate && { key: "duplicate", label: "Duplicate model…", group: "organise", icon: Copy, onSelect: ctx.onDuplicate },
      archived ? ctx.onRestore && { key: "restore", label: "Restore", group: "organise", icon: RotateCcw, onSelect: ctx.onRestore } : listArchiveItem(row, ctx),
    ]),
  };
}

export interface ModelBulkCtx {
  onEditRates?: () => void;
  onAssignChecks?: () => void;
  /** `model:delete`: the soft archive, once per selected model, ONE Undo for the batch. */
  onArchive?: () => void;
}

export function buildModelBulkActions(ctx: ModelBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onEditRates && { key: "edit-rates", label: (n) => `Edit rates ${n}`, group: "edit", icon: DollarSign, onSelect: ctx.onEditRates },
    ctx.onAssignChecks && { key: "assign-checks", label: (n) => `Assign checks ${n}`, group: "organise", icon: ClipboardCheck, onSelect: ctx.onAssignChecks },
    ctx.onArchive && {
      key: "archive",
      label: (n) => `Archive ${n}`,
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onArchive,
      confirm: {
        title: "Archive the selected models?",
        body: "Each model is hidden from new quotes and pickers, and no new job lines can use it. Assets, existing lines, reservations and availability are not touched. Models already archived are skipped. You can undo this right after, or restore each model from its page.",
        confirmLabel: "Archive models",
      },
    },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

// ─── The model page's ⋯ (UX Phase 12, slice 3) ────────────────────────────────

/** What the model page's menu depends on. */
export interface ModelPageRow {
  name: string;
  /** `false` = archived (the model's `isActive`). Absent means active. */
  isActive?: boolean | null;
  /** Units the labels sheet would print. */
  labelCount: number;
}

/**
 * Every verb is a handler the caller may or may not have (its permission): an omitted
 * handler means the item is ABSENT, never disabled. Archive needs `model:delete`;
 * Restore needs `model:update`.
 */
export interface ModelPageCtx {
  onEdit?: () => void;
  onDuplicate?: () => void;
  onPrintLabels?: () => void;
  onArchive?: () => void;
  onRestore?: () => void;
}

/**
 * The model page's ⋯ (`+ New asset` is the header's primary): `Edit model…`, `Duplicate model…`,
 * `Print labels for all`, then `Archive model…` last and red (an archived model offers `Restore` instead, with its own Undo).
 * `Print labels for all` is absent for a model with nothing to print.
 */
export function buildModelPageActions(row: ModelPageRow, ctx: ModelPageCtx): ActionMenuSpec {
  const archived = row.isActive === false;
  const items: (ActionItem | false | undefined)[] = [
    ctx.onEdit && { key: "edit", label: "Edit model…", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
    ctx.onDuplicate && { key: "duplicate", label: "Duplicate model…", group: "organise", icon: Copy, onSelect: ctx.onDuplicate },
    ctx.onPrintLabels && row.labelCount > 0 && { key: "print-labels", label: `Print labels for all (${row.labelCount})`, group: "documents", icon: Printer, onSelect: ctx.onPrintLabels },
    ...(archived ? archivedVerbs(ctx) : activeVerbs(row, ctx)),
  ];
  return { items: items.filter((i): i is ActionItem => !!i) };
}

/** An archived model offers `Restore` (the way back), nothing destructive. */
const archivedVerbs = (ctx: ModelPageCtx): (ActionItem | undefined)[] => [
  ctx.onRestore && { key: "restore", label: "Restore model", group: "organise", icon: RotateCcw, onSelect: ctx.onRestore },
];

/** An active model ends with `Archive…`: last and red, naming what it does and does not touch. */
const activeVerbs = (row: ModelPageRow, ctx: ModelPageCtx): (ActionItem | undefined)[] => [
  ctx.onArchive && {
    key: "archive",
    label: "Archive model…",
    group: "danger",
    icon: Archive,
    danger: true,
    onSelect: ctx.onArchive,
    confirm: {
      title: `Archive ${row.name}?`,
      body: "The model is hidden from new quotes and pickers, and no new job lines can use it. Its assets, existing lines, reservations and availability are not touched. You can restore it from this page.",
      confirmLabel: "Archive model",
    },
  },
];
