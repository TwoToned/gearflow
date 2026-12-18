"use client";
/**
 * Direct label printing from the desktop app (FEATUREDOCS/86). In a browser, or a
 * desktop app built without printing, `useDirectPrint` reports unavailable and the
 * caller keeps its print-dialog path.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { convexErrorMessage } from "@/lib/errors/convex-error-message";
import { useCapability, type SavedPrinter } from "@/lib/native/capabilities";
import { renderZplBatch, type LabelDpi, type LabelSpec } from "@/lib/labels/zpl";

const MAPPING_KEY = (labelType: string) => `rvlt:label-printer:${labelType}`;

interface Mapping {
  printerId: string;
  dpi: LabelDpi;
}

function readMapping(labelType: string): Mapping | null {
  try {
    const raw = localStorage.getItem(MAPPING_KEY(labelType));
    const m = raw ? (JSON.parse(raw) as Partial<Mapping>) : null;
    return m && typeof m.printerId === "string" && (m.dpi === 203 || m.dpi === 300) ? { printerId: m.printerId, dpi: m.dpi } : null;
  } catch {
    return null;
  }
}

export function useDirectPrint(labelType: string) {
  const cap = useCapability("print.label");
  const [printers, setPrinters] = React.useState<SavedPrinter[]>([]);
  const [mapping, setMapping] = React.useState<Mapping | null>(null);

  React.useEffect(() => {
    if (cap.status !== "available") return;
    void cap.api.listPrinters().then(setPrinters);
    queueMicrotask(() => setMapping(readMapping(labelType)));
  }, [cap, labelType]);

  const printer = printers.find((p) => p.id === mapping?.printerId) ?? null;

  const choose = (m: Mapping) => {
    localStorage.setItem(MAPPING_KEY(labelType), JSON.stringify(m));
    setMapping(m);
  };

  const print = async (labels: readonly LabelSpec[]) => {
    if (cap.status !== "available" || !printer || !mapping) throw new Error("No label printer chosen.");
    await cap.api.printZpl(printer.id, renderZplBatch(labels, mapping.dpi));
    return printer.name;
  };

  const addPrinter = async (name: string, ip: string) => {
    if (cap.status !== "available") return;
    const added = await cap.api.addNetworkPrinter(name, ip);
    setPrinters((list) => [...list, added]);
  };

  return { available: cap.status === "available", printers, printer, choose, print, addPrinter };
}

/** First print of a label type: pick the printer (saved on this computer). */
export function PrinterPicker({ printers, onChoose }: { printers: SavedPrinter[]; onChoose: (m: Mapping) => void }) {
  const [printerId, setPrinterId] = React.useState(printers[0]?.id ?? "");
  const [dpi, setDpi] = React.useState<LabelDpi>(300);
  if (printers.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-ui-text">Which printer should print these labels on this computer?</p>
      <div className="flex gap-2">
        <select className="h-9 flex-1 rounded-md border border-line bg-transparent px-2 text-ui-text" value={printerId} onChange={(e) => setPrinterId(e.target.value)} aria-label="Printer">
          {printers.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <select className="h-9 rounded-md border border-line bg-transparent px-2 text-ui-text" value={dpi} onChange={(e) => setDpi(Number(e.target.value) as LabelDpi)} aria-label="Resolution">
          <option value={300}>300 dpi</option>
          <option value={203}>203 dpi</option>
        </select>
        <Button variant="line" onClick={() => onChoose({ printerId, dpi })} disabled={!printerId}>Use</Button>
      </div>
    </div>
  );
}

/** Add a network label printer (a Zebra on this network, port 9100) by its IP address. */
export function AddPrinterForm({ onAdd }: { onAdd: (name: string, ip: string) => Promise<void> }) {
  const [name, setName] = React.useState("");
  const [ip, setIp] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await onAdd(name, ip);
    } catch (e) {
      setError(convexErrorMessage(e, "Couldn't add the printer."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-ui-text">Add a network label printer on this computer.</p>
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, like Zebra ZD421" aria-label="Printer name" />
        <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="192.168.1.50" aria-label="IP address" className="w-36" />
        <Button variant="line" onClick={add} disabled={busy || !name.trim() || !ip.trim()}>Add</Button>
      </div>
      {error && <p className="text-ui-text text-red" role="alert">{error}</p>}
    </div>
  );
}
