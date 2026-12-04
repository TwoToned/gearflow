import { Download, ExternalLink, ImageIcon, Trash2 } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * The asset Files tab's photo ⋯ and bulk verbs (A6): Open · Set as photo · Download · Remove. `Remove` DELETES the
 * stored file, so it is a confirmed delete with NO Undo (an Undo never deletes or restores stored bytes, the job Files rule).
 * A verb with no handler is ABSENT (a viewer gets Open and Download only); `Set as photo` is absent on the photo that already is it.
 */
export interface AssetPhotoHandlers {
  onOpen: () => void;
  onDownload: () => void;
  onSetPhoto?: () => void;
  onRemove?: () => void;
}

export function buildAssetPhotoActions(photo: { name: string; isPrimary: boolean }, h: AssetPhotoHandlers): ActionMenuSpec {
  const items: ActionItem[] = [{ key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: h.onOpen }];
  if (h.onSetPhoto && !photo.isPrimary) items.push({ key: "set", label: "Set as photo", group: "edit", icon: ImageIcon, onSelect: h.onSetPhoto });
  items.push({ key: "download", label: "Download", group: "edit", icon: Download, onSelect: h.onDownload });
  if (h.onRemove) {
    items.push({
      key: "remove",
      label: "Remove",
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: h.onRemove,
      confirm: { title: `Remove “${photo.name}”?`, body: "The photo is deleted from this unit and from storage. This cannot be undone.", confirmLabel: "Remove photo" },
    });
  }
  return { items };
}

/** A model document listed on the unit's Files tab: Open · Download · `Manage on the model` (they are edited there, never here). */
export function buildModelDocActions(h: { onOpen: () => void; onDownload: () => void; onManage?: () => void }): ActionMenuSpec {
  return {
    items: [
      { key: "open", label: "Open", group: "edit", icon: ExternalLink, onSelect: h.onOpen },
      { key: "download", label: "Download", group: "edit", icon: Download, onSelect: h.onDownload },
      ...(h.onManage ? [{ key: "manage", label: "Manage on the model", group: "organise" as const, onSelect: h.onManage }] : []),
    ],
  };
}

export interface AssetPhotoBulkHandlers {
  onSetPhoto?: () => void;
  onDownload: () => void;
  onRemove?: () => void;
}

/** `Set as photo` only for ONE selected photo (a unit has one photo); `Download n`; `Remove n` (confirmed, no Undo). */
export function buildAssetPhotoBulkActions(h: AssetPhotoBulkHandlers, count: number): BulkAction[] {
  const actions: (BulkAction | false)[] = [
    !!h.onSetPhoto && count === 1 && { key: "set", label: () => "Set as photo", group: "edit", icon: ImageIcon, onSelect: h.onSetPhoto },
    { key: "download", label: (n) => `Download ${n}`, group: "edit", icon: Download, onSelect: h.onDownload },
    !!h.onRemove && {
      key: "remove",
      label: (n) => `Remove ${n}`,
      group: "danger",
      icon: Trash2,
      danger: true,
      onSelect: h.onRemove,
      confirm: { title: "Remove the selected photos?", body: "They are deleted from this unit and from storage. This cannot be undone.", confirmLabel: "Remove photos" },
    },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}
