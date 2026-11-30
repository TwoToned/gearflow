import { Pencil, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";
import { buildCrewCallActions, type CrewCallCtx } from "./crew-call";

/**
 * The crew record's row menus (UX fidelity, spec §9m). A call's verbs are the planner's ONE table
 * (`buildCrewCallActions` over `convex/lib/crewCallTransitions.ts`), so Offer / Confirm / Cancel never
 * diverge from the planner; this only adds the record's own `Remove from job…` (an existing delete write).
 * A verb whose handler is absent (no permission) is ABSENT, never disabled; red verbs go last.
 */
export interface CrewRecordCallCtx extends CrewCallCtx {
  onRemove?: () => void;
}

export function buildCrewRecordCallActions(row: { status?: string | null; title: string }, ctx: CrewRecordCallCtx): ActionMenuSpec {
  const base = buildCrewCallActions(row, { ...ctx, onOpenPerson: undefined });
  const remove: ActionItem[] = ctx.onRemove
    ? [{
        key: "remove",
        label: "Remove from job…",
        group: "danger",
        icon: Trash2,
        danger: true,
        onSelect: ctx.onRemove,
        confirm: {
          title: `Remove ${row.title} from the job?`,
          body: "The call is deleted with its shifts. Timesheets already logged for it stay as they are. This can't be undone.",
          confirmLabel: "Remove from job",
        },
      }]
    : [];
  return { items: [...base.items, ...remove] };
}

/** An availability block's ⋯: Edit… (an exact Undo), then Remove… (red, confirmed). */
export function buildAvailabilityBlockActions(row: { title: string }, ctx: { onEdit?: () => void; onRemove?: () => void }): ActionMenuSpec {
  const items: ActionItem[] = [];
  if (ctx.onEdit) items.push({ key: "edit", label: "Edit…", group: "edit", icon: Pencil, onSelect: ctx.onEdit });
  if (ctx.onRemove) {
    items.push({
      key: "remove",
      label: "Remove…",
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: ctx.onRemove,
      confirm: {
        title: `Remove the block ${row.title}?`,
        body: "The block leaves the planner. Calls they already hold are not affected.",
        confirmLabel: "Remove block",
      },
    });
  }
  return { items };
}
