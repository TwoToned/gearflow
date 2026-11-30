"use client";

import * as React from "react";

import { CommentThreadPanel } from "@/components/collaboration/comment-thread-panel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { InlineLineItemPatch } from "@/lib/line-item-edit-payload";
import type { LineItemData } from "./equipment-row-types";
import { SaleSourceDialog, type SaleSourceChoice } from "./sale-source-dialog";
import { equipmentRowModel } from "@/lib/equipment-row-model";

/**
 * The two row verbs that only open a surface: `Comment` (the line's discussion thread, the same panel the badge
 * opens) and `Rename` (a custom line or a Project Group member; the same `description` patch the inline name uses).
 * Neither writes here: Comment posts through the panel, Rename through the tab's one inline-update closure.
 */
export function useEquipmentLineExtras({
  orgId,
  projectId,
  inlineUpdate,
  setSaleSource,
}: {
  orgId?: string;
  projectId: string;
  inlineUpdate: (item: LineItemData, patch: InlineLineItemPatch) => Promise<unknown>;
  /** The tab's one `setSaleSource` closure; absent = the member cannot move a sale to the fleet (no menu entry). */
  setSaleSource?: (id: string, choice: SaleSourceChoice) => Promise<unknown>;
}) {
  const [commentLineId, setCommentLineId] = React.useState<string | null>(null);
  const [renaming, setRenaming] = React.useState<LineItemData | null>(null);
  const [selling, setSelling] = React.useState<LineItemData | null>(null);

  const overlays = (
    <>
      {orgId && (
        <CommentThreadPanel
          orgId={orgId}
          entityType="project"
          entityId={projectId}
          targetType="lineItem"
          targetId={commentLineId ?? ""}
          triggerLabel=""
          noTrigger
          open={commentLineId != null}
          onOpenChange={(open) => {
            if (!open) setCommentLineId(null);
          }}
        />
      )}
      <RenameLineDialog item={renaming} onClose={() => setRenaming(null)} onSave={(item, name) => inlineUpdate(item, { field: "description", value: name })} />
      {setSaleSource && <SaleSourceDialog item={selling} onClose={() => setSelling(null)} onConfirm={(item, choice) => setSaleSource(item.id, choice)} />}
    </>
  );

  return {
    commentOn: orgId ? (item: LineItemData) => setCommentLineId(item.id) : undefined,
    renameLine: (item: LineItemData) => setRenaming(item),
    sellFromFleet: setSaleSource ? (item: LineItemData) => setSelling(item) : undefined,
    overlays,
  };
}

function RenameLineDialog({
  item,
  onClose,
  onSave,
}: {
  item: LineItemData | null;
  onClose: () => void;
  onSave: (item: LineItemData, name: string) => Promise<unknown>;
}) {
  const title = item ? equipmentRowModel(item).title : "";
  const [name, setName] = React.useState(title);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setName(title), [title, item?.id]);
  const trimmed = name.trim();
  const submit = async () => {
    if (!item || !trimmed || trimmed === title) return onClose();
    setBusy(true);
    try {
      await onSave(item, trimmed);
      onClose();
    } catch {
      // The write already toasted the reason; the dialog stays open so the name is not lost.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={item != null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Rename</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="space-y-4"
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} aria-label="Name" autoFocus />
          <DialogFooter>
            <Button type="button" variant="line" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !trimmed}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
