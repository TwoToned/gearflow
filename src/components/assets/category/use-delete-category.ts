"use client";

import { useCategoryWrites } from "@/hooks/use-category-writes";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

/**
 * The ONE category Delete, shared by the record page and the Categories list: models and kits become Uncategorised,
 * subcategories move up (`categoriesEditWrites.deleteNative`), and the toast carries the exact Undo. `after` runs once
 * the delete landed (the record page leaves for the parent).
 */
export function useDeleteCategory() {
  const writes = useCategoryWrites();
  return async (c: { id: string; name: string }, after?: () => void) => {
    try {
      const r = await writes.deleteMoving(c.id);
      announceListWrite({ title: `Deleted ${c.name}`, undoneTitle: `Restored ${c.name}`, performUndo: async () => void (await writes.undoDelete(c.id, r.auditId)) });
      after?.();
    } catch (e) {
      showError(e, { fallbackTitle: "Could not delete the category" });
    }
  };
}
