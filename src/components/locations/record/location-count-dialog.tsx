"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScanDock } from "@/components/ui/scan-dock";
import { groupByBin, type CountResult, type CountState, type CountUnit, type SeenUnit } from "@/lib/location-count";
import { plural } from "@/lib/list-write-toast";
import { cn, focusRing } from "@/lib/utils";

/**
 * `Start a count…` (the simple count, owner decision 2026-12-01). Stage one: scan or tick what is on the shelf. Stage two, `Finish count`:
 * what is Missing (expected here, not seen) and what is Unexpected (seen, recorded elsewhere), each resolved with an existing write. The
 * session is client state, closed with the dialog; this component only renders it (`useLocationCount` owns the state and the writes).
 */
export interface LocationCountView {
  open: boolean;
  close: () => void;
  loading: boolean;
  tooBig: boolean;
  cap: number;
  state: CountState | null;
  result: CountResult | null;
  toggleTick: (id: string) => void;
  tickAll: (ids: string[]) => void;
  scan: (raw: string) => void;
  /** The dock camera's live panel (the tally and the last few scans). */
  livePanel?: React.ReactNode;
  binId: string | null;
  setBinId: (id: string | null) => void;
  moveHere?: (u: SeenUnit) => Promise<void>;
  reportMissing?: (units: CountUnit[]) => Promise<void>;
}

function Row({ children, className }: { children: React.ReactNode; className?: string }) {
  return <li className={cn("flex min-h-11 items-center gap-3 border-t border-line px-1 py-1.5 text-table-cell md:min-h-9", className)}>{children}</li>;
}

function Tick({ unit, on, onToggle }: { unit: CountUnit; on: boolean; onToggle: () => void }) {
  return (
    <Row>
      <button type="button" role="checkbox" aria-checked={on} aria-label={`${unit.tag} is on the shelf`} onClick={onToggle}
        className={cn("grid size-5 shrink-0 place-items-center rounded border", on ? "border-ink bg-ink text-paper" : "border-control-line bg-card", focusRing)}>
        {on ? <span aria-hidden="true" className="text-[11px] leading-none">✓</span> : null}
      </button>
      <span className="t-mono font-medium text-ink">{unit.tag}</span>
      <span className="min-w-0 flex-1 truncate text-muted">{unit.name}</span>
    </Row>
  );
}

function Counting({ v, onFinish }: { v: LocationCountView; onFinish: () => void }) {
  const r = v.result!;
  const groups = groupByBin(v.state!.expected);
  return (
    <div className="space-y-3">
      <ScanDock onScan={v.scan} mode="count" onModeChange={() => {}} modes={[]} placeholder="Scan or type a tag" cameraPanel={v.livePanel} />
      <p className="text-caption text-muted" aria-live="polite">
        {r.seen} of {plural(r.total, "unit")} seen{r.unexpected.length > 0 ? ` · ${r.unexpected.length} not recorded here` : ""}
      </p>
      {groups.length === 0 ? <p className="py-4 text-table-cell text-muted">Nothing is recorded on the shelf here. Scan what you find.</p> : (
        <div className="max-h-[45vh] overflow-y-auto">
          {groups.map((g) => (
            <section key={g.binId ?? "here"} aria-label={g.binName ?? "Stored directly here"}>
              <div className="flex items-center gap-3 pb-1 pt-2">
                <h3 className="text-caption font-semibold text-muted">{g.binName ? `Bin ${g.binName}` : "Stored here"}</h3>
                <button type="button" className={cn("text-caption text-link hover:underline", focusRing)} onClick={() => v.tickAll(g.units.map((u) => u.id))}>Tick all</button>
              </div>
              <ul>{g.units.map((u) => <Tick key={u.id} unit={u} on={v.state!.ticked.has(u.id) || v.state!.scanned.has(u.id)} onToggle={() => v.toggleTick(u.id)} />)}</ul>
            </section>
          ))}
        </div>
      )}
      <div className="flex justify-end"><Button type="button" onClick={onFinish}>Finish count</Button></div>
    </div>
  );
}

