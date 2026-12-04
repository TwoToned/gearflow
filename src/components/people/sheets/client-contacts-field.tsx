"use client";

import * as React from "react";
import { createId } from "@paralleldrive/cuid2";
import { Plus, X } from "lucide-react";

import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { contactLabel, diffContacts, type ContactRow, type ContactsChanges } from "@/lib/client-contacts-edit";

/**
 * The editor state for the client sheet's Contacts rows: the stored rows once they arrive (the baseline the diff is
 * computed against), the operator's edited rows, and which one is primary. `changes()` is what the ONE contacts write
 * takes, or null when nothing changed.
 */
export function useContactsEditor(orgId: string | undefined, clientId: string | undefined) {
  const stored = useAuthedQuery(api.clientContacts.forClient, orgId && clientId ? { orgId, clientId } : "skip");
  const original = React.useMemo<ContactRow[] | undefined>(
    () => stored?.map((c) => ({ id: c.id, name: c.name ?? "", role: c.role ?? "", email: c.email ?? "", phone: c.phone ?? "" })),
    [stored],
  );
  const originalPrimary = stored?.find((c) => c.isPrimary)?.id ?? null;
  const [rows, setRows] = React.useState<ContactRow[] | null>(null);
  const [primary, setPrimary] = React.useState<string | null>(null);
  // Seed ONCE per client when the stored rows arrive: a later live update must not overwrite what is being typed.
  const seeded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!original || !clientId || seeded.current === clientId) return;
    seeded.current = clientId;
    setRows(original);
    setPrimary(originalPrimary);
  }, [original, originalPrimary, clientId]);

  return {
    loaded: rows !== null,
    rows: rows ?? [],
    primary,
    setRows,
    setPrimary,
    changes: (): ContactsChanges | null => (original && rows ? diffContacts(original, rows, originalPrimary, primary) : null),
  };
}

type Editor = ReturnType<typeof useContactsEditor>;

const FIELDS = [
  { key: "name", label: "Name", placeholder: "Name" },
  { key: "role", label: "Role", placeholder: "Role" },
  { key: "email", label: "Email", placeholder: "email@example.com" },
  { key: "phone", label: "Phone", placeholder: "Phone" },
] as const;

/** One row per contact (name, role, email, phone), a primary radio, a remove, and `Add contact`. */
export function ClientContactsField({ editor }: { editor: Editor }) {
  const { rows, setRows, primary, setPrimary } = editor;
  const patch = (id: string, key: (typeof FIELDS)[number]["key"], value: string) =>
    setRows((rs) => (rs ?? []).map((r) => (r.id === id ? { ...r, [key]: value } : r)));
  const remove = (id: string) => {
    setRows((rs) => (rs ?? []).filter((r) => r.id !== id));
    if (primary === id) setPrimary(null);
  };
  return (
    <div className="space-y-3">
      {!editor.loaded ? <p className="text-caption text-muted">Loading contacts…</p> : null}
      {rows.map((r) => (
        <div key={r.id} className="grid grid-cols-[1fr_auto] gap-2 rounded-[var(--r)] border border-line p-3 sm:grid-cols-[repeat(4,1fr)_auto_auto]">
          {FIELDS.map((f) => (
            <Input key={f.key} value={r[f.key]} onChange={(e) => patch(r.id, f.key, e.target.value)} placeholder={f.placeholder} aria-label={`${f.label} of ${contactLabel(r)}`} type={f.key === "email" ? "email" : "text"} />
          ))}
          <label className="flex min-h-9 items-center gap-1.5 text-caption text-muted">
            <input type="radio" name="primary-contact" checked={primary === r.id} onChange={() => setPrimary(r.id)} aria-label={`Primary: ${contactLabel(r)}`} />
            Primary
          </label>
          <button type="button" aria-label={`Remove ${contactLabel(r)}`} onClick={() => remove(r.id)} className="flex size-9 items-center justify-center rounded-[var(--r)] text-muted hover:text-ink">
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      ))}
      <Button type="button" variant="line" size="sm" disabled={!editor.loaded} onClick={() => setRows((rs) => [...(rs ?? []), { id: createId(), name: "", role: "", email: "", phone: "" }])}>
        <Plus aria-hidden="true" className="size-4" /> Add contact
      </Button>
    </div>
  );
}
