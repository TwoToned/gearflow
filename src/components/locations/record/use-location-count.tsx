"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import type { ReactNode } from "react";
import { LiveScanList } from "@/components/scanner/live-scan-list";
import { useLiveScanPanel } from "@/components/scanner/use-live-scan-panel";
import { useScanLog } from "@/hooks/use-scan-log";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import { useAssetWrites } from "@/hooks/use-asset-writes";
import { useIncidentWrites } from "@/hooks/use-incident-writes";
import { useServerQuery } from "@/hooks/use-server-query";
import { runBulk } from "@/lib/bulk-run";
import { announceListWrite, listWriteTitle, plural } from "@/lib/list-write-toast";
import { countOps, emptyCount, tally, type CountResult, type CountState, type CountUnit, type SeenUnit } from "@/lib/location-count";
import { putAwayTarget } from "@/lib/put-away";
import { showError } from "@/lib/show-error";

/**
 * A location's simple count (owner decision 2026-12-01). The session is client state: `CountState` lives here and is gone when the dialog
 * closes; nothing is stored, the activity log (each resolved line is its own audited write) is the record. Scanning goes through the ONE
 * scan pipeline: `scanLookup.resolve` reads the tag, and the phone's global Scan lands here through the ScanTarget registry while the
 * count is open (otherwise it falls through to `Scan to put away`). Resolving a line is an existing write with its own exact Undo:
 * `Move here` is the unit's audited Move (`assets.move` / `undoUpdate`), `Report missing` is Report issue as `Lost / missing`
 * (`incidents.reportIssue` / `undoReport`).
 */
/** The count's live panel: the tally (as the dialog words it), then what the last few scans did. */
function countLivePanel(result: CountResult | null, entries: ScanStripEntry[]): ReactNode {
  if (!result) return null;
  const unexpected = result.unexpected.length > 0 ? ` · ${result.unexpected.length} not recorded here` : "";
  return <LiveScanList summary={`${result.seen} of ${plural(result.total, "unit")} seen${unexpected}`} entries={entries} />;
}

/** The phone's Scan lands on the count's scan (the count while it is open, else put away), with the matching live panel. */
function useCountShellPanel(scan: (raw: string) => Promise<void>, open: boolean, livePanel: ReactNode, fallbackPanel: ReactNode): ReactNode {
  return useLiveScanPanel((value) => void scan(value), open ? livePanel : fallbackPanel);
}

