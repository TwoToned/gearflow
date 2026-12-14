"use client";

import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCloseCamera } from "@/components/scanner/camera-close";

/** The fields of a scan card (`convex/lib/scanCard.ts`) the live panel names the scanned thing with. */
interface CardLike {
  kind: "asset" | "kit" | "bulk" | "ttOnly" | "unknown";
  tag: string;
  asset: { assetTag: string; modelName: string | null } | null;
  kit: { assetTag: string; name: string } | null;
  bulk: { assetTag: string; modelName: string | null } | null;
  location: { name: string } | null;
}

/** What the scanned tag is, in one line, from the card the page already loaded (no second read). */
export function scanCardLine(card: CardLike): string | null {
  if (card.kind === "asset" && card.asset) return [card.asset.assetTag, card.asset.modelName, card.location?.name].filter(Boolean).join(" · ");
  if (card.kind === "kit" && card.kit) return `Kit ${card.kit.assetTag} · ${card.kit.name}`;
  if (card.kind === "bulk" && card.bulk) return [`Bulk ${card.bulk.assetTag}`, card.bulk.modelName].filter(Boolean).join(" · ");
  if (card.kind === "ttOnly") return `${card.tag} · test & tag only`;
  return null;
}

/**
 * The Scan page camera's live panel (the dock's camera and the phone's Scan): the camera keeps scanning while it names
 * the loaded tag, and `Check AURA-01 ›` / `Test AURA-01 ›` closes it onto the card below. An unsaved check or test
 * waiting on Keep / Discard says so, and `Review` closes the camera onto that question.
 */
export function ScanLivePanel({ tag, card, verb, pendingNoun }: {
  tag: string | null;
  card: CardLike | null | undefined;
  verb: "Check" | "Test";
  /** Set when a scan is waiting on Keep / Discard of an unsaved check or test. */
  pendingNoun: string | null;
}) {
  const close = useCloseCamera();
  if (pendingNoun) {
    return (
      <div className="flex flex-col gap-3 px-4 py-3">
        <p className="text-[14px] text-ink" role="alert">You have an unsaved {pendingNoun}. Keep it or discard it before the next tag loads.</p>
        <Button type="button" size="lg" className="min-h-12 w-full" onClick={close}>Review</Button>
      </div>
    );
  }
  if (!tag) return <p className="px-4 py-4 text-[14px] text-muted">Point at a tag. What it is shows here, and the camera keeps scanning.</p>;
  if (card === undefined) {
    return (
      <p className="flex items-center gap-2 px-4 py-4 text-[14px] text-muted" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Looking up <span className="font-mono">{tag}</span>…
      </p>
    );
  }
  const line = card ? scanCardLine(card) : null;
  return (
    <div className="flex flex-col gap-3 px-4 py-3" aria-live="polite">
      <p className="text-[14px] text-ink">{line ?? <>Nothing matches <span className="font-mono">{tag}</span>. Check the tag and scan again.</>}</p>
      <Button type="button" size="lg" className="min-h-12 w-full" variant={line ? "primary" : "line"} onClick={close}>
        {line ? `${verb} ${tag} ›` : "Close"}
      </Button>
    </div>
  );
}
