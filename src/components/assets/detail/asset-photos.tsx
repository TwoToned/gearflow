"use client";

import { useRef, useState } from "react";
import { Camera, Upload } from "lucide-react";
import { toast } from "sonner";

import { ActionMenu } from "@/components/ui/action-menu";
import { AppImage } from "@/components/ui/app-image";
import { BulkBar } from "@/components/ui/bulk-bar";
import { MediaLightbox, useLightbox } from "@/components/media/media-lightbox";
import type { MediaItem } from "@/components/media/media-uploader";
import { useMediaWrites } from "@/hooks/use-media-writes";
import { plural } from "@/lib/list-write-toast";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import { buildAssetPhotoActions, buildAssetPhotoBulkActions } from "@/lib/row-actions/asset-photo";
import { showError } from "@/lib/show-error";
import { uploadMediaFile } from "@/lib/upload-media";
import { cn, focusRing } from "@/lib/utils";

const nameOf = (m: MediaItem) => m.displayName || m.file.fileName;

/** Downloads each file in turn through a plain anchor (the browser saves it; no zip, no server round trip). */
function download(items: MediaItem[]) {
  for (const m of items) {
    const a = document.createElement("a");
    a.href = m.file.url;
    a.download = m.file.fileName;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

/**
 * The unit's photos (A6): a two-column (phone) grid with a checkbox and a ⋯ on each, a bulk bar (`Set as photo` for one,
 * `Download n`, `Remove n`), and `Upload` · `Photo` (the phone camera) · or drop files. Every write is the existing media write
 * (`mediaWrites.addNative` / `setPrimaryNative` / `removeNative`); Remove deletes stored bytes, so it is confirmed and has no Undo.
 */
export function AssetPhotos({ assetId, photos, canEdit }: { assetId: string; photos: MediaItem[]; canEdit: boolean }) {
  const media = useMediaWrites("asset");
  const selection = useRowSelection(photos.map((p) => p.id));
  const { lightboxState, openLightbox, closeLightbox } = useLightbox();
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (list.length === 0) return void toast.error("Only photos can be added here");
    setBusy(true);
    try {
      for (const f of list) {
        const stored = await uploadMediaFile(f, "asset", assetId);
        await media.add({ parentId: assetId, fileId: stored.id, type: "PHOTO" });
      }
      toast.success(list.length === 1 ? "Photo added" : `${list.length} photos added`);
    } catch (e) {
      showError(e, { fallbackTitle: "Upload failed" });
    } finally {
      setBusy(false);
    }
  };
  const open = (m: MediaItem) => {
    const imgs = photos.map((p) => ({ url: p.file.url, alt: nameOf(p) }));
    openLightbox(imgs, Math.max(0, photos.findIndex((p) => p.id === m.id)));
  };
  const setPhoto = async (m: MediaItem) => {
    try { await media.setPrimary(assetId, m.id); toast.success(`${nameOf(m)} is now the photo`); } catch (e) { showError(e, { fallbackTitle: "Could not set the photo" }); }
  };
  const remove = async (ms: MediaItem[]) => {
    const failed: string[] = [];
    for (const m of ms) { try { await media.remove(m.id); } catch { failed.push(nameOf(m)); } }
    selection.clear();
    if (failed.length > 0) toast.error(`Could not remove ${failed.join(", ")}`);
    else toast.success(`Removed ${plural(ms.length, "photo")}`);
  };
  const chosen = () => photos.filter((p) => selection.isSelected(p.id));

  return (
    <div className="space-y-3" onDragOver={canEdit ? (e) => { e.preventDefault(); setDragging(true); } : undefined} onDragLeave={() => setDragging(false)}
      onDrop={canEdit ? (e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); } : undefined}>
      {canEdit ? (
        <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-table-cell", dragging && "rounded-md ring-2 ring-red")}>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={cn("inline-flex min-h-11 items-center gap-1.5 font-medium text-link hover:underline md:min-h-0", focusRing)}><Upload className="size-4" aria-hidden="true" />Upload</button>
          <button type="button" disabled={busy} onClick={() => cameraRef.current?.click()} className={cn("inline-flex min-h-11 items-center gap-1.5 font-medium text-link hover:underline md:min-h-0 md:hidden", focusRing)}><Camera className="size-4" aria-hidden="true" />Photo</button>
          <span className="text-muted">{busy ? "Uploading…" : "or drop files here"}</span>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden aria-label="Upload photos" onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden aria-label="Take a photo" onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />
        </div>
      ) : null}

      {photos.length === 0 ? <p className="text-table-cell text-muted">No photos on this unit yet.</p> : (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {photos.map((p) => {
            const on = selection.isSelected(p.id);
            const menu = buildAssetPhotoActions({ name: nameOf(p), isPrimary: !!p.isPrimary }, {
              onOpen: () => open(p),
              onDownload: () => download([p]),
              onSetPhoto: canEdit ? () => void setPhoto(p) : undefined,
              onRemove: canEdit ? () => void remove([p]) : undefined,
            });
            return (
              <li key={p.id} className={cn("group relative overflow-hidden rounded-md border bg-card", on ? "border-ink" : "border-line")}>
                <button type="button" onClick={() => open(p)} aria-label={`Open ${nameOf(p)}`} className={cn("block aspect-square w-full", focusRing)}>
                  <AppImage src={p.file.thumbnailUrl || p.file.url} alt={nameOf(p)} width={240} height={240} className="size-full object-cover" />
                </button>
                <button type="button" role="checkbox" aria-checked={on} aria-label={`Select ${nameOf(p)}`} onClick={(e) => selection.toggle(p.id, { shift: e.shiftKey })}
                  className={cn("absolute left-1.5 top-1.5 grid size-6 place-items-center rounded border bg-card/90 md:size-5", on ? "border-ink bg-ink text-paper" : "border-control-line", focusRing)}>
                  {on ? <span aria-hidden="true" className="text-[11px] leading-none">✓</span> : null}
                </button>
                <div className="absolute right-1 top-1 rounded bg-card/90"><ActionMenu spec={menu} label={`Actions for ${nameOf(p)}`} /></div>
                {p.isPrimary ? <span className="absolute bottom-1.5 left-1.5 rounded bg-card/90 px-1.5 py-0.5 text-badge font-semibold text-ink">Photo</span> : null}
              </li>
            );
          })}
        </ul>
      )}

      {selection.count > 0 ? (
        <BulkBar
          selection={selection}
          noun="photo"
          actions={buildAssetPhotoBulkActions({ onSetPhoto: canEdit ? () => void setPhoto(chosen()[0]) : undefined, onDownload: () => download(chosen()), onRemove: canEdit ? () => void remove(chosen()) : undefined }, selection.count)}
        />
      ) : null}
      <MediaLightbox images={lightboxState.images} initialIndex={lightboxState.index} open={lightboxState.open} onClose={closeLightbox} />
    </div>
  );
}