function MissingSection({ v, r }: { v: LocationCountView; r: CountResult }) {
  const [confirmAll, setConfirmAll] = useState(false);
  return (
        <section aria-label="Missing">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-caption font-semibold text-muted">Missing</h3>
            {v.reportMissing && !confirmAll ? <button type="button" className={cn("text-caption text-link hover:underline", focusRing)} onClick={() => setConfirmAll(true)}>Report all {r.missing.length} missing…</button> : null}
          </div>
          {confirmAll && v.reportMissing ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-[var(--r)] border border-line bg-paper-2 px-3 py-2 text-table-cell">
              <span className="min-w-0 flex-1">Report {plural(r.missing.length, "unit")} missing? Each is marked Lost and gets a repair record. Undo is on the toast.</span>
              <Button type="button" size="sm" variant="line" onClick={() => setConfirmAll(false)}>Cancel</Button>
              <Button type="button" size="sm" onClick={() => { setConfirmAll(false); void v.reportMissing!(r.missing); }}>Report {r.missing.length} missing</Button>
            </div>
          ) : null}
          <ul className="mt-1 max-h-[30vh] overflow-y-auto">
            {r.missing.map((u) => (
              <Row key={u.id}>
                <span className="t-mono font-medium text-ink">{u.tag}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{u.name}{u.binName ? ` · bin ${u.binName}` : ""}</span>
                {v.reportMissing ? <Button type="button" size="sm" variant="line" onClick={() => void v.reportMissing!([u])}>Report missing</Button> : null}
              </Row>
            ))}
          </ul>
        </section>
  );
}

function UnexpectedSection({ v, r, bins }: { v: LocationCountView; r: CountResult; bins: { id: string; name: string }[] }) {
  return (
        <section aria-label="Unexpected">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-caption font-semibold text-muted">Unexpected</h3>
            {v.moveHere && bins.length > 0 ? (
              <label className="flex items-center gap-2 text-caption text-ink-2">
                File into
                <select aria-label="File into" className="h-8 rounded-[var(--r)] border border-line bg-card px-2 text-table-cell text-ink" value={v.binId ?? ""} onChange={(e) => v.setBinId(e.target.value || null)}>
                  <option value="">No bin</option>
                  {bins.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </label>
            ) : null}
          </div>
          <ul className="mt-1 max-h-[30vh] overflow-y-auto">
            {r.unexpected.map((u) => (
              <Row key={u.id}>
                <span className="t-mono font-medium text-ink">{u.tag}</span>
                <span className="min-w-0 flex-1 truncate text-muted">{u.name} · {u.recordedIn ? `recorded in ${u.recordedIn}` : "no recorded location"}</span>
                {v.moveHere ? <Button type="button" size="sm" variant="line" onClick={() => void v.moveHere!(u)}>Move here</Button> : null}
              </Row>
            ))}
          </ul>
        </section>
  );
}

function Results({ v, bins, onBack }: { v: LocationCountView; bins: { id: string; name: string }[]; onBack: () => void }) {
  const r = v.result!;
  const clean = r.missing.length === 0 && r.unexpected.length === 0;
  return (
    <div className="space-y-4">
      <p className="text-section-title font-bold text-ink">
        {clean ? "Everything is accounted for" : `${plural(r.missing.length, "unit")} missing · ${r.unexpected.length} unexpected`}
      </p>
      <p className="text-caption text-muted">{r.seen} of {plural(r.total, "unit")} seen{r.reported > 0 ? ` · ${r.reported} reported missing` : ""}</p>
      {r.missing.length > 0 ? <MissingSection v={v} r={r} /> : null}
      {r.unexpected.length > 0 ? <UnexpectedSection v={v} r={r} bins={bins} /> : null}

      <div className="flex justify-between">
        <button type="button" className={cn("min-h-11 text-table-cell text-link hover:underline md:min-h-0", focusRing)} onClick={onBack}>Back to counting</button>
        <Button type="button" variant="line" onClick={v.close}>Done</Button>
      </div>
    </div>
  );
}

export function LocationCountDialog({ v, placeName, bins }: { v: LocationCountView; placeName: string; bins: { id: string; name: string }[] }) {
  const [stage, setStage] = useState<"count" | "results">("count");
  return (
    <Dialog open={v.open} onOpenChange={(o) => { if (!o) { v.close(); setStage("count"); } }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Count {placeName}</DialogTitle>
          <DialogDescription>Scan or tick what is on the shelf. Flow then lists what is missing and what is unexpected. Nothing is saved until you resolve a line, and the activity log is the record.</DialogDescription>
        </DialogHeader>
        {v.loading || !v.state || !v.result ? (
          <p className="py-6 text-table-cell text-muted" role="status">Loading what is recorded here…</p>
        ) : v.tooBig ? (
          <p className="py-6 text-table-cell text-ink-2" role="alert">This place holds more than {v.cap} tagged units, more than a count can list. Count one bin at a time instead.</p>
        ) : stage === "count" ? (
          <Counting v={v} onFinish={() => setStage("results")} />
        ) : (
          <Results v={v} bins={bins} onBack={() => setStage("count")} />
        )}
      </DialogContent>
    </Dialog>
  );
}
