"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { useSession } from "@/lib/auth-client";
import { useScanLookup } from "@/hooks/use-scan-lookup";
import { useLiveScanPanel } from "@/components/scanner/use-live-scan-panel";
import { LiveScanList } from "@/components/scanner/live-scan-list";
import { useScanLog } from "@/hooks/use-scan-log";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import { announceListWrite } from "@/lib/list-write-toast";
import { showError } from "@/lib/show-error";

/** Who and where the confirm is for; `canConfirm` is `warehouse:check_in` (the server's own gate for the write). */
export interface AssetScanConfirm {
  orgId: string | undefined;
  assetId: string;
  /** The place the unit is filed under, recorded on the scan (`Warehouse A / B2`). */
  where: string | null;
  canConfirm: boolean;
}

/**
 * What a scan MEANS on the asset page (spec §9d.3, A16): the same tag CONFIRMS the unit
 * (`assetScanWrites.confirmNative`: its Last scan becomes now, with an exact Undo toast); a
 * different tag opens that asset; an unknown tag says so. A caller who cannot confirm just
 * gets the plain `That's AURA-01`. Registered as the page's `ScanTarget`, so the phone
 * bar's global Scan lands here too; `scan` is also what the in-page camera calls. One
 * camera, the shell's: this hook never opens one.
 */
/** The camera's live panel (the page's own and the phone's Scan): what each scan did. A found tag opens its page. */
function useAssetScanPanel(scan: (value: string) => void, entries: ScanStripEntry[]) {
  const livePanel = <LiveScanList entries={entries} />;
  return { livePanel, shellPanel: useLiveScanPanel(scan, livePanel) };
}

export function useAssetScan(assetTag: string, confirm?: AssetScanConfirm) {
  const router = useRouter();
  const { data: session } = useSession();
  const confirmM = useMutation(api.assetScanWrites.confirmNative);
  const undoM = useMutation(api.assetScanWrites.undoConfirmNative);
  const { state, run, reset } = useScanLookup();
  const [last, setLast] = useState<string | null>(null);
  const log = useScanLog();
  const { push } = log;

  const confirmHere = async (c: AssetScanConfirm & { orgId: string }) => {
    const actor = { userId: session?.user.id ?? "", userName: session?.user.name ?? "" };
    const auditId = createId();
    try {
      await confirmM({ orgId: c.orgId, assetId: c.assetId, scanId: createId(), auditId, location: c.where ?? undefined, now: Date.now(), actor });
    } catch (e) {
      push("error", `Couldn't record the scan of ${assetTag}`);
      showError(e, { fallbackTitle: "Couldn't record the scan" });
      return;
    }
    push("success", `${assetTag} confirmed. Last scan is now.`);
    announceListWrite({
      title: `${assetTag} confirmed. Last scan is now.`,
      undoneTitle: "Scan removed",
      performUndo: async () => { await undoM({ orgId: c.orgId, assetId: c.assetId, forwardAuditId: auditId, now: Date.now(), actor }); },
    });
  };

  const scan = (value: string) => {
    const v = value.trim();
    if (!v) return;
    if (v.toLowerCase() === assetTag.toLowerCase()) {
      if (confirm?.canConfirm && confirm.orgId) void confirmHere({ ...confirm, orgId: confirm.orgId });
      else { push("info", `That's ${assetTag}`); toast.success(`That's ${assetTag}`); }
      return;
    }
    setLast(v);
    push("neutral", `Looking up ${v}…`);
    void run(v);
  };
  const { livePanel, shellPanel } = useAssetScanPanel(scan, log.entries);

  useEffect(() => {
    if (state.status === "found" && last === state.value) {
      reset();
      setLast(null);
      router.push(state.url);
    } else if (state.status === "notFound" && last === state.value) {
      push("warning", `No asset or kit is tagged "${state.value}"`);
      toast.error(`No asset or kit is tagged "${state.value}"`);
      reset();
      setLast(null);
    } else if ((state.status === "error" || state.status === "noPermission") && last === state.value) {
      const said = state.status === "noPermission" ? "You can't look up tags" : "Couldn't look that tag up";
      push("error", said);
      toast.error(said);
      reset();
      setLast(null);
    }
  }, [state, last, reset, router, push]);

  return { scan, livePanel, shellPanel };
}
