"use client";

import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";

import type { NativeAssetDetail } from "@/lib/asset-detail-reconstruct";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useOptimisticAssetNotes } from "@/hooks/use-native-asset-writes";
import { CommentThreadBody } from "@/components/collaboration/comment-thread-panel";
import { ActionMenu } from "@/components/ui/action-menu";
import type { MediaItem } from "@/components/media/media-uploader";
import { useCanDo } from "@/lib/use-permissions";
import { buildModelDocActions } from "@/lib/row-actions/asset-photo";
import { AssetPhotos } from "./asset-photos";
import { NotesEditor } from "@/components/ui/notes-editor";
import { isAssetPhotoCustom } from "@/lib/media-utils";
import { mediaTypeLabels, formatLabel } from "@/lib/status-labels";
import { cn, focusRing } from "@/lib/utils";

type Asset = NativeAssetDetail;

/** Files: this unit's photos (a grid with select, ⋯ and a bulk bar) and the model's documents (rows with ⋯). */
export function FilesTab({ asset, photoUrl }: { asset: Asset; photoUrl: string | null }) {
  const router = useRouter();
  const canEdit = useCanDo("asset", "update");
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
        <AssetPhotos assetId={asset.id} photos={photos} canEdit={canEdit} />
      </section>
      <section aria-label="Model documents">
        <h3 className="text-card-title font-bold text-ink">Model documents</h3>
        <p className="mb-2 text-caption text-muted">From {asset.model?.name ?? "this model"}. Manage them on the model page.</p>
        {docs.length === 0 ? <p className="text-table-cell text-muted">No documents attached to this model.</p> : (
          <ul>
            {docs.map((d) => (
              <li key={d.id} className="flex items-center gap-1 border-t border-line">
                <a href={d.file.url} target="_blank" rel="noopener noreferrer" className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 hover:bg-paper-2", focusRing)}>
                  <FileText className="size-4 text-muted" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-table-cell text-ink">{d.displayName || d.file.fileName}</span>
                  <span className="text-caption text-muted">{mediaTypeLabels[d.type] ?? formatLabel(d.type)} · {(d.file.fileSize / 1024).toFixed(0)} KB</span>
                </a>
                <ActionMenu
                  label={`Actions for ${d.displayName || d.file.fileName}`}
                  spec={buildModelDocActions({
                    onOpen: () => window.open(d.file.url, "_blank", "noopener,noreferrer"),
                    onDownload: () => { const a = document.createElement("a"); a.href = d.file.url; a.download = d.file.fileName; a.rel = "noopener"; a.click(); },
                    onManage: asset.modelId ? () => router.push(`/assets/models/${asset.modelId}?tab=documents`) : undefined,
                  })}
                />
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
