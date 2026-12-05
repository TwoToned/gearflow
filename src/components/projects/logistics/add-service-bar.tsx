"use client";

/**
 * Logistics' `AddBar` (spec 5.5, 8): chips Delivery - Pickup - Call - Labour -
 * Misc; typing narrows them and searches the org's service templates. Enter
 * adds with smart defaults (the type's day from the job window, the venue,
 * a template's own defaults); a second Enter opens today's service dialog.
 * `Call` is a one-level choice (Bump in, Bump out), never a silent default.
 * It replaces `Add service` as the entry point; it owns no data.
 */
import * as React from "react";
import { Plus } from "lucide-react";

import { AddBar, AddBarCommand, type AddBarResult } from "@/components/ui/add-bar";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { Button } from "@/components/ui/button";
import type { ServiceType } from "@/lib/logistics-model";
import { TYPE_WORDS } from "@/lib/logistics-model";

export interface ServiceTemplateLite {
  id: string;
  type: ServiceType;
  title: string;
  isActive?: boolean;
}

const KINDS = [
  { key: "delivery", label: "Delivery" },
  { key: "pickup", label: "Pickup" },
  { key: "call", label: "Call" },
  { key: "clientpickup", label: "Client pick up" },
  { key: "clientdropoff", label: "Client drop off" },
  { key: "labour", label: "Labour" },
  { key: "misc", label: "Misc" },
];

const KIND_TYPES: Record<string, ServiceType[]> = {
  delivery: ["DELIVERY"],
  pickup: ["PICKUP"],
  call: ["BUMP_IN", "BUMP_OUT"],
  clientpickup: ["CLIENT_PICKUP"],
  clientdropoff: ["CLIENT_DROPOFF"],
  labour: ["LABOUR"],
  misc: ["MISC"],
};

const kindOf = (t: ServiceType): string => Object.keys(KIND_TYPES).find((k) => KIND_TYPES[k].includes(t)) ?? "misc";

/** The result id encodes what to create: `type:BUMP_IN` or `tpl:<templateId>`. */
export function parseResultId(id: string): { type: ServiceType } | { templateId: string } {
  return id.startsWith("tpl:") ? { templateId: id.slice(4) } : { type: id.slice(5) as ServiceType };
}

export function serviceResults(
  query: string,
  kind: string | null,
  templates: ServiceTemplateLite[],
): AddBarResult[] {
  const q = query.trim().toLowerCase();
  const types = kind ? KIND_TYPES[kind] ?? [] : Object.values(KIND_TYPES).flat();
  const fixed = types.map((t) => ({ id: "type:" + t, kind: kindOf(t), title: TYPE_WORDS[t], subtitle: "New service" }));
  const tpl = templates
    .filter((t) => t.isActive !== false && (!kind || kindOf(t.type) === kind))
    .map((t) => ({ id: "tpl:" + t.id, kind: kindOf(t.type), title: t.title, subtitle: "Template · " + TYPE_WORDS[t.type] }));
  return [...fixed, ...tpl].filter((r) => !q || r.title.toLowerCase().includes(q));
}

type AddServiceProps = {
  templates: ServiceTemplateLite[];
  onAdd: (r: AddBarResult) => void | Promise<void>;
  onOpenEditor: (r: AddBarResult) => void;
  disabled?: boolean;
};

const PLACEHOLDER = "Add a delivery, call, labour or template...";

export function AddServiceBar({ templates, onAdd, onOpenEditor, className, disabled }: AddServiceProps & { className?: string }) {
  return (
    <AddBar
      className={className}
      kinds={KINDS}
      disabled={disabled}
      phoneLabel="Add service"
      placeholder={PLACEHOLDER}
      search={async (q, kind) => serviceResults(q, kind, templates)}
      onAdd={onAdd}
      onOpenEditor={onOpenEditor}
    />
  );
}

/**
 * Phone: the solid red `+ Add service` bar pinned above the bottom nav (the same
 * `PinnedAboveBottomNav` dock as the Equipment tab's `+ Add line`), opening the
 * SAME command in the shared bottom sheet. The tab pads its own bottom so the
 * last row is never under it.
 */
export function AddServicePhoneBar({ templates, onAdd, onOpenEditor, disabled }: AddServiceProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <PinnedAboveBottomNav>
        <Button type="button" variant="primary" className="w-full" disabled={disabled} onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" />
          Add service
        </Button>
      </PinnedAboveBottomNav>
      <BottomSheet open={open} onOpenChange={setOpen} title="Add service">
        <div className="px-4 pb-2">
          <AddBarCommand
            kinds={KINDS}
            disabled={disabled}
            placeholder={PLACEHOLDER}
            search={async (q, kind) => serviceResults(q, kind, templates)}
            onAdd={onAdd}
            onOpenEditor={onOpenEditor}
            autoFocus
            onDone={() => setOpen(false)}
          />
        </div>
      </BottomSheet>
    </>
  );
}
