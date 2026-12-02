"use client";

import { useModelWrites } from "@/hooks/use-model-writes";
import { runBulk } from "@/lib/bulk-run";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

/** What a surface knows about a model row it archives in bulk (`isActive: false` = already archived, skipped). */
export interface ArchiveRow {
  id: string;
  name: string;
  isActive?: boolean | null;
}

/**
 * The model page's verbs that each toast with an exact Undo (UX Phase 12, D32): `Archive` and
 * `Restore` (Duplicate is the create sheet, `ModelSheet` mode `duplicate`, with its own Undo). Each Undo is the ONE guarded closure handed to `announceListWrite`,
 * and each reads its own audit row server-side (ids only), so it reverses exactly this write.
 * `archiveMany` is the Models list's bulk Archive: the SAME `archiveNative` per model (its own audit row and
 * `fieldEditUndo` snapshot), skipped rows named, and ONE Undo that reverses exactly the models THIS call
 * archived (a model changed since is left as it is and counted).
 * `onChanged` refreshes the page's one-shot read after the write and after its Undo.
 */
export function useModelVerbs({ onChanged }: { onChanged: () => void }) {
  const writes = useModelWrites();

  async function toggleArchive(id: string, name: string, archive: boolean) {
    try {
      const r = await (archive ? writes.archive(id) : writes.restore(id));
      onChanged();
      announceListWrite({
        title: `${archive ? "Archived" : "Restored"} ${name}`,
        undoneTitle: `${archive ? "Restored" : "Re-archived"} ${name}`,
        performUndo: r.undoable
          ? async () => {
              await writes.undoArchive(id, r.auditId);
              onChanged();
            }
          : undefined,
      });
    } catch (e) {
      showError(e, { fallbackTitle: archive ? "Couldn't archive the model" : "Couldn't restore the model" });
    }
  }

  async function archiveMany(rows: ArchiveRow[]) {
    const changed: { id: string; auditId: string }[] = [];
    const out = await runBulk(rows, {
      name: (r) => r.name,
      gate: (r) => (r.isActive === false ? "already archived" : null),
      apply: async (r) => {
        const res = await writes.archive(r.id);
        if (res.undoable) changed.push({ id: r.id, auditId: res.auditId });
      },
    });
    onChanged();
    announceListWrite({
      title: listWriteTitle(`Archived ${plural(out.done.length, "model")}`, out.skipped),
      undoneTitle: `Restored ${plural(changed.length, "model")}`,
      performUndo:
        changed.length === 0
          ? undefined
          : async () => {
              const results = await Promise.allSettled(changed.map((c) => writes.undoArchive(c.id, c.auditId)));
              onChanged();
              const failed = results.filter((r) => r.status === "rejected").length;
              if (failed > 0) return `${plural(changed.length - failed, "model")} restored, ${failed} had moved on and ${failed === 1 ? "was" : "were"} left as ${failed === 1 ? "it is" : "they are"}`;
            },
    });
  }

  return {
    archive: (id: string, name: string) => toggleArchive(id, name, true),
    restore: (id: string, name: string) => toggleArchive(id, name, false),
    archiveMany,
  };
}
