"use client";
// use-client: scans into this device's durable scan intake (localStorage) (R-8.1.1)

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { ScanIntake, type SavedScan } from "@/lib/scan-intake";
import { checkOfflineScan, offlineScanScope, OFFLINE_MODE_WORDS, type OfflineScanMode } from "@/lib/offline/scan";
import type { OfflineJob, OfflineLine } from "@/lib/offline/jobs";

const MODES: OfflineScanMode[] = ["prep", "deploy", "return"];
const STATE_WORDS: Record<SavedScan["state"], string> = {
  pending: "Saved on this device",
  review: "Needs a look on the job page",
  failed: "Refused: open the job online",
  confirmed: "Sent",
};

function useJobScans(vaultScope: string, job: OfflineJob) {
  const scope = offlineScanScope(vaultScope, job);
  const intake = useRef<ScanIntake | null>(null);
  const [saved, setSaved] = useState<SavedScan[]>([]);
  const refresh = useCallback(() => {
    if (intake.current) setSaved(intake.current.list(scope));
  }, [scope.orgId, scope.userId, scope.projectId]); // eslint-disable-line react-hooks/exhaustive-deps -- scope is rebuilt each render from these ids
  useEffect(() => {
    try {
      intake.current = new ScanIntake(window.localStorage);
    } catch {
      intake.current = null;
    }
    refresh();
  }, [refresh]);
  const capture = (mode: OfflineScanMode, raw: string, condition: SavedScan["condition"]) => {
    if (!intake.current) throw new Error("This device can't save scans. Keep the barcode in the field.");
    intake.current.capture(scope, mode, raw.trim(), mode === "return" ? condition : "GOOD", "");
    refresh();
  };
  return { saved, capture };
}

function ModePicker({ mode, onMode }: { mode: OfflineScanMode; onMode: (m: OfflineScanMode) => void }) {
  return (
    <div role="group" aria-label="Scan mode" className="flex gap-2">
      {MODES.map((m) => (
        <Button key={m} type="button" size="sm" variant={m === mode ? "primary" : "line"} aria-pressed={m === mode} onClick={() => onMode(m)}>
          {OFFLINE_MODE_WORDS[m]}
        </Button>
      ))}
    </div>
  );
}

function LineRow({ line }: { line: OfflineLine }) {
  const tags = line.units.map((u) => u.tag).filter(Boolean).join(", ") || line.tag || "";
  return (
    <li className={line.isKitChild ? "py-2 pl-6" : "py-2"}>
      <span className="block font-medium text-ink">{line.quantity} × {line.name}</span>
      <span className="block text-[13px] text-muted">{[line.status.replace(/_/g, " ").toLowerCase(), tags].filter(Boolean).join(" · ")}</span>
    </li>
  );
}

function SavedList({ saved }: { saved: SavedScan[] }) {
  const open = saved.filter((s) => s.state !== "confirmed");
  if (!open.length) return null;
  return (
    <section aria-label="Scans saved on this device" className="space-y-1">
      <h2 className="font-semibold text-ink">{open.length} waiting to send</h2>
      <ul className="text-[13px] text-muted">
        {open.map((s) => (
          <li key={s.id}>{OFFLINE_MODE_WORDS[s.operation]} {s.raw}: {s.conflict ? `${s.error ?? "done differently online"} Open the job online to discard it.` : STATE_WORDS[s.state]}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One warehouse job from the device copy: what's on it, and a scan box (a barcode scanner types into it) that
 * saves each scan on this device for the job page to send when it's back online.
 */
export function OfflineJobView({ job, vaultScope }: { job: OfflineJob; vaultScope: string }) {
  const { saved, capture } = useJobScans(vaultScope, job);
  const [mode, setMode] = useState<OfflineScanMode>("deploy");
  const [condition, setCondition] = useState<SavedScan["condition"]>("GOOD");
  const [raw, setRaw] = useState("");
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const check = checkOfflineScan(job, raw, mode);
    // Clear the box either way: a barcode scanner types the next scan straight in.
    setRaw("");
    if (!check.ok) return setMessage({ text: check.message, bad: true });
    try {
      capture(mode, raw, condition);
      setMessage({ text: `${raw.trim()}: saved on this device. It sends when the job page is open online.`, bad: false });
    } catch (err) {
      setRaw(raw); // not saved: keep the barcode in the box to try again
      setMessage({ text: err instanceof Error ? err.message : "Scan not saved.", bad: true });
    }
  };

  return (
    <div className="space-y-5">
      <ModePicker mode={mode} onMode={setMode} />
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <Input aria-label="Barcode" autoFocus value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Scan or type a barcode" className="min-w-0 flex-1" />
        {mode === "return" && (
          <NativeSelect aria-label="Condition" value={condition} onChange={(e) => setCondition(e.target.value as SavedScan["condition"])} className="w-auto">
            <option value="GOOD">Good</option>
            <option value="DAMAGED">Damaged</option>
            <option value="MISSING">Missing</option>
          </NativeSelect>
        )}
        <Button type="submit">Save scan</Button>
      </form>
      {message && <p role="status" className={message.bad ? "text-t-out" : "text-muted"}>{message.text}</p>}
      <SavedList saved={saved} />
      <ul className="divide-y divide-line">{job.lines.map((l) => <LineRow key={l.id} line={l} />)}</ul>
    </div>
  );
}
