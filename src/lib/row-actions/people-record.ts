import { CalendarPlus, Copy, CopyPlus, Download, PackageCheck, ExternalLink, FileText, Mail, Package, Pencil, Receipt, Star, Trash2 } from "lucide-react";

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
  /** Absent unless the order is on hire (a SUBHIRE received and not yet returned) and the caller may update. */
  onExtendHire?: () => void;
  onMarkReturned?: () => void;
  /** Absent without `supplier:create`: a copy is a new order. */
  onDuplicate?: () => void;
  onCopyNumber: () => void;
}

export function buildSupplierOrderRowActions(ctx: SupplierOrderCtx): ActionMenuSpec {
  return {
    items: compact([
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onEdit && { key: "edit", label: "Edit order…", group: "edit", icon: Pencil, onSelect: ctx.onEdit },
      ctx.onExtendHire && { key: "extend", label: "Extend hire…", group: "edit", icon: CalendarPlus, onSelect: ctx.onExtendHire },
      ctx.onMarkReturned && { key: "return", label: "Mark returned…", group: "edit", icon: PackageCheck, onSelect: ctx.onMarkReturned },
      ctx.onDuplicate && { key: "duplicate", label: "Duplicate order", group: "organise", icon: CopyPlus, onSelect: ctx.onDuplicate },
      { key: "copy", label: "Copy order number", group: "reporting", icon: Copy, onSelect: ctx.onCopyNumber },
    ]),
  };
}

/** A sub-hire row's ⋯: `Open order · Open job` (routes only; an absent target is an absent verb). */
export function buildSubHireRowActions(ctx: { onOpenOrder?: () => void; onOpenJob?: () => void }): ActionMenuSpec {
  return {
    items: compact([
      ctx.onOpenOrder && { key: "order", label: "Open order", group: "edit", icon: ExternalLink, onSelect: ctx.onOpenOrder },
      ctx.onOpenJob && { key: "job", label: "Open job", group: "edit", icon: Package, onSelect: ctx.onOpenJob },
    ]),
  };
}

// ─── Contacts and files (client, supplier, order) ────────────────────────

interface ContactRowCtx {
  /// Absent without `update`: the contact can only be read.
  onEdit?: () => void;
  /// Absent for the primary contact already, or when the record has no primary write (a supplier).
  onMakePrimary?: () => void;
  email?: string | null;
  onRemove?: () => void;
  label: string;
}

/** `Edit… · Make primary · Email · Remove…` (red last, confirmed). Email is the user's own mail client. */
export function buildContactRowActions(ctx: ContactRowCtx): ActionMenuSpec {
  return {
    items: compact([
      ctx.onEdit && { key: "edit", label: "Edit…", group: "edit", icon: Pencil, kbd: "E", onSelect: ctx.onEdit },
      ctx.onMakePrimary && { key: "primary", label: "Make primary", group: "edit", icon: Star, onSelect: ctx.onMakePrimary },
      !!ctx.email && { key: "email", label: "Email", group: "reporting", icon: Mail, onSelect: () => { window.location.href = `mailto:${ctx.email}`; } },
      ctx.onRemove && {
        key: "remove", label: "Remove…", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onRemove,
        confirm: { title: `Remove ${ctx.label}?`, body: "The contact is removed from this record. Its jobs, quotes and invoices are not affected.", confirmLabel: "Remove contact" },
      },
    ]),
  };
}

interface PeopleFileCtx {
  onOpen?: () => void;
  onDownload?: () => void;
  /// Absent without `update`. Deleting a stored file has no Undo.
  onRemove?: () => void;
  label: string;
  /** Wording for a record whose file is a document with a row of its own (`Delete document`). */
  removeCopy?: { body: string; confirmLabel: string };
}

/** `Open · Download · Remove…` (red last, confirmed; removing a stored file cannot be undone). */
export function buildPeopleFileActions(ctx: PeopleFileCtx): ActionMenuSpec {
  return {
    items: compact([
      ctx.onOpen && { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: ctx.onOpen },
      ctx.onDownload && { key: "download", label: "Download", group: "edit", icon: Download, onSelect: ctx.onDownload },
      ctx.onRemove && {
        key: "remove", label: "Remove…", group: "danger", icon: Trash2, danger: true, onSelect: ctx.onRemove,
        confirm: { title: `Remove ${ctx.label}?`, body: ctx.removeCopy?.body ?? "The file is deleted from this record and from storage. This cannot be undone.", confirmLabel: ctx.removeCopy?.confirmLabel ?? "Remove file" },
      },
    ]),
  };
}

/** `Download 3`: the one bulk verb on a files list. */
export function buildDownloadBulk(onDownload: () => void): BulkAction[] {
  return [{ key: "download", group: "reporting", icon: Download, label: (n) => `Download ${n}`, onSelect: onDownload }];
}
