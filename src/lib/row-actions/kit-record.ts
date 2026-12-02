import { CheckCircle2, Copy, ExternalLink, Printer, RotateCcw, ScanLine, Trash2, Undo2, Archive, Wrench } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * The kit record's menus (UX fidelity, §9n): the page ⋯, a Contents row and the bulk bar. A verb with
 * no handler is ABSENT, never disabled. The state words come from the server's derived kit state; the
 * caller passes booleans, this module never reads the stored status.
 */
type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

export interface KitPageCtx {
  label: string;
  retired: boolean;
  /** Out on a job (stored lifecycle `CHECKED_OUT`). */
  isOut: boolean;
  /** The stored "reported missing" marker is set: only Mark complete clears it. */
  reportedMissing: boolean;
  /** Opens the Scan page's check form on this kit (the one scan pipeline); never a second camera. */
  onCheckByScanning?: () => void;
  onPrintLabel?: () => void;
  /** Opens the unit picker, then the existing Report issue / maintenance dialog for the chosen unit. */
  onBookRepair?: () => void;
  onMarkComplete?: () => void;
  onDuplicate?: () => void;
  onForceReturn?: () => void;
  onRetire?: () => void;
  onReinstate?: () => void;
  /** Opens its own confirm dialog (a kit with history cannot be deleted). */
  onDelete?: () => void;
}

type PageVerb = keyof Pick<KitPageCtx, "onMarkComplete" | "onCheckByScanning" | "onPrintLabel" | "onBookRepair" | "onDuplicate" | "onForceReturn" | "onReinstate" | "onRetire" | "onDelete">;
type MenuItem = Omit<ActionItem, "onSelect">;

/** The page ⋯ in order; a verb shows when the caller has its handler AND `applies` says this kit can take it. */
const PAGE_ITEMS: [PageVerb, MenuItem, ((c: KitPageCtx) => boolean)?][] = [
  ["onMarkComplete", { key: "complete", label: "Mark complete", group: "edit", icon: CheckCircle2 }, (c) => c.reportedMissing],
  ["onCheckByScanning", { key: "scan-check", label: "Check by scanning…", group: "edit", icon: ScanLine }],
  ["onPrintLabel", { key: "print", label: "Print label…", group: "documents", icon: Printer }],
  // Only a kit with a tagged unit in it has something to repair (a bulk member has no maintenance record).
  ["onBookRepair", { key: "book-repair", label: "Book a repair…", group: "organise", icon: Wrench }],
  ["onDuplicate", { key: "duplicate", label: "New kit like this…", group: "organise", icon: Copy }],
  ["onForceReturn", { key: "force", label: "Force return…", group: "organise", icon: RotateCcw }, (c) => c.isOut],
  ["onReinstate", { key: "reinstate", label: "Reinstate", group: "organise", icon: Undo2 }, (c) => c.retired],
  ["onRetire", { key: "retire", label: "Retire kit…", group: "danger", icon: Archive, danger: true }, (c) => !c.retired && !c.isOut],
  ["onDelete", { key: "delete", label: "Delete kit…", group: "danger", icon: Trash2, danger: true }],
];

/** `Mark complete · Check by scanning… · Print label… · Book a repair… · New kit like this… · Force return… · ─ · Retire kit… / Reinstate · Delete kit…`. */
export function buildKitPageActions(ctx: KitPageCtx): ActionMenuSpec {
  return {
    items: PAGE_ITEMS.flatMap(([verb, item, applies]) => {
      const onSelect = ctx[verb];
      if (!onSelect || (applies && !applies(ctx))) return [];
      const confirm = verb === "onRetire" ? { title: `Retire ${ctx.label}?`, body: "The kit leaves the register and every picker. Its record and history are kept, and you can reinstate it.", confirmLabel: "Retire kit" } : undefined;
      return [{ ...item, onSelect, ...(confirm ? { confirm } : {}) }];
    }),
  };
}

/** A Contents row: `Open · ─ · Remove from kit…` (the asset itself is never deleted). */
export function buildKitMemberActions(ctx: { kind: "asset" | "bulk"; tag: string; onOpen?: () => void; onBookRepair?: () => void; onRemove?: () => void }): ActionMenuSpec {
  return {
    items: compact([
      ctx.onOpen && { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onBookRepair && ctx.kind === "asset" && { key: "repair", label: "Book a repair…", group: "organise", icon: Wrench, onSelect: ctx.onBookRepair },
      ctx.onRemove && {
        key: "remove",
        label: "Remove from kit…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onRemove,
        confirm: {
          title: `Remove ${ctx.tag} from the kit?`,
          body: ctx.kind === "asset" ? "The asset leaves this kit's membership. The asset itself is not deleted." : "The bulk item leaves this kit's membership. Bulk inventory itself is not deleted.",
          confirmLabel: "Remove from kit",
        },
      },
    ]),
  };
}

export function buildKitMemberBulkActions(onRemove?: () => void): BulkAction[] {
  if (!onRemove) return [];
  return [
    {
      key: "remove",
      label: (n) => `Remove ${n} from kit`,
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: onRemove,
      confirm: { title: "Remove the selected items from the kit?", body: "They leave this kit's membership. The assets themselves are not deleted.", confirmLabel: "Remove from kit" },
    },
  ];
}
