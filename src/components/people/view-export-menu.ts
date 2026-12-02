import { Download } from "lucide-react";
import { toast } from "sonner";

import { downloadCsv } from "@/lib/download-csv";
import { plural } from "@/lib/list-write-toast";
import type { ViewExport } from "@/lib/list-export-walk";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { showError } from "@/lib/show-error";

/**
 * The People lists' page ⋯ with `Export this view (CSV)`: every row matching the list's current filters (the
 * server rebuilds them from the URL and walks the list's own read, so the export and the list cannot disagree),
 * not the page on screen. Money is in the file only when the list's read sent it (the server's gate decides).
 */
export function viewExportMenu(opts: { run: (input: { query: string; now: number }) => Promise<ViewExport>; filename: string; noun: string; now: number }): ActionMenuSpec {
  const exportThisView = async () => {
    try {
      const r = await opts.run({ query: window.location.search.replace(/^\?/, ""), now: opts.now });
      downloadCsv(r.csv, opts.filename);
      toast.success(r.truncated ? `Exported the first ${plural(r.count, opts.noun)} of this view` : `Exported ${plural(r.count, opts.noun)}`);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not export" });
    }
  };
  return { items: [{ key: "export", label: "Export this view (CSV)", group: "reporting", icon: Download, onSelect: () => void exportThisView() }] };
}
