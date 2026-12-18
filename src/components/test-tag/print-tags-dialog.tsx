"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";

import { toast } from "sonner";
import { AddPrinterForm, PrinterPicker, useDirectPrint } from "@/components/test-tag/direct-print";
import { LabelTemplate } from "@/components/test-tag/label-template";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { plural } from "@/lib/list-write-toast";
import { testTagLabelSpec } from "@/lib/labels/test-tag-label";
import { api } from "../../../convex/_generated/api";

interface Labels {
  labels: { id: string; testTagId: string; result: "PASS" | "FAIL"; testDate: number; nextDueDate: number; testerName: string }[];
  skipped: { id: string; testTagId: string }[];
  unresolved: { id: string; testTagId: string }[];
}

/** The printout itself: portaled to the body (a dialog's transform would offset it), on screen never, in print only. */
function TagSheet({ labels }: { labels: Labels["labels"] }) {
  return createPortal(
    <div className="test-tag-sheet hidden print:block" data-testid="tag-sheet">
      {labels.map((l) => (
        <LabelTemplate key={l.id} sheet testTagId={l.testTagId} result={l.result} testDate={new Date(l.testDate)} nextDueDate={new Date(l.nextDueDate)} testerName={l.testerName} />
      ))}
    </div>,
    document.body,
  );
}

function useLabels(ids: string[] | null, orgId: string | undefined) {
  const data = useAuthedQuery(api.testTagList.labelsFor, ids && orgId ? { orgId, ids } : "skip") as Labels | undefined;
  return { data, labels: data?.labels ?? [], skipped: data?.skipped ?? [], unresolved: data?.unresolved ?? [] };
}

/** Names what is not printed and why, so a missing label is never a surprise. */
function SkippedNote({ skipped, unresolved }: { skipped: Labels["skipped"]; unresolved: Labels["unresolved"] }) {
  if (skipped.length === 0 && unresolved.length === 0) return null;
  return (
    <div className="space-y-1 py-2 text-ui-text text-muted" role="status">
      {skipped.length > 0 && <p>Not printed (never tested): {skipped.map((s) => s.testTagId).join(", ")}.</p>}
      {unresolved.length > 0 && <p>Latest test not found, print from its record: {unresolved.map((s) => s.testTagId).join(", ")}.</p>}
    </div>
  );
}

type DirectPrint = ReturnType<typeof useDirectPrint>;

/** In the desktop app: pick or add a printer once, then print with no dialog. Absent in a browser. */
function DirectPrintSetup({ direct }: { direct: DirectPrint }) {
  if (!direct.available || direct.printer) return null;
  return direct.printers.length > 0 ? <PrinterPicker printers={direct.printers} onChoose={direct.choose} /> : <AddPrinterForm onAdd={direct.addPrinter} />;
}

function usePrintAction(direct: DirectPrint, labels: Labels["labels"], onClose: () => void) {
  const [failed, setFailed] = React.useState<string | null>(null);
  const print = async () => {
    if (!direct.printer) return window.print();
    setFailed(null);
    try {
      const name = await direct.print(labels.map(testTagLabelSpec));
      toast.success(`Printed ${plural(labels.length, "label")} on ${name}`);
      onClose();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
  };
  return { print, failed };
}

/**
 * `Print tags` (UX Phase 14, 14a-3b): one printout of the selected items' labels, each through the ONE `LabelTemplate`
 * (sheet mode: a label per page). The data is `testTagList.labelsFor` (the latest test of each item); an item that has
 * never been tested has no label and is named, never printed blank. `ids` null = closed.
 */
export function PrintTagsDialog({ ids, orgId, onClose }: { ids: string[] | null; orgId: string | undefined; onClose: () => void }) {
  const { data, labels, skipped, unresolved } = useLabels(ids, orgId);
  const direct = useDirectPrint("test-tag");
  const { print, failed } = usePrintAction(direct, labels, onClose);
  return (
    <>
      <Dialog open={ids !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Print tags</DialogTitle>
            <DialogDescription>{data ? `${plural(labels.length, "label")} ready to print, one per page.` : "Loading the latest test of each item…"}</DialogDescription>
          </DialogHeader>
          <SkippedNote skipped={skipped} unresolved={unresolved} />
          <DirectPrintSetup direct={direct} />
          {failed && <p className="text-ui-text text-red" role="alert">Couldn&apos;t print. {failed}</p>}
          <DialogFooter>
            <Button variant="line" onClick={onClose}>Cancel</Button>
            {failed && <Button variant="line" onClick={() => window.print()}>Print with dialog instead</Button>}
            <Button onClick={() => void print()} disabled={labels.length === 0}><Printer className="mr-2 h-4 w-4" />{direct.printer ? `Print on ${direct.printer.name}` : "Print"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {ids !== null && labels.length > 0 && <TagSheet labels={labels} />}
    </>
  );
}
