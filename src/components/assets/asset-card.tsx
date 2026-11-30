"use client";

import Link from "next/link";

import { MediaThumbnail } from "@/components/media/media-thumbnail";
import { ActionMenu } from "@/components/ui/action-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusWord } from "@/components/ui/status-word";
import { factText } from "@/lib/primitives/facts";
import type { LineRowData } from "@/lib/primitives/types";
import { cn } from "@/lib/utils";

/**
 * One asset as a Grid card (UX §9b.4): the same row the table prints, so the checkbox, the ⋯ and the
 * status dot-word are the table's own, and bulk works in both views. A card is a flat hairline box
 * (no shadow, no pill); the whole card opens the unit, the checkbox and ⋯ do not.
 */
export function AssetCard({
  row,
  photo,
  selected,
  onToggle,
}: {
  row: LineRowData;
  photo?: { url?: string | null; thumbnailUrl?: string | null };
  selected: boolean;
  onToggle: (shift: boolean) => void;
}) {
  const model = row.facts.model ? factText(row.facts.model) : undefined;
  const where = row.facts.location ? factText(row.facts.location) : undefined;
  return (
    <div
      data-row-id={row.id}
      className={cn("relative flex gap-3 rounded-md border border-line bg-card p-3 hover:bg-elev", selected && "border-ink")}
    >
      <Checkbox
        aria-label={`Select ${row.title}`}
        checked={selected}
        onCheckedChange={() => onToggle(false)}
        onClick={(e) => {
          e.stopPropagation();
          if (e.shiftKey) onToggle(true);
        }}
        className="mt-0.5"
      />
      <MediaThumbnail url={photo?.url} thumbnailUrl={photo?.thumbnailUrl} alt={row.title} size={56} />
      <div className="min-w-0 flex-1">
        <Link href={row.href ?? "#"} className="block truncate text-ui-text font-medium text-ink hover:underline">
          <span className="font-mono tabular-nums">{row.title}</span>
        </Link>
        {model && <div className="truncate text-caption text-ink-2">{model}</div>}
        {where && <div className="truncate text-caption text-muted">{where}</div>}
        {row.status && (
          <div className="mt-1">
            <StatusWord status={row.status} />
          </div>
        )}
      </div>
      {row.menu && <ActionMenu spec={row.menu} label={`${row.title} actions`} />}
    </div>
  );
}
