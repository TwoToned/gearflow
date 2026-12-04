import { OUT_LABEL } from "@/lib/vocabulary";

/** What `warehouseCloses.closeOutSummary` returns for the Close-out stage (the fields it reads). */
export interface CloseOutSummary {
  pendingCount: number;
  canClose: boolean;
  alreadyClosed: boolean;
  closedAt: string | null;
  closedBy: string | null;
  exceptions: Array<{ lineItemId: string; modelName: string; assetTag: string | null; returnCondition: string | null }>;
}

export interface CloseOutStageCounts { pick: number; prepped: number; out: number; returned: number; deprepped: number }

/** The stage-count tiles, in the stage strip's order and words (prototype `renderCloseout`). */
export function closeOutTiles(counts: CloseOutStageCounts): Array<{ key: string; label: string; count: number }> {
  return [
    { key: "pick", label: "To pick", count: counts.pick },
    { key: "prepped", label: "Prepped", count: counts.prepped },
    { key: "out", label: OUT_LABEL, count: counts.out },
    { key: "returned", label: "Returned", count: counts.returned },
    { key: "deprepped", label: "De-prepped", count: counts.deprepped },
  ];
}

/** The notice sentence: what is still open, or that everything is back. Derived from the server's own count. */
export function closeOutNotice(pendingCount: number): { open: boolean; head: string; rest?: string } {
  if (pendingCount <= 0) return { open: false, head: "Everything is back on the shelf." };
  return {
    open: true,
    head: `${pendingCount} item${pendingCount === 1 ? "" : "s"} still open.`,
    rest: "Everything has to be back on the shelf before the job closes out.",
  };
}

/** Lines reported on return that the office may want to charge for: missing first, then damaged. */
export function closeOutReported(exceptions: CloseOutSummary["exceptions"]) {
  const rows = exceptions.filter((e) => e.returnCondition === "MISSING" || e.returnCondition === "DAMAGED");
  const word = (e: (typeof rows)[number]) => (e.returnCondition === "MISSING" ? "Missing" : "Damaged");
  return rows
    .map((e) => ({ id: e.lineItemId, name: e.modelName, tag: e.assetTag, word: word(e), missing: e.returnCondition === "MISSING" }))
    .sort((a, b) => Number(b.missing) - Number(a.missing));
}
