"use client";

import { FileText } from "lucide-react";

import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useOptimisticAssetNotes } from "@/hooks/use-native-asset-writes";
import { useMediaWrites } from "@/hooks/use-media-writes";
import { CommentThreadBody } from "@/components/collaboration/comment-thread-panel";
import { MediaUploader, type MediaItem } from "@/components/media/media-uploader";
import { NotesEditor } from "@/components/ui/notes-editor";
import { isAssetPhotoCustom } from "@/lib/media-utils";
import { mediaTypeLabels, formatLabel } from "@/lib/status-labels";
import { cn, focusRing } from "@/lib/utils";

type Asset = NativeAssetDetail;

/** Files: this unit's photos (add, remove, set primary, as before) and the model's documents. */
export function FilesTab({ asset, photoUrl }: { asset: Asset; photoUrl: string | null }) {
  const media = useMediaWrites("asset");
  const photos = ((asset.media || []) as MediaItem[]).filter((m) => m.type === "PHOTO");
  const docs = ((asset.model?.media || []) as MediaItem[]).filter((m) => m.type !== "PHOTO");
  const custom = isAssetPhotoCustom(asset);
  return (
    <div className="space-y-8">
      <section aria-label="Photos">
        <h3 className="text-card-title font-bold text-ink">Photos</h3>
        <p className="mb-3 text-caption text-muted">
          {custom ? "Custom photo: remove it to go back to the model photo." : photoUrl ? "Showing the model photo. Upload one to override it." : "No photo yet."}
        </p>
        <MediaUploader
          entityType="asset"
          entityId={asset.id}
          accept="image/*"
          existingMedia={photos}
          onUploadComplete={async (f) => { await media.add({ parentId: asset.id, fileId: f.id, type: "PHOTO" }); }}
          onRemove={async (id) => { await media.remove(id); }}
          onSetPrimary={async (id) => { await media.setPrimary(asset.id, id); }}
        />
      </section>
      <section aria-label="Model documents">
        <h3 className="text-card-title font-bold text-ink">Model documents</h3>
        <p className="mb-2 text-caption text-muted">From {asset.model?.name ?? "this model"}. Manage them on the model page.</p>
        {docs.length === 0 ? <p className="text-table-cell text-muted">No documents attached to this model.</p> : (
          <ul>
            {docs.map((d) => (
              <li key={d.id} className="border-t border-line">
                <a href={d.file.url} target="_blank" rel="noopener noreferrer" className={cn("flex min-h-11 items-center gap-3 py-2 hover:bg-paper-2", focusRing)}>
                  <FileText className="size-4 text-muted" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-table-cell text-ink">{d.displayName || d.file.fileName}</span>
                  <span className="text-caption text-muted">{mediaTypeLabels[d.type] ?? formatLabel(d.type)} · {(d.file.fileSize / 1024).toFixed(0)} KB</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Notes: the note (its own tab owns it, the edit sheet does not) and the discussion on this unit. */
export function NotesTab({ asset, orgId }: { asset: Asset; orgId: string | undefined }) {
  const writes = useAssetWrites();
  const optimistic = useOptimisticAssetNotes(asset.id, orgId);
  return (
    <div className="space-y-6">
      <NotesEditor
        initialNotes={asset.notes || ""}
        onSave={optimistic.enabled ? optimistic.save : (notes) => writes.updateNotes(asset.id, notes)}
        placeholder="Add notes about this asset..."
      />
      {orgId ? (
        <section aria-label="Discussion" className="border-t border-line pt-4">
          <h3 className="mb-2 text-card-title font-bold text-ink">Discussion</h3>
          <CommentThreadBody orgId={orgId} entityType="asset" entityId={asset.id} enabled />
        </section>
      ) : null}
    </div>
  );
}
