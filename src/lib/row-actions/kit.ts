import { Archive, CheckCircle2, Copy, ExternalLink, Pencil, Printer, RotateCcw, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Kits list verbs (UX Phase 14, 14a-2; lists run 3 adds Job #n, Print list, Archive / Reinstate). An omitted
 * handler means the caller cannot do it, so the item is ABSENT, never disabled. Force return appears only for
 * a kit that is out. Archive is the kit's RETIRE (`kitWrites.archiveNative`, with its exact Undo that puts the
 * kit and every released member back); the server only retires a kit that is Available / Incomplete, so the
 * item is absent for a kit that is out, in maintenance or already retired.
 */
export interface KitActionCtx {
  /** The list row's `Open`; absent on the kit's own page (it is already open). */
  onOpen?: () => void;
  onEdit?: () => void;
  /** `Job #2341`: the job the kit is reserved on or out on. */
  job?: { number: string; onOpen: () => void };
  /** Opens the Kit sheet pre-filled with this kit's own fields (members are not copied). */
  onDuplicate?: () => void;
  /** The kit's list for the shelf (a CSV download, as the bulk `Print list` is). */
  onPrintList?: () => void;
  /** Present only for a kit carrying the reported-missing marker. */
  onMarkComplete?: () => void;
  /** Present only for a kit that is out. */
  onForceReturn?: () => void;
  /** The kit page's own Delete (its dialog confirms); the list has no delete verb. */
  onDelete?: () => void;
  /** Present only for a kit the server would retire (Available or Incomplete). */
  onArchive?: () => void;
  /** Present only for a retired kit: it comes back empty. */
  onReinstate?: () => void;
}

type Entry = ActionItem | false | undefined | null;

/** The non-destructive verbs, in menu order. */
function plainEntries(ctx: KitActionCtx): Entry[] {
  return [
    ctx.onOpen && { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
    ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
    ctx.job && { key: "job", label: `Job #${ctx.job.number}`, group: "edit", icon: ExternalLink, onSelect: ctx.job.onOpen },
    ctx.onDuplicate && { key: "duplicate", label: "Duplicate…", group: "organise", icon: Copy, onSelect: ctx.onDuplicate },
    ctx.onPrintList && { key: "print-list", label: "Print list", group: "documents", icon: Printer, onSelect: ctx.onPrintList },
    ctx.onMarkComplete && { key: "mark-complete", label: "Mark complete", group: "organise", icon: CheckCircle2, onSelect: ctx.onMarkComplete },
    ctx.onReinstate && { key: "reinstate", label: "Reinstate", group: "organise", icon: RotateCcw, onSelect: ctx.onReinstate },
  ];
}

/** Force return, Delete and Archive: the red verbs, last, each with its confirm. */
function dangerEntries(title: string, ctx: KitActionCtx): Entry[] {
  return [
    ctx.onForceReturn && {
      key: "force-return",
      label: "Force return…",
      group: "organise",
      icon: RotateCcw,
      danger: true,
      onSelect: ctx.onForceReturn,
      confirm: {
        title: `Force return ${title}?`,
        body: "Job assignments for the kit and its contents are marked returned and each unit goes back to its home location. Use when scanning isn't possible. This can't be undone.",
        confirmLabel: "Force return",
      },
    },
    ctx.onDelete && { key: "delete", label: "Delete…", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onDelete },
    ctx.onArchive && {
      key: "archive",
      label: "Archive…",
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onArchive,
      confirm: {
        title: `Archive ${title}?`,
        body: "The kit is retired and leaves availability and pickers; its members are released back to the shelf and its history is kept. You can undo this right after, or reinstate it (it comes back empty).",
        confirmLabel: "Archive kit",
      },
    },
  ];
}

export function buildKitActions(title: string, ctx: KitActionCtx): ActionMenuSpec {
  const entries = [...plainEntries(ctx), ...dangerEntries(title, ctx)];
  return { items: entries.filter((e): e is ActionItem => !!e) };
}

export interface KitBulkCtx {
  onPrintList: () => void;
  /** Present only when any selected kit is out. */
  forceReturnCount?: number;
  onForceReturn?: () => void;
  /** `kit:delete`: retire each selected kit the server accepts; the rest are skipped and named. */
  onArchive?: () => void;
}

export function buildKitBulkActions(ctx: KitBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    { key: "print-list", label: (n) => `Print list ${n}`, group: "documents", icon: Printer, onSelect: ctx.onPrintList },
    ctx.onForceReturn &&
      !!ctx.forceReturnCount && {
        key: "force-return",
        label: () => `Force return ${ctx.forceReturnCount}`,
        group: "danger",
        icon: RotateCcw,
        danger: true,
        onSelect: ctx.onForceReturn,
        confirm: {
          title: "Force return the selected kits?",
          body: "Job assignments for each kit that is out, and its contents, are marked returned and each unit goes back to its home location. Kits that are not out are skipped. This can't be undone.",
          confirmLabel: "Force return",
        },
      },
    ctx.onArchive && {
      key: "archive",
      label: (n) => `Archive ${n}`,
      group: "danger",
      icon: Archive,
      danger: true,
      onSelect: ctx.onArchive,
      confirm: {
        title: "Archive the selected kits?",
        body: "Each kit that is Available or Incomplete is retired and its members are released back to the shelf. Kits that are out, in maintenance or already retired are skipped. One Undo puts back exactly the kits this call retired.",
        confirmLabel: "Archive kits",
      },
    },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}
