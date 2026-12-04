"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { useClientWrites } from "@/hooks/use-native-client-writes";
import { useLocationWrites } from "@/hooks/use-location-writes";
import { useSheetAnnounce } from "@/components/people/sheets/use-sheet-announce";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

/**
 * The wizard's inline `New client` / `New location` panels (prototype `newClientHtml` / `newLocHtml`, spec 7c.6),
 * opened under the field they fill. They replace the QuickCreate dialogs and add NO write path: the create is the
 * People sheets' own (`useClientWrites().create`, `useLocationWrites().create`) and the toast carries their exact
 * Undo (`peopleCreateUndo.undoCreateNative` / `locationsWrites.undoCreate`). `onCreated` fills the field;
 * `onUndone` clears it again, so the job never keeps a pointer at a record the Undo just removed.
 */
const PANEL = "mt-2 flex flex-col gap-3 rounded-[var(--r)] border border-line bg-paper-2 p-3";
const LABEL = "flex flex-col gap-1 text-caption text-muted";

const CLIENT_TYPES = [
  ["COMPANY", "Company"],
  ["INDIVIDUAL", "Individual"],
  ["VENUE", "Venue"],
  ["PRODUCTION_COMPANY", "Production company"],
] as const;

interface PanelProps {
  onCreated: (id: string) => void;
  onUndone: (id: string) => void;
  onCancel: () => void;
}

export function InlineNewClient({ onCreated, onUndone, onCancel }: PanelProps) {
  const writes = useClientWrites();
  const announce = useSheetAnnounce("client");
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState<(typeof CLIENT_TYPES)[number][0]>("COMPANY");
  const [contactName, setContactName] = React.useState("");
  const [contactEmail, setContactEmail] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const create = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      const saved = await writes.create({ name: name.trim(), type, contactName: contactName || undefined, contactEmail: contactEmail || undefined });
      announce.created("client", name.trim(), saved, { onUndone: () => onUndone(saved.id) });
      onCreated(saved.id);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not create the client" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={PANEL} role="group" aria-label="New client">
      <p className="text-overline font-semibold uppercase tracking-wide text-muted">New client</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Name
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme Productions"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void create();
              }
            }}
          />
        </label>
        <label className={LABEL}>
          Type
          <NativeSelect value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            {CLIENT_TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={LABEL}>
          Contact name
          <Input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Primary contact person" />
        </label>
        <label className={LABEL}>
          Contact email
          <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="email@example.com" />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="line" loading={saving} disabled={!name.trim()} onClick={() => void create()}>
          Create client
        </Button>
        <button type="button" onClick={onCancel} className="text-ui-text text-muted hover:text-ink">
          Cancel
        </button>
      </div>
    </div>
  );
}

export function InlineNewLocation({ onCreated, onUndone, onCancel }: PanelProps) {
  const writes = useLocationWrites();
  const [name, setName] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const create = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      // A job's location is where it happens: a venue (the People sheet's own default for the rest of the form).
      const r = await writes.create({ name: name.trim(), type: "VENUE", parentId: null });
      announceListWrite({
        title: `Created ${name.trim()}`,
        undoneTitle: `Removed ${name.trim()}`,
        performUndo: async () => {
          await writes.undoCreate(r.id, r.auditId);
          onUndone(r.id);
        },
      });
      onCreated(r.id);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not create the location" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={PANEL} role="group" aria-label="New location">
      <p className="text-overline font-semibold uppercase tracking-wide text-muted">New location</p>
      <label className={LABEL}>
        Name
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Town Hall · Main Hall"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void create();
            }
          }}
        />
      </label>
      <div className="flex items-center gap-3">
        <Button type="button" size="sm" variant="line" loading={saving} disabled={!name.trim()} onClick={() => void create()}>
          Create location
        </Button>
        <button type="button" onClick={onCancel} className="text-ui-text text-muted hover:text-ink">
          Cancel
        </button>
      </div>
    </div>
  );
}
