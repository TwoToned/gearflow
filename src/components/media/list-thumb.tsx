import { MediaThumbnail } from "@/components/media/media-thumbnail";

/**
 * The ONE 32px row thumbnail for the gear lists (Assets, Models, Kits): the photo when there is one, otherwise a quiet
 * tile with the category's first two letters (the prototype's `.thumb`), never a "missing image" glyph on every row.
 * No category = an empty tile, so the title column still lines up.
 */
export function ListThumb({
  photo,
  category,
  alt,
}: {
  photo?: { url?: string | null; thumbnailUrl?: string | null } | null;
  category?: string | null;
  alt: string;
}) {
  if (photo?.thumbnailUrl || photo?.url) return <MediaThumbnail url={photo.url} thumbnailUrl={photo.thumbnailUrl} alt={alt} size={32} />;
  const initials = category?.trim().slice(0, 2).toUpperCase() ?? "";
  return (
    <span
      aria-hidden="true"
      data-testid="list-initial-tile"
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-[7px] border border-line bg-paper-2 font-mono text-badge font-bold tracking-[0.02em] text-muted"
    >
      {initials}
    </span>
  );
}
