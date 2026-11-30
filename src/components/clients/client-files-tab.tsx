"use client";

import { useRef } from "react";
import { toast } from "sonner";

import { RecordRows, type RecordRow } from "@/components/people/record-rows";
import { useMediaWrites } from "@/hooks/use-media-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { downloadUrl } from "@/lib/download-url";
import { fileSizeLabel } from "@/lib/file-size";
import { buildDownloadBulk, buildPeopleFileActions } from "@/lib/row-actions/people-record";

export interface ClientFile {
  id: string;
  displayName?: string | null;
  file: { fileName: string; fileSize: number; url: string };
}

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,image/*";

const download = downloadUrl;

/**
 * Client Files (spec §9m, C10): a record list (name, size), row ⋯ `Open · Download · Remove…`, `Upload`, bulk
 * `Download n`. Upload is the existing `/api/uploads` + `mediaWrites.add`; Remove is `mediaWrites.remove` (the
 * stored file goes with it, so it is a confirmed verb with no Undo).
 */
export function ClientFilesTab({ clientId, files, canUpdate }: { clientId: string; files: ClientFile[]; canUpdate: boolean }) {
  const media = useMediaWrites("client");
  const input = useRef<HTMLInputElement>(null);
  const byId = new Map(files.map((f) => [f.id, f]));
  const upload = useServerMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      form.append("folder", "clients");
      form.append("entityId", clientId);
      const res = await fetch("/api/uploads", { method: "POST", body: form });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error || "Upload failed");
      const up: { id: string } = await res.json();
      return media.add({ parentId: clientId, fileId: up.id, type: "DOCUMENT" });
    },
    onSuccess: () => toast.success("File uploaded"),
    onError: (e) => toast.error(e.message),
  });
  const remove = useServerMutation({
    mutationFn: (mediaId: string) => media.remove(mediaId),
    onSuccess: () => toast.success("File removed"),
    onError: (e) => toast.error(e.message),
  });
  const nameOf = (f: ClientFile) => f.displayName || f.file.fileName;
  const rows: RecordRow[] = files.map((f) => ({
    id: f.id,
    title: nameOf(f),
    meta: [fileSizeLabel(f.file.fileSize)],
    menu: buildPeopleFileActions({
      label: nameOf(f),
      onOpen: () => void window.open(f.file.url, "_blank", "noopener"),
      onDownload: () => download(f.file.url, f.file.fileName),
      onRemove: canUpdate ? () => remove.mutate(f.id) : undefined,
    }),
  }));
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => { for (const f of Array.from(e.target.files ?? [])) upload.mutate(f); e.target.value = ""; }} />
      <RecordRows
        noun="file"
        empty="No files yet. Upload the first one."
        rows={rows}
        action={canUpdate ? { label: "Upload", onSelect: () => input.current?.click() } : undefined}
        bulk={(ids) => buildDownloadBulk(() => ids.forEach((id) => { const f = byId.get(id); if (f) download(f.file.url, f.file.fileName); }))}
        bulkNoun="file"
      />
    </>
  );
}
