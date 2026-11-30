/**
 * The client sheet's Contacts rows (spec §9l): what the operator edited, as the ONE write
 * `clientContactWrites.applyChangesNative` takes (add / update with set + clear / remove / primary). Pure, so the row
 * editor and its tests share it; the server re-checks every rule (the one-of name, email or phone floor, the 50 cap).
 */
export const CONTACT_FIELDS = ["name", "role", "email", "phone"] as const;
type ContactField = (typeof CONTACT_FIELDS)[number];

export interface ContactRow {
  /** The stored contact's id, or a client-minted id for a row added in this sheet. */
  id: string;
  name: string;
  role: string;
  email: string;
  phone: string;
}

export interface ContactsChanges {
  add: Array<{ id: string } & Partial<Record<ContactField, string>>>;
  update: Array<{ contactId: string; set: Partial<Record<ContactField, string>>; clear: ContactField[] }>;
  remove: string[];
  primaryId?: string;
}

const trimmed = (v: string) => v.trim();

/** A row with nothing in it is not a contact: the editor's blank "add" row is simply dropped. */
export const isBlankContact = (r: ContactRow): boolean => CONTACT_FIELDS.every((f) => trimmed(r[f]) === "");

export function diffContacts(original: readonly ContactRow[], edited: readonly ContactRow[], primaryBefore: string | null, primaryAfter: string | null): ContactsChanges | null {
  const kept = edited.filter((r) => !isBlankContact(r));
  const before = new Map(original.map((r) => [r.id, r]));
  const keptIds = new Set(kept.map((r) => r.id));

  const add: ContactsChanges["add"] = kept
    .filter((r) => !before.has(r.id))
    .map((r) => ({ id: r.id, ...Object.fromEntries(CONTACT_FIELDS.filter((f) => trimmed(r[f]) !== "").map((f) => [f, trimmed(r[f])])) }));

  const update: ContactsChanges["update"] = [];
  for (const r of kept) {
    const was = before.get(r.id);
    if (!was) continue;
    const set: Partial<Record<ContactField, string>> = {};
    const clear: ContactField[] = [];
    for (const f of CONTACT_FIELDS) {
      const now = trimmed(r[f]);
      if (now === trimmed(was[f])) continue;
      if (now === "") clear.push(f);
      else set[f] = now;
    }
    if (clear.length > 0 || Object.keys(set).length > 0) update.push({ contactId: r.id, set, clear });
  }

  const remove = original.filter((r) => !keptIds.has(r.id)).map((r) => r.id);
  const primaryMoved = primaryAfter !== primaryBefore && primaryAfter != null && keptIds.has(primaryAfter);
  if (add.length === 0 && update.length === 0 && remove.length === 0 && !primaryMoved) return null;
  return { add, update, remove, ...(primaryMoved ? { primaryId: primaryAfter } : {}) };
}

/** `Pat Manager (PM)` for a toast or an aria label; the best word a row has. */
export const contactLabel = (r: ContactRow): string => trimmed(r.name) || trimmed(r.email) || trimmed(r.phone) || "contact";
