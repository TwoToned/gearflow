"use client";

import Link from "next/link";

import { ActivityTimeline } from "@/components/activity/activity-timeline";
import { Block } from "@/components/assets/model-record/model-facts";
import { MediaUploader, type MediaItem } from "@/components/media/media-uploader";
import { useFormatters } from "@/components/providers/format-provider";
import { StatusWord } from "@/components/ui/status-word";
import { useMediaWrites } from "@/hooks/use-media-writes";
import type { NativeKitDetail } from "@/lib/kit-detail-reconstruct";
import { getStatusIntent } from "@/lib/status-colors";
import { formatLabel, lineItemStatusLabels } from "@/lib/status-labels";
import { OUT_LABEL } from "@/lib/vocabulary";

/**
 * History: the kit's jobs (newest first, `Out … · returned …`, dot-word state), its recent scans and the
 * audit trail. Jobs and scans are read-only rows of facts the bundle already holds.
 */
export function KitHistoryTab({ kit }: { kit: NativeKitDetail }) {
  const { formatDate } = useFormatters();
  return (
    <div className="space-y-8">
      <Block title="Jobs">
        {kit.lineItems.length === 0 ? <p className="text-muted">Not used on a job yet.</p> : (
          <ul className="divide-y divide-line">
            {kit.lineItems.map((li) => (
              <li key={li.id} className="flex min-h-12 items-center gap-3 py-1.5">
                <span className="t-mono min-w-14 shrink-0 whitespace-nowrap text-muted">{li.project.projectNumber}</span>
                <span className="min-w-0 flex-1">
                  <Link href={`/projects/${li.projectId}`} className="block truncate font-medium text-ink hover:underline">{li.project.name}</Link>
                  <span className="block truncate text-caption text-muted">{OUT_LABEL} {li.checkedOutAt ? formatDate(li.checkedOutAt) : "—"}{li.returnedAt ? ` · returned ${formatDate(li.returnedAt)}` : ""}</span>
                </span>
                <StatusWord status={{ label: lineItemStatusLabels[li.status] ?? formatLabel(li.status), intent: getStatusIntent("lineItem", li.status) }} />
              </li>
            ))}
          </ul>
        )}
      </Block>
      {kit.scanLogs.length > 0 ? (
        <Block title="Recent scans">
          <ul className="divide-y divide-line">
            {kit.scanLogs.map((log) => (
              <li key={log.id} className="flex min-h-11 items-center gap-3 py-1.5 text-table-cell">
                <span className="t-mono w-28 shrink-0 text-muted">{log.scannedAt ? formatDate(log.scannedAt) : "—"}</span>
                <span className="min-w-0 flex-1 truncate text-ink">{log.scannedBy?.name ?? "—"}</span>
                {log.project ? <Link href={`/projects/${log.projectId}`} className="truncate text-link hover:underline">{log.project.name}</Link> : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
      <Block title="Audit trail"><ActivityTimeline entityType="kit" entityId={kit.id} /></Block>
    </div>
  );
}

/** Files: the kit's photos (upload, set primary, remove). */
export function KitFilesTab({ kit }: { kit: NativeKitDetail }) {
  const media = useMediaWrites("kit");
  const photos = (kit.media || []) as unknown as MediaItem[];
  return (
    <MediaUploader
      entityType="kit"
      entityId={kit.id}
      accept="image/*"
      existingMedia={photos.filter((m) => m.type === "PHOTO")}
      onChanged={() => {}}
      onUploadComplete={async (f) => { await media.add({ parentId: kit.id, fileId: f.id, type: "PHOTO" }); }}
      onRemove={async (id) => { await media.remove(id); }}
      onSetPrimary={async (id) => { await media.setPrimary(kit.id, id); }}
    />
  );
}
