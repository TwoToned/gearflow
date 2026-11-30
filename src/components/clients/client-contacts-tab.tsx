"use client";

import { useState } from "react";
import { toast } from "sonner";

import { RecordRows, type RecordRow } from "@/components/people/record-rows";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useClientContactWrites } from "@/hooks/use-client-contact-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { buildContactRowActions } from "@/lib/row-actions/people-record";
import type { ClientContactFormValues } from "@/lib/validations/client-contact";

export interface ClientContactRow {
  id: string;
  name?: string | null;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  notes?: string | null;
  isPrimary?: boolean | null;
}

const emptyDraft: ClientContactFormValues = { name: "", role: "", email: "", phone: "", notes: "" };
const labelOf = (c: ClientContactRow) => c.name || c.email || c.phone || "contact";

/** Add/edit dialog: shared shape for both flows, `contact` null means "add new". */
function ContactDialog({ contact, onClose, onSave, saving }: { contact: ClientContactRow | null; onClose: () => void; onSave: (values: ClientContactFormValues) => void; saving: boolean }) {
  const [draft, setDraft] = useState<ClientContactFormValues>(
    contact ? { name: contact.name ?? "", role: contact.role ?? "", email: contact.email ?? "", phone: contact.phone ?? "", notes: contact.notes ?? "" } : emptyDraft,
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{contact ? "Edit contact" : "Add contact"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-2">
            <Label htmlFor="cc-name">Name</Label>
            <Input id="cc-name" value={draft.name ?? ""} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Contact person" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="cc-role">Role</Label>
            <Input id="cc-role" value={draft.role ?? ""} onChange={(e) => setDraft((d) => ({ ...d, role: e.target.value }))} placeholder="e.g. Ops Manager" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cc-email">Email</Label>
              <Input id="cc-email" type="email" value={draft.email ?? ""} onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))} placeholder="email@example.com" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cc-phone">Phone</Label>
              <Input id="cc-phone" value={draft.phone ?? ""} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} placeholder="+61 400 000 000" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="cc-notes">Notes</Label>
            <Textarea id="cc-notes" value={draft.notes ?? ""} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} placeholder="Any additional notes" rows={2} />
          </div>
          {!draft.name && !draft.email && !draft.phone && <p className="text-caption text-muted">Provide at least a name, email, or phone number.</p>}
          <DialogFooter>
            <Button loading={saving} disabled={!draft.name && !draft.email && !draft.phone} onClick={() => onSave(draft)}>
              Save
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Client Contacts (spec §9m, C9): a record list, a row per contact (name, role · email · phone, `Primary` dot-word),
 * row ⋯ `Edit… · Make primary · Email · Remove…`, `+ Add contact`. Every verb is the existing
 * `clientContactWrites` mutation. Without `client:update` the rows are read-only (no ⋯, no add). A client with no
 * contact rows falls back to its legacy embedded contact as one read-only row.
 */
export function ClientContactsTab({ clientId, contacts, legacy, canUpdate }: { clientId: string; contacts: ClientContactRow[]; legacy: { contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null }; canUpdate: boolean }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ClientContactRow | null>(null);
  const writes = useClientContactWrites();
  const fail = (e: Error) => toast.error(e.message);
  const add = useServerMutation({ mutationFn: (v: ClientContactFormValues) => writes.add(clientId, v), onSuccess: () => { toast.success("Contact added"); setAdding(false); }, onError: fail });
  const update = useServerMutation({
    mutationFn: (v: ClientContactFormValues) => { if (!editing) throw new Error("Nothing to edit"); return writes.update(clientId, editing.id, v); },
    onSuccess: () => { toast.success("Contact updated"); setEditing(null); },
    onError: fail,
  });
  const remove = useServerMutation({ mutationFn: (id: string) => writes.remove(clientId, id), onSuccess: () => toast.success("Contact removed"), onError: fail });
  const makePrimary = useServerMutation({ mutationFn: (id: string) => writes.setPrimary(clientId, id), onSuccess: () => toast.success("Primary contact updated"), onError: fail });

  const source: ClientContactRow[] = contacts.length === 0 && (legacy.contactName || legacy.contactEmail || legacy.contactPhone)
    ? [{ id: "legacy", name: legacy.contactName, email: legacy.contactEmail, phone: legacy.contactPhone, isPrimary: true }]
    : contacts;
  const rows: RecordRow[] = source.map((c) => ({
    id: c.id,
    title: labelOf(c),
    meta: [c.role, c.email, c.phone],
    status: c.isPrimary ? { label: "Primary", intent: "success" } : undefined,
    menu: c.id === "legacy" ? undefined : buildContactRowActions({
      label: labelOf(c),
      email: c.email,
      onEdit: canUpdate ? () => setEditing(c) : undefined,
      onMakePrimary: canUpdate && !c.isPrimary ? () => makePrimary.mutate(c.id) : undefined,
      onRemove: canUpdate ? () => remove.mutate(c.id) : undefined,
    }),
  }));
  return (
    <>
      <RecordRows
        noun="contact"
        empty="No contacts yet. Add the people who book, approve and pay."
        rows={rows}
        action={canUpdate ? { label: "+ Add contact", onSelect: () => setAdding(true) } : undefined}
        footer={`${source.length} ${source.length === 1 ? "contact" : "contacts"}${source.some((c) => c.isPrimary) ? " · one is primary" : ""}`}
      />
      {adding ? <ContactDialog contact={null} onClose={() => setAdding(false)} onSave={(v) => add.mutate(v)} saving={add.isPending} /> : null}
      {editing ? <ContactDialog key={editing.id} contact={editing} onClose={() => setEditing(null)} onSave={(v) => update.mutate(v)} saving={update.isPending} /> : null}
    </>
  );
}
