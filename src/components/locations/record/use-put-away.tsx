"use client";

import { useCallback, useState } from "react";
import { useConvex } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { LiveScanList } from "@/components/scanner/live-scan-list";
import { useScanLog } from "@/hooks/use-scan-log";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScanDock } from "@/components/ui/scan-dock";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { announceListWrite } from "@/lib/list-write-toast";
import { putAwayTarget } from "@/lib/put-away";
import { showError } from "@/lib/show-error";

/**
 * Scan to put away (spec §9n, mockup `Scan to put away…`): a scanned serialised unit is moved INTO this place (or one of
 * its bins) with the unit's own audited Move, so the toast's Undo is that write's exact `undoUpdate`. It reads the tag
 * through the shared `scanLookup.resolve` (the one lookup; never a second camera or decoder): the page's ScanTarget (the
 * location count's, which falls back here while the count is closed) lands the phone's Scan button here, with `livePanel`, and the desktop dialog is a `ScanDock` over the same `putAway`.
 */
export function usePutAway(orgId: string | undefined, placeId: string, placeName: string, binNameOf: (id: string) => string | undefined, onChanged: () => void) {
  const convex = useConvex();
  const assets = useAssetWrites();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [binId, setBinId] = useState<string | null>(null);
  const log = useScanLog();
  const { push } = log;

  const putAway = useCallback(async (raw: string) => {
    if (!orgId) return;
    try {
      const found = await convex.query(api.scanLookup.resolve, { orgId, value: raw });
      const verdict = putAwayTarget(found, raw);
      if (verdict.kind !== "unit") {
        push("warning", verdict.message);
        return void toast(verdict.message);
      }
      const to = binId ?? placeId;
      const where = binId ? `${binNameOf(binId) ?? "the bin"} in ${placeName}` : placeName;
      const r = await assets.move(verdict.assetId, to);
      onChanged();
      if (!r.undoable) {
        push("info", `${verdict.label} is already in ${where}`);
        return void toast(`${verdict.label} is already in ${where}`);
      }
      push("success", `${verdict.label} put away in ${where}`);
      announceListWrite({
        title: `${verdict.label} put away in ${where}`,
        undoneTitle: `${verdict.label} moved back`,
        performUndo: async () => {
          await assets.undoUpdate(verdict.assetId, r.auditId);
          onChanged();
        },
      });
    } catch (e) {
      push("error", `Could not put ${raw} away`);
      showError(e, { fallbackTitle: "Could not put it away" });
    }
  }, [push, assets, binId, binNameOf, convex, onChanged, orgId, placeId, placeName]);

  /** The camera's live panel: what the last few scans did (the toasts carry each Undo). */
  const livePanel = <LiveScanList entries={log.entries} />;
  return { putAway, livePanel, dialogOpen, openDialog: () => setDialogOpen(true), closeDialog: () => setDialogOpen(false), binId, setBinId };
}

/** The desktop `Scan to put away…` dialog: a bin picker (optional) and one scan input. */
export function PutAwayDialog({ open, onClose, placeName, bins, binId, onBin, onScan, cameraPanel }: {
  open: boolean;
  onClose: () => void;
  placeName: string;
  bins: { id: string; name: string }[];
  binId: string | null;
  onBin: (id: string | null) => void;
  onScan: (raw: string) => void;
  cameraPanel?: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scan to put away</DialogTitle>
          <DialogDescription>Each tag you scan is moved into {placeName}{binId ? ` (bin ${bins.find((b) => b.id === binId)?.name ?? ""})` : ""}. Undo is on each toast.</DialogDescription>
        </DialogHeader>
        {bins.length > 0 ? (
          <label className="flex items-center gap-2 text-table-cell text-ink-2">
            Bin
            <select aria-label="Bin" className="h-9 rounded-[var(--r)] border border-line bg-card px-2 text-ui-text text-ink" value={binId ?? ""} onChange={(e) => onBin(e.target.value || null)}>
              <option value="">No bin</option>
              {bins.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        ) : null}
        <ScanDock onScan={onScan} mode="putaway" onModeChange={() => {}} modes={[]} placeholder="Scan or type a tag" cameraPanel={cameraPanel} />
      </DialogContent>
    </Dialog>
  );
}
