import { Pencil, RotateCcw, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec } from "@/lib/primitives/types";

/**
 * Settings → Job types row ⋯: Rename… · Remove (red, last) for a type in the list; Restore for a removed one.
 * Absent, never disabled: no verbs without `orgSettings:update`, and the last type in the list can't be removed
 * (the server refuses it too, `LAST_JOB_TYPE`).
 */
export interface JobTypeRowTarget {
  label: string;
  archived: boolean;
  /** No other type is left in the list. */
  onlyOneLeft: boolean;
}

export interface JobTypeRowHandlers {
  rename: () => void;
  remove: () => void;
  restore: () => void;
}

export function buildJobTypeRowActions(t: JobTypeRowTarget, canEdit: boolean, h: JobTypeRowHandlers): ActionMenuSpec {
  if (!canEdit) return { items: [] };
  if (t.archived) return { items: [{ key: "restore", label: "Restore", group: "edit", icon: RotateCcw, onSelect: h.restore }] };
  const items: ActionItem[] = [{ key: "rename", label: "Rename…", group: "edit", icon: Pencil, onSelect: h.rename }];
  if (!t.onlyOneLeft) {
    items.push({
      key: "remove", label: "Remove…", group: "danger", icon: Trash2, danger: true, onSelect: h.remove,
      confirm: {
        title: `Remove ${t.label}?`,
        body: `${t.label} leaves the type picker. Jobs and templates that already have it keep it, and you can restore it later.`,
        confirmLabel: "Remove",
      },
    });
  }
  return { items };
}
