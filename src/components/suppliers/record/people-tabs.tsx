"use client";

import * as React from "react";
import { Pencil } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { RecordRows, type HealthItem } from "@/components/people/record-shell";
import { downloadUrl } from "@/lib/download-url";
import { buildContactRowActions, buildDownloadBulk, buildPeopleFileActions } from "@/lib/row-actions/people-record";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { fileSizeLabel } from "@/lib/file-size";
import { dayLabel } from "@/lib/list-views/people";
import { documentExpiry } from "../../../../convex/lib/supplierRecordCore";
import { ContactSheet, DocumentSheet } from "./record-sheets";
import type { ContactValues, DocumentValues } from "./use-supplier-record-writes";

/** The supplier record's `Contacts` and `Documents` tabs (UX Phase 13, B3). */
export interface ContactRow { id: string; name: string | null; role: string | null; email: string | null; phone: string | null; notes: string | null; isPrimary?: boolean }
export interface DocumentRow {
  id: string;
  name: string;
  kind: string | null;
  expiryDate: number | null;
  notes: string | null;
  file: { id: string; fileName: string; fileSize: number; mimeType: string; url: string } | null;
}

const DAY_MS = 86_400_000;
const contactLabel = (c: ContactRow) => c.name || c.email || c.phone || "contact";


// ─── Contacts ──────────────────────────────────────────────────────────────────────────

/** The page ⋯'s `Add contact…` / `Upload document…` land on the tab with `?add=1`: open the sheet at once (writers only). */
function useAddRequested(canUpdate: boolean): boolean {
  const params = useSearchParams();
  return canUpdate && params.get("add") === "1";
}

export function ContactsTab({
  contacts,
  canUpdate,
  onAdd,
  onEdit,
  onMakePrimary,
  onRemove,
}: {
  contacts: ContactRow[];
  canUpdate: boolean;
  onAdd: (v: ContactValues) => Promise<boolean>;
  onEdit: (id: string, v: ContactValues) => Promise<boolean>;
  onMakePrimary: (id: string, label: string) => Promise<boolean>;
  onRemove: (id: string, label: string) => Promise<boolean>;
}) {
  const [adding, setAdding] = React.useState(useAddRequested(canUpdate));
  const [editing, setEditing] = React.useState<ContactRow | null>(null);
  const menu = (c: ContactRow): ActionMenuSpec =>
    buildContactRowActions({ label: contactLabel(c), email: c.email, onEdit: canUpdate ? () => setEditing(c) : undefined, onMakePrimary: canUpdate && !c.isPrimary ? () => void onMakePrimary(c.id, contactLabel(c)) : undefined, onRemove: canUpdate ? () => void onRemove(c.id, contactLabel(c)) : undefined });
  return (
    <div>
      <RecordRows
        noun="contact"
        empty="No other contacts yet. The supplier's main contact is on Overview."
        action={canUpdate ? { label: "+ Add contact", onSelect: () => setAdding(true) } : undefined}
        footer={`${contacts.length} ${contacts.length === 1 ? "contact" : "contacts"}`}
        rows={contacts.map((c) => ({
          id: c.id,
          title: contactLabel(c),
          meta: [c.isPrimary ? "Primary" : null, c.role, c.email, c.phone],
          menu: menu(c),
        }))}
      />
      {adding ? <ContactSheet open onOpenChange={(o) => !o && setAdding(false)} onSave={onAdd} /> : null}
      {editing ? (
        <ContactSheet open onOpenChange={(o) => !o && setEditing(null)} initial={{ name: editing.name ?? "", role: editing.role ?? "", email: editing.email ?? "", phone: editing.phone ?? "", notes: editing.notes ?? "" }} onSave={(v) => onEdit(editing.id, v)} />
      ) : null}
    </div>
  );
}

// ─── Documents ─────────────────────────────────────────────────────────────────────────

/** A document's expiry as a status word (derived on read, never stored). */
function expiryStatus(d: { expiryDate: number | null }, now: number): StatusValue | undefined {
  const e = documentExpiry(d.expiryDate, now);
  if (e.state === "expired") return { label: "Expired", intent: "error" };
  if (e.state === "soon") return { label: e.days === 0 ? "Expires today" : `Expires in ${e.days}d`, intent: "warning" };
  return undefined;
}

