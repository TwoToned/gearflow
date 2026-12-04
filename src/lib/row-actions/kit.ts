import { CheckCircle2, Copy, ExternalLink, Pencil, Printer, RotateCcw, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Kits list verbs (UX Phase 14, 14a-2). An omitted handler means the caller cannot do it, so the item is
 * ABSENT, never disabled. Force return appears only for a kit that is out.
 *
 * Not here yet (14b-2, the kit record): Duplicate and Archive. A kit archive releases its members and has
 * no exact reverse until the kit record's snapshot design lands.
 */
export interface KitActionCtx {
  /** The list row's `Open`; absent on the kit's own page (it is already open). */
  onOpen?: () => void;
  onEdit?: () => void;
  /** Opens the Kit sheet pre-filled with this kit's own fields (members are not copied). */
  onDuplicate?: () => void;
  /** Present only for a kit carrying the reported-missing marker. */
  onMarkComplete?: () => void;
  /** Present only for a kit that is out. */
  onForceReturn?: () => void;
  /** The kit page's own Delete (its dialog confirms); the list has no delete verb. */
  onDelete?: () => void;
}

type Entry = ActionItem | false | undefined | null;

export function buildKitActions(title: string, ctx: KitActionCtx): ActionMenuSpec {
  const entries: Entry[] = [
    ctx.onOpen && { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
    ctx.onEdit && { key: "edit", label: "Edit", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
    ctx.onDuplicate && { key: "duplicate", label: "Duplicate…", group: "organise", icon: Copy, onSelect: ctx.onDuplicate },
    ctx.onMarkComplete && { key: "mark-complete", label: "Mark complete", group: "organise", icon: CheckCircle2, onSelect: ctx.onMarkComplete },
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
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
}

export interface KitBulkCtx {
  onPrintList: () => void;
  /** Present only when any selected kit is out. */
  forceReturnCount?: number;
  onForceReturn?: () => void;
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
  ];
  return actions.filter((a): a is BulkAction => !!a);
}
