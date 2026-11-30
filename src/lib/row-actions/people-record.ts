import { Copy, ExternalLink, FileText, Receipt, Pencil, Package } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Row ⋯ and bulk verbs on the Client and Supplier record list tabs (UX fidelity, spec §9m, audit C7 / C8 /
 * S4). Pure: an omitted handler means the caller cannot do it, so the verb is ABSENT, never disabled; every
 * verb is a route or an existing write (the record invents none). `Copy` verbs touch the clipboard only.
 */
type Entry = ActionItem | false | undefined | null;
const compact = (entries: Entry[]): ActionItem[] => entries.filter((e): e is ActionItem => !!e);

// ─── Client Jobs ─────────────────────────────────────────────────────────

export interface ClientJobCtx {
  onOpen: () => void;
  onOpenEquipment?: () => void;
  onOpenFinance?: () => void;
  onCopyNumber: () => void;
}

/** `Open · Equipment · Finance · Copy job number`. */
export function buildClientJobActions(ctx: ClientJobCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onOpenEquipment && { key: "equipment", label: "Equipment", group: "edit", icon: Package, onSelect: ctx.onOpenEquipment },
      ctx.onOpenFinance && { key: "finance", label: "Finance", group: "edit", icon: Receipt, onSelect: ctx.onOpenFinance },
      { key: "copy", label: "Copy job number", group: "reporting", icon: Copy, onSelect: ctx.onCopyNumber },
    ]),
  };
}

/** `Copy 3 numbers`: the one bulk verb a list of read-only rows honestly has. */
export function buildCopyNumbersBulk(onCopy: () => void, noun = "numbers"): BulkAction[] {
  return [{ key: "copy", group: "reporting", icon: Copy, label: (n) => `Copy ${n} ${n === 1 ? noun.replace(/s$/, "") : noun}`, onSelect: onCopy }];
}

// ─── Client Quotes & invoices ────────────────────────────────────────────

export interface ClientMoneyCtx {
  /** Opens the job's Finance tab (it needs a job). */
  onOpenFinance?: () => void;
  /** Streams the STORED invoice bytes: only an issued, non-void invoice has one. */
  onOpenPdf?: () => void;
  onCopyNumber: () => void;
}

export function buildClientMoneyActions(ctx: ClientMoneyCtx): ActionMenuSpec {
  return {
    items: compact([
      ctx.onOpenFinance && { key: "finance", label: "Open in Finance", group: "edit", icon: ExternalLink, onSelect: ctx.onOpenFinance },
      ctx.onOpenPdf && { key: "pdf", label: "Open PDF", group: "documents", icon: FileText, onSelect: ctx.onOpenPdf },
      { key: "copy", label: "Copy number", group: "reporting", icon: Copy, onSelect: ctx.onCopyNumber },
    ]),
  };
}

// ─── Supplier Orders ─────────────────────────────────────────────────────

export interface SupplierOrderCtx {
  onOpen: () => void;
  /** Opens the order's own edit sheet (`?edit=1`); needs `supplier:update`. */
  onEdit?: () => void;
  onCopyNumber: () => void;
}

export function buildSupplierOrderRowActions(ctx: SupplierOrderCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onEdit && { key: "edit", label: "Edit order…", group: "edit", icon: Pencil, onSelect: ctx.onEdit },
      { key: "copy", label: "Copy order number", group: "reporting", icon: Copy, onSelect: ctx.onCopyNumber },
    ]),
  };
}