export function useLocationCount(args: {
  orgId: string | undefined;
  placeId: string;
  placeName: string;
  /** The place's bins: `Move here` may file a unit into one. */
  bins: { id: string; name: string }[];
  /** What a phone scan does while the count is closed (Scan to put away). */
  fallbackScan: (raw: string) => void;
  /** The live panel the shell camera shows while the count is closed (Scan to put away's). */
  fallbackPanel?: ReactNode;
  onChanged: () => void;
  mayMove: boolean;
  mayReport: boolean;
}) {
  const { orgId, placeId, placeName, fallbackScan, onChanged } = args;
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const assets = useAssetWrites();
  const incidents = useIncidentWrites();
  const [open, setOpen] = useState(false);
  /** Bumped on every open so the expected set is read fresh each time. */
  const [session, setSession] = useState(0);
  const [state, setState] = useState<CountState | null>(null);
  const [binId, setBinId] = useState<string | null>(null);
  const log = useScanLog();
  const { push } = log;
  const stateRef = useRef<CountState | null>(null);
  stateRef.current = state;

  const expected = useServerQuery({
    queryKey: ["location-count", orgId, placeId, session],
    queryFn: () => convex.query(api.locationCount.expected, { orgId: orgId as string, id: placeId }),
    enabled: open && !!orgId && isAuthenticated,
  });
  useEffect(() => {
    if (!open || !expected.data) return;
    setState((s) => s ?? emptyCount(expected.data!.units.map((u) => ({ id: u.id, tag: u.assetTag, name: u.name, binId: u.binId, binName: u.binName }))));
  }, [open, expected.data]);

  const patch = useCallback((fn: (s: CountState) => CountState) => setState((s) => (s ? fn(s) : s)), []);

  /** One tag: the shared lookup, then the unit's recorded home. A refusal says why, in words. */
  const scan = useCallback(async (raw: string) => {
    const s = stateRef.current;
    if (!open || !s || !orgId) return fallbackScan(raw);
    try {
      const found = await convex.query(api.scanLookup.resolve, { orgId, value: raw });
      const verdict = putAwayTarget(found, raw);
      if (verdict.kind !== "unit") {
        push("warning", verdict.message);
        return void toast(verdict.message);
      }
      if (stateRef.current?.scanned.has(verdict.assetId)) {
        push("info", `${verdict.label} is already counted`);
        return void toast(`${verdict.label} is already counted`);
      }
      const u = await convex.query(api.locationCount.unit, { orgId, assetId: verdict.assetId });
      const seen: SeenUnit = { id: u.id, tag: u.assetTag, name: u.name, binId: null, binName: null, recordedIn: u.recordedIn };
      patch((st) => countOps.scan(st, seen));
      push("success", `${u.assetTag} counted`);
    } catch (e) {
      push("error", `Could not read ${raw}`);
      showError(e, { fallbackTitle: "Could not read that tag" });
    }
  }, [convex, fallbackScan, open, orgId, patch, push]);
  const result = state ? tally(state) : null;
  /** The camera's live panel while counting: the tally, then what the last few scans did. */
  const livePanel = countLivePanel(result, log.entries);
  const shellPanel = useCountShellPanel(scan, open, livePanel, args.fallbackPanel);

  const moveHere = useCallback(async (u: SeenUnit) => {
    try {
      const r = await assets.move(u.id, binId ?? placeId);
      onChanged();
      patch((st) => countOps.moved(st, u));
      const where = binId ? `${args.bins.find((b) => b.id === binId)?.name ?? "the bin"} in ${placeName}` : placeName;
      announceListWrite({
        title: r.undoable ? `${u.tag} moved to ${where}` : `${u.tag} is already in ${where}`,
        undoneTitle: `${u.tag} moved back`,
        performUndo: r.undoable ? async () => { await assets.undoUpdate(u.id, r.auditId); patch((st) => countOps.unmoved(st, u.id)); onChanged(); } : undefined,
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Could not move it" });
    }
  }, [args.bins, assets, binId, onChanged, patch, placeName, placeId]);

  /** Report these units Lost / missing: each its own report, ONE Undo for the batch (each from its own audit row). */
  const reportMissing = useCallback(async (units: CountUnit[]) => {
    const reports: { unit: CountUnit; auditId: string }[] = [];
    const out = await runBulk(units, {
      name: (u) => u.tag,
      apply: async (u) => {
        const r = await incidents.reportIssue({ assetId: u.id, incidentType: "LOST_MISSING", incidentSeverity: "MINOR", description: `Not found in the ${placeName} count.`, photos: [] });
        reports.push({ unit: u, auditId: r.auditId });
        patch((st) => countOps.reported(st, u.id));
      },
    });
    onChanged();
    announceListWrite({
      title: listWriteTitle(`Reported ${plural(out.done.length, "unit")} missing`, out.skipped),
      undoneTitle: `Un-reported ${plural(reports.length, "unit")}`,
      performUndo: reports.length === 0 ? undefined : async () => {
        const results = await Promise.allSettled(reports.map(async ({ unit, auditId }) => { await incidents.undoReport(unit.id, auditId); patch((st) => countOps.unreported(st, unit.id)); }));
        onChanged();
        const failed = results.filter((r) => r.status === "rejected").length;
        if (failed > 0) return `${plural(reports.length - failed, "unit")} restored, ${failed} had moved on and ${failed === 1 ? "was" : "were"} left as ${failed === 1 ? "it is" : "they are"}`;
      },
    });
  }, [incidents, onChanged, patch, placeName]);

  const close = () => { setOpen(false); setState(null); setBinId(null); log.clear(); };
  return {
    open,
    openCount: () => { setSession((n) => n + 1); setState(null); setOpen(true); },
    close,
    loading: open && expected.data === undefined,
    /** The place holds more than a count lists: it refuses to say anything is missing. */
    tooBig: expected.data?.truncated === true,
    cap: expected.data?.cap ?? 0,
    state,
    result,
    livePanel,
    shellPanel,
    toggleTick: (id: string) => patch((s) => countOps.toggleTick(s, id)),
    tickAll: (ids: string[]) => patch((s) => countOps.tickAll(s, ids)),
    scan: (raw: string) => void scan(raw),
    binId,
    setBinId,
    moveHere: args.mayMove ? moveHere : undefined,
    reportMissing: args.mayReport ? reportMissing : undefined,
  };
}
