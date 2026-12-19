import type { ScanStripEntry } from "@/components/ui/scan-strip";
import type { SavedScan } from "@/lib/scan-intake";

const VERB = { deploy: "deploy", return: "receive", prep: "pack" } as const;
const CONFIRM_BEFORE = { deploy: "deploys", receive: "is received", pack: "packs" } as const;

/**
 * The durable intake's saved scans as scan-strip entries (spec §5.7/§13): the strip is the ONE place a scan's
 * outcome shows, so a pending / review / failed scan is visible here rather than in a separate status block.
 * `Review saved scan` and `Retry saved scan` are the intake's own `retry(id)` (it re-opens review or re-sends
 * the SAME operation id and payload); the strip never builds a second path. Newest first, confirmed scans dropped
 * (the write's own toast already said it landed).
 */
export function intakeToStripEntries(
  entries: readonly SavedScan[],
  retry: (id: string) => void,
  intake: { error?: string | null; unsaved?: { raw: string } | null } = {},
  /** Removes a saved scan that clashes with what was done online, keeping the online result (FEATUREDOCS/87). */
  discard?: (id: string) => void,
): ScanStripEntry[] {
  const out: ScanStripEntry[] = [];
  if (intake.unsaved) out.push({ id: "unsaved", tone: "error", text: `Not saved: ${intake.unsaved.raw}`, detail: "Keep this page open and copy the barcode before retrying." });
  if (intake.error) out.push({ id: "intake-error", tone: "error", text: intake.error });
  const live = entries.filter((e) => e.state !== "confirmed").sort((a, b) => b.createdAt - a.createdAt);
  for (const e of live) out.push(stripEntry(e, retry, discard));
  return out;
}

/** A clash with an online change offers Discard (the online result stands); the rest keep Retry / Review. A scan
 *  held for review or refused also offers Discard, so one the operator no longer wants never waits on the device
 *  (and in the sign-out warning) for good. A pending scan is still sending, so it has none. */
function stripEntry(e: SavedScan, retry: (id: string) => void, discard?: (id: string) => void): ScanStripEntry {
  if (e.conflict && discard) return { id: e.id, tone: "warning", text: `${e.raw}: ${e.error ?? "done differently online"}`, detail: "The online check-in stands.", action: { label: "Discard saved scan", onSelect: () => discard(e.id) } };
  const entry = queueEntry(e, retry);
  return discard && e.state !== "pending" ? { ...entry, secondaryAction: { label: "Discard", onSelect: () => discard(e.id) } } : entry;
}

function queueEntry(e: SavedScan, retry: (id: string) => void): ScanStripEntry {
  // A pending scan keeps its Retry: after a lost acknowledgement it stays pending with a "waiting" note.
  if (e.state === "pending") return { id: e.id, tone: "neutral", text: `${e.raw}: saved on device, syncing`, detail: e.error, action: { label: "Retry saved scan", onSelect: () => retry(e.id) } };
  if (e.state === "review") return { id: e.id, tone: "warning", text: `${e.raw}: confirm before it ${CONFIRM_BEFORE[VERB[e.operation]]}`, detail: e.error, action: { label: "Review saved scan", onSelect: () => retry(e.id) } };
  return { id: e.id, tone: "error", text: `${e.raw}: ${e.error ?? "scan failed"}`, action: { label: "Retry saved scan", onSelect: () => retry(e.id) } };
}
