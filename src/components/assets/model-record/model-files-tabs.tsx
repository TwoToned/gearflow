"use client";

import * as React from "react";
import { toast } from "sonner";

import { ActionMenu } from "@/components/ui/action-menu";
import { BulkBar } from "@/components/ui/bulk-bar";
import { Checkbox } from "@/components/ui/checkbox";
import { LineRowList, visibleRowIds } from "@/components/ui/line-row";
import { StatusWord } from "@/components/ui/status-word";
import { AppImage } from "@/components/ui/app-image";
import type { MediaItem } from "@/components/media/media-uploader";
import { useMediaWrites } from "@/hooks/use-media-writes";
import { useCanDo } from "@/lib/use-permissions";
import { useRowSelection } from "@/lib/primitives/use-row-selection";
import type { LineRowData } from "@/lib/primitives/types";
import { buildModelFileActions, buildModelFileBulkActions } from "@/lib/row-actions/model-tabs";
import { showError } from "@/lib/show-error";
import { plural } from "@/lib/list-write-toast";
import { cn } from "@/lib/utils";
import { linkBtn } from "./model-facts";
import { useReportSelection } from "./use-model-record";

const sizeText = (b: number) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const nameOf = (m: MediaItem) => m.displayName || m.file.fileName;

function download(m: MediaItem) {
  const a = document.createElement("a");
  a.href = m.file.url;
  a.download = m.file.fileName;
  a.click();
}
const open = (m: MediaItem) => window.open(m.file.url, "_blank", "noopener");

/** Upload goes through the same `/api/uploads` route the old uploader used, then attaches the file to the model. */
function useModelFiles(modelId: string, type: "PHOTO" | "MANUAL", accept: string, onChanged: () => void) {
  const media = useMediaWrites("model");
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  async function upload(files: FileList | File[]) {
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("file", file);
        form.append("folder", "models");
        form.append("entityId", modelId);
        const res = await fetch("/api/uploads", { method: "POST", body: form });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
        const f = (await res.json()) as { id: string };
        await media.add({ parentId: modelId, fileId: f.id, type });
      }
      onChanged();
      toast.success("File uploaded");
    } catch (e) {
      showError(e, { fallbackTitle: "Upload failed" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(ids: string[]) {
    try {
      for (const id of ids) await media.remove(id);
      onChanged();
      toast.success(`Removed ${plural(ids.length, "file")}`);
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't remove" });
    }
  }

  const picker = <input ref={input} type="file" hidden multiple accept={accept} onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ""; }} />;
  return { media, upload, remove, busy, pick: () => input.current?.click(), picker };
}

function Head({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline gap-x-3 border-b border-line pb-1">
      <h3 className="text-card-title font-bold text-ink">{title}</h3>
      <span className="text-muted tabular-nums">{count}</span>
      <span className="flex-1" />
      {hint ? <span className="hidden text-caption text-faint md:inline">{hint}</span> : null}
      {children}
    </div>
  );
}

/** Manuals and documents as rows: select-all, checkboxes, ⋯ (Open, Download, Remove…), bulk Remove n. */
export function ModelDocumentsTab({ modelId, documents, onChanged }: { modelId: string; documents: MediaItem[]; onChanged: () => void }) {
  const canEdit = useCanDo("model", "update");
  const files = useModelFiles(modelId, "MANUAL", ".pdf,.doc,.docx,.xls,.xlsx,.txt", onChanged);
  const [dragging, setDragging] = React.useState(false);
  const rows: LineRowData[] = documents.map((m) => ({
    id: m.id,
    kind: "custom",
    title: nameOf(m),
    facts: { size: { kind: "text", label: sizeText(m.file.fileSize) } },
    onOpen: () => open(m),
    menu: buildModelFileActions({ kind: "document", name: nameOf(m), onOpen: () => open(m), onDownload: () => download(m), onRemove: canEdit ? () => void files.remove([m.id]) : undefined }),
  }));
  const selection = useRowSelection(visibleRowIds([{ section: { id: "docs", title: "" }, rows, headless: true }]));
  useReportSelection(selection.count);
  return (
    <div
      onDragOver={canEdit ? (e) => { e.preventDefault(); setDragging(true); } : undefined}
      onDragLeave={() => setDragging(false)}
      onDrop={canEdit ? (e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) void files.upload(e.dataTransfer.files); } : undefined}
      className={cn("rounded", dragging && "outline-dashed outline-1 outline-ink-2")}
    >
      <Head title="Manuals & documents" count={documents.length} hint={canEdit ? "or drop files here" : undefined}>
        {canEdit ? <button type="button" className={linkBtn} disabled={files.busy} onClick={files.pick}>{files.busy ? "Uploading…" : "Upload"}</button> : null}
      </Head>
      {files.picker}
      {rows.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">No documents yet. Keep the manual, DMX chart and service bulletins with the model so the warehouse can find them.</p>
      ) : (
        <LineRowList rows={rows} columns={[{ id: "size", header: "Size" }]} selection={selection} itemHeader="Name" />
      )}
      {selection.count > 0 ? <BulkBar selection={selection} actions={buildModelFileBulkActions("documents", canEdit ? () => void files.remove([...selection.selected]).then(selection.clear) : undefined)} noun="document" /> : null}
    </div>
  );
}