/** Overview health rows: an expired or soon-to-expire document, each with its muted `Documents ›` action. */
export function documentHealthItems(docs: DocumentRow[], now: number, open: () => void): HealthItem[] {
  return docs.flatMap((d) => {
    const s = expiryStatus(d, now);
    if (!s) return [];
    return [{ key: `doc-${d.id}`, tone: s.intent === "error" ? ("error" as const) : ("warning" as const), text: `${d.name} ${s.label.toLowerCase()}`, action: { label: "Documents", onSelect: open } }];
  });
}

export function DocumentsTab({
  documents,
  now,
  canUpdate,
  onAdd,
  onEdit,
  onRemove,
}: {
  documents: DocumentRow[];
  now: number;
  canUpdate: boolean;
  onAdd: (v: DocumentValues, file: File) => Promise<boolean>;
  onEdit: (id: string, v: DocumentValues) => Promise<boolean>;
  onRemove: (id: string, name: string) => Promise<boolean>;
}) {
  const [adding, setAdding] = React.useState(useAddRequested(canUpdate));
  const [editing, setEditing] = React.useState<DocumentRow | null>(null);
  const byId = new Map(documents.map((d) => [d.id, d]));
  const menu = (d: DocumentRow): ActionMenuSpec => {
    const base = buildPeopleFileActions({
      label: d.name,
      removeCopy: { body: "This deletes the document and its file for good. It cannot be undone.", confirmLabel: "Delete document" },
      onOpen: d.file ? () => void window.open(d.file!.url, "_blank", "noopener") : undefined,
      onDownload: d.file ? () => downloadUrl(d.file!.url, d.file!.fileName) : undefined,
      onRemove: canUpdate ? () => void onRemove(d.id, d.name) : undefined,
    });
    // `Change expiry…` / `Edit…` sit between the file verbs and the red Remove.
    const edit = canUpdate ? [{ key: "edit", label: d.expiryDate != null ? "Change expiry…" : "Set expiry…", group: "edit" as const, icon: Pencil, kbd: "E", onSelect: () => setEditing(d) }] : [];
    const last = base.items.length - 1;
    const hasRemove = canUpdate && last >= 0;
    return { items: hasRemove ? [...base.items.slice(0, last), ...edit, base.items[last]] : [...base.items, ...edit] };
  };
  const soon = documents.filter((d) => ["soon", "expired"].includes(documentExpiry(d.expiryDate, now).state)).length;
  return (
    <div>
      <RecordRows
        noun="document"
        empty="No documents yet. Keep insurance and contracts here, with an expiry date."
        action={canUpdate ? { label: "Upload", onSelect: () => setAdding(true) } : undefined}
        bulk={(ids) => buildDownloadBulk(() => ids.forEach((id) => { const f = byId.get(id)?.file; if (f) downloadUrl(f.url, f.fileName); }))}
        bulkNoun="file"
        footer={`${documents.length} ${documents.length === 1 ? "file" : "files"}${soon ? ` · ${soon} expiring within 30 days` : ""}`}
        rows={documents.map((d) => ({
          id: d.id,
          title: d.name,
          meta: [d.kind, d.expiryDate != null ? `expires ${dayLabel(Math.floor(d.expiryDate / DAY_MS))}` : null, d.file ? fileSizeLabel(d.file.fileSize) : null],
          status: expiryStatus(d, now),
          menu: menu(d),
        }))}
      />
      {adding ? <DocumentSheet open onOpenChange={(o) => !o && setAdding(false)} onSave={(v, file) => (file ? onAdd(v, file) : Promise.resolve(false))} /> : null}
      {editing ? (
        <DocumentSheet open onOpenChange={(o) => !o && setEditing(null)} initial={{ name: editing.name, kind: editing.kind, expiryDate: editing.expiryDate, notes: editing.notes }} onSave={(v) => onEdit(editing.id, v)} />
      ) : null}
    </div>
  );
}