/** Photos as a grid of tiles with a checkbox and a ⋯ (Open, Set as primary, Move earlier / later, Remove…). */
export function ModelPhotosTab({ modelId, photos, onChanged }: { modelId: string; photos: MediaItem[]; onChanged: () => void }) {
  const canEdit = useCanDo("model", "update");
  const files = useModelFiles(modelId, "PHOTO", "image/*", onChanged);
  const selection = useRowSelection(photos.map((p) => p.id));
  useReportSelection(selection.count);

  async function guard(fn: () => Promise<unknown>, title: string) {
    try { await fn(); onChanged(); } catch (e) { showError(e, { fallbackTitle: title }); }
  }
  const move = (i: number, by: -1 | 1) => {
    const ids = photos.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    return guard(() => files.media.reorder(ids), "Couldn't reorder");
  };

  return (
    <div>
      <Head title="Photos" count={photos.length} hint="The primary is the Overview hero">
        {canEdit ? <button type="button" className={linkBtn} disabled={files.busy} onClick={files.pick}>{files.busy ? "Uploading…" : "Upload"}</button> : null}
      </Head>
      {files.picker}
      {photos.length === 0 ? (
        <p className="py-6 text-table-cell text-muted">No photos yet. The first one you add becomes the primary.</p>
      ) : (
        <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-5">
          {photos.map((p, i) => (
            <li key={p.id} className="min-w-0">
              <div className={cn("relative aspect-square overflow-hidden rounded-[var(--r)] bg-paper-2", selection.isSelected(p.id) && "ring-2 ring-ink")}>
                <button type="button" aria-label={`Open ${nameOf(p)}`} onClick={() => open(p)} className="absolute inset-0">
                  <AppImage src={p.file.thumbnailUrl || p.file.url} alt={nameOf(p)} width={240} height={240} className="size-full object-cover" />
                </button>
                <span className="absolute left-1 top-1 rounded bg-card/90">
                  <Checkbox aria-label={`Select ${nameOf(p)}`} checked={selection.isSelected(p.id)} onClick={(e) => { e.preventDefault(); selection.toggle(p.id, { shift: e.shiftKey }); }} />
                </span>
                <span className="absolute right-1 top-1 rounded bg-card/90">
                  <ActionMenu
                    label={`${nameOf(p)} actions`}
                    spec={buildModelFileActions({
                      kind: "photo", name: nameOf(p), primary: p.isPrimary, isFirst: i === 0, isLast: i === photos.length - 1,
                      onOpen: () => open(p), onDownload: () => download(p),
                      onSetPrimary: canEdit ? () => void guard(() => files.media.setPrimary(modelId, p.id), "Couldn't set the primary") : undefined,
                      onMoveEarlier: canEdit ? () => void move(i, -1) : undefined,
                      onMoveLater: canEdit ? () => void move(i, 1) : undefined,
                      onRemove: canEdit ? () => void files.remove([p.id]) : undefined,
                    })}
                  />
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-caption">
                <span className="t-mono min-w-0 flex-1 truncate text-muted">{nameOf(p)}</span>
                {p.isPrimary ? <StatusWord status={{ label: "Primary", intent: "success" }} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {selection.count > 0 ? <BulkBar selection={selection} actions={buildModelFileBulkActions("photos", canEdit ? () => void files.remove([...selection.selected]).then(selection.clear) : undefined)} noun="photo" /> : null}
    </div>
  );
}
