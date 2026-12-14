"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, CloudOff, MapPin, Pause } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useLastKnown } from "@/hooks/use-last-known";
import { useIsMobile } from "@/hooks/use-mobile";
import { pickDone, progressWords, smartCard, type CardTone, type SmartScanMode, type SmartScanResult } from "@/lib/smart-scan-card";
import { cn } from "@/lib/utils";
import { api } from "../../../../../convex/_generated/api";

/** The page stages the scanner can run as (Pick / Load out / Returns); the other modes are links. */
export type SmartStage = "pick" | "prepped" | "out" | "returned";
const STAGE_MODE: Record<SmartStage, SmartScanMode> = { pick: "pick", prepped: "loadout", out: "returns", returned: "lookup" };
const MODE_LABEL: Record<SmartScanMode, string> = { pick: "Picking", loadout: "Loading out", returns: "Returns", lookup: "Look up" };

const TONE_CARD: Record<CardTone, string> = {
  success: "border-ok/60 bg-ok-soft",
  warning: "border-warn/60 bg-warn-soft",
  error: "border-t-out/60 bg-out-soft",
  neutral: "border-line-2 bg-elev",
  info: "border-line-2 bg-elev",
};
const TONE_KICKER: Record<CardTone, string> = {
  success: "text-ok", warning: "text-warn", error: "text-t-out", neutral: "text-muted", info: "text-info",
};

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => { window.removeEventListener("online", cb); window.removeEventListener("offline", cb); };
}
const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/**
 * The smart scanner (FEATUREDOCS/12 "Smart scanner"): the live panel beside the camera on the warehouse job page.
 * It renders the ONE scan lookup (`smartScan.lookup`, a subscription keyed on the last tag, so it updates the
 * moment the pipeline's write lands) and the pipeline's own newest strip entry. It never writes: every button
 * either hands a tag back to the page's one scan pipeline (`onScan`, e.g. `Swap to AURA-06`), fires the strip
 * entry's own `undo` / `action` unchanged, or moves the page to another stage.
 */
export function SmartScanPanel({
  orgId, projectId, projectNumber, projectName, stage, lastTag, latest, savedOffline, onScan, onDismiss, onStageChange, runBar, tray, paused, repacking, onDeployAll,
}: {
  orgId: string | undefined;
  projectId: string;
  projectNumber: string | null;
  projectName: string | null;
  stage: SmartStage;
  lastTag: string;
  /** The pipeline's newest strip entry for this stage (its tone, Undo and action are the write's own). */
  latest: ScanStripEntry | null;
  /** Scans saved on this phone, not yet synced. */
  savedOffline: number;
  onScan: (tag: string) => void;
  onDismiss: () => void;
  onStageChange: (stage: SmartStage) => void;
  /** The run's settings (the Case chip), beside the camera. */
  runBar?: ReactNode;
  /** The question waiting for an answer, as a card. */
  tray?: ReactNode;
  /** Reads are dropped until the question is answered: the words that say so. */
  paused?: string | null;
  /** Prepped re-pack is on: a scan moves gear, so the card is the move's own entry, not the load-out read. */
  repacking?: boolean;
  /** The Done card's `Deploy all n` (the Prepped stage's own verb, gate included); absent when nothing backs it. */
  onDeployAll?: () => void;
}) {
  const mode = STAGE_MODE[stage];
  const online = useOnline();
  const isMobile = useIsMobile();
  const [fullList, setFullList] = useState(false);
  const live = useAuthedQuery(api.smartScan.lookup, orgId ? { orgId, projectId, value: lastTag, mode } : "skip");
  // With no signal the read drops to undefined: keep the job's last progress, never the previous tag's card.
  const result = useLastKnown(live, `${projectId}|${mode}`);
  const stale = live === undefined;

  return (
    <div className="flex flex-col gap-4 p-4">
      <ModeChip mode={mode} projectNumber={projectNumber} projectName={projectName} onStageChange={onStageChange} />
      <RunHeader runBar={runBar} tray={tray} paused={paused} />

      {!online && (
        <div className="flex items-start gap-2 rounded-[var(--r)] border border-line-2 bg-elev px-3 py-2 text-caption text-ink-2" role="status">
          <CloudOff className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
          <span>
            No signal. {savedOffline > 0 ? `${savedOffline} scan${savedOffline === 1 ? "" : "s"} saved on this phone.` : "Scans save on this phone."} They sync when you&apos;re back online.
          </span>
        </div>
      )}

      {result === undefined ? (
        <p className="text-caption text-muted">Loading the job…</p>
      ) : (
        <PanelBody
          result={result} mode={mode} lastTag={lastTag} latest={latest} projectNumber={projectNumber}
          card={cardKind(!!repacking, stale, online)}
          onScan={onScan} onDismiss={onDismiss} onNext={() => onStageChange("prepped")} onDeployAll={onDeployAll}
          fullList={fullList || !isMobile} onToggleList={isMobile ? () => setFullList((v) => !v) : undefined}
        />
      )}

      <p className="text-caption text-muted">Aim at any tag. It keeps scanning until you stop.</p>
    </div>
  );
}

/** The run bar, the pause line and the question waiting (docs/designs/scanner-run-mode.md §2). */
function RunHeader({ runBar, tray, paused }: { runBar?: ReactNode; tray?: ReactNode; paused?: string | null }) {
  return (
    <>
      {runBar}
      {paused && (
        <p className="flex items-center gap-2 rounded-[var(--r)] border border-warn/60 bg-warn-soft px-3 py-2 text-caption font-medium text-ink" role="status">
          <Pause className="size-4 shrink-0 text-warn" aria-hidden="true" />{paused}
        </p>
      )}
      {tray}
    </>
  );
}

function PanelBody({ result, mode, lastTag, latest, projectNumber, card, onScan, onDismiss, onNext, onDeployAll, fullList, onToggleList }: {
  result: SmartScanResult; mode: SmartScanMode; lastTag: string; latest: ScanStripEntry | null; projectNumber: string | null;
  /** `live`: this tag's own read. `saved`: no signal, the scan is saved on this phone. `none`: the read is on its way.
   *  `entry`: the write's own strip entry (a re-pack move, which the load-out read can't word). */
  card: CardKind;
  onScan: (tag: string) => void; onDismiss: () => void; onNext: () => void; onDeployAll?: () => void; fullList: boolean; onToggleList?: () => void;
}) {
  return (
    <>
      <ScanCard card={card} result={result} lastTag={lastTag} latest={latest} projectNumber={projectNumber} onScan={onScan} onDismiss={onDismiss} />
      {result.short && <p className="text-caption text-warn">Short {result.short.by} {result.short.modelName} for these dates.</p>}
      {pickDone(result, mode) ? <DoneCard result={result} onNext={onNext} onDeployAll={onDeployAll} /> : <Progress result={result} mode={mode} />}
      {mode === "pick" && <PickList result={result} full={fullList} onToggle={onToggleList} />}
      {result.truncated && <p className="text-caption text-muted">Some places weren&apos;t looked up (big job).</p>}
    </>
  );
}

type CardKind = "live" | "saved" | "none" | "entry";

/** Which card the last scan gets: a re-pack's own entry, its live read, or (no read yet) saved / nothing. */
function cardKind(repacking: boolean, stale: boolean, online: boolean): CardKind {
  if (repacking) return "entry";
  if (!stale) return "live";
  return online ? "none" : "saved";
}

function ScanCard({ card, result, lastTag, latest, projectNumber, onScan, onDismiss }: {
  card: CardKind; result: SmartScanResult; lastTag: string; latest: ScanStripEntry | null; projectNumber: string | null;
  onScan: (tag: string) => void; onDismiss: () => void;
}) {
  if (!lastTag) return null;
  if (card === "live") return <LiveCard result={result} lastTag={lastTag} latest={latest} projectNumber={projectNumber} onScan={onScan} onDismiss={onDismiss} />;
  if (card === "saved") return <SavedCard tag={lastTag} own={latest && latest.text.includes(lastTag) ? latest : null} />;
  if (card === "entry" && latest) return <EntryCard entry={latest} />;
  return null;
}

function ModeChip({ mode, projectNumber, projectName, onStageChange }: {
  mode: SmartScanMode; projectNumber: string | null; projectName: string | null; onStageChange: (s: SmartStage) => void;
}) {
  const job = projectNumber ? `#${projectNumber}${projectName ? ` ${projectName}` : ""}` : "this job";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex min-h-11 max-w-full items-center gap-1.5 self-start rounded-full border border-line-2 bg-elev px-3 text-caption font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
          aria-label={`Scanning for: ${MODE_LABEL[mode]}, ${job}. Change`}
        >
          <span className="truncate">{MODE_LABEL[mode]} · {job}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>What are you scanning for?</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuItem onClick={() => onStageChange("pick")}>
          <ModeRow title={`Pick for ${job}`} hint="Checks against its pick list, packs into cases" />
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onStageChange("prepped")}>
          <ModeRow title="Load out" hint="Prepped gear onto the truck; flags anything not prepped" />
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onStageChange("out")}>
          <ModeRow title="Returns" hint="Back from this job; flags missing and damaged" />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/locations"><ModeRow title="Stocktake a location" hint="Count a shelf from its page" /></Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/scan"><ModeRow title="Check or test & tag" hint="The Scan page" /></Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/warehouse?mode=returning"><ModeRow title="Returns from any job" hint="Works out which job each tag came back from" /></Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModeRow({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="flex flex-col">
      <span className="text-ui-text text-ink">{title}</span>
      <span className="text-caption text-muted">{hint}</span>
    </span>
  );
}

function LiveCard({ result, lastTag, latest, projectNumber, onScan, onDismiss }: {
  result: SmartScanResult; lastTag: string; latest: ScanStripEntry | null; projectNumber: string | null;
  onScan: (tag: string) => void; onDismiss: () => void;
}) {
  const card = smartCard(result, projectNumber);
  if (!card || !lastTag) return null;
  // The pipeline's own entry for THIS scan (its tone says what the write did; Undo / Add are its own closures).
  const own = latest && latest.text.includes(lastTag) ? latest : null;
  const tone = cardTone(card.tone, own);
  return (
    <section className={cn("flex flex-col gap-3 rounded-[var(--r)] border p-4", TONE_CARD[tone])} aria-live="polite">
      <div className="flex flex-col gap-1">
        <p className={cn("text-caption font-semibold", TONE_KICKER[tone])}>{card.kicker}</p>
        <p className="text-reading-body font-semibold text-ink">{card.headline}</p>
        {card.detail && <p className="text-ui-text text-ink-2">{card.detail}</p>}
        {own && own.text !== card.detail && <p className="text-caption text-muted">{own.text}</p>}
      </div>
      <VerdictExtras verdict={result.verdict} onScan={onScan} />
      <CardActions verdict={result.verdict} own={own} onDismiss={onDismiss} />
    </section>
  );
}

/** A scan taken with no signal. Its words are the write's own strip entry (saved on this phone, or not saved), so the
 *  card can never claim a scan was kept that wasn't. */
function SavedCard({ tag, own }: { tag: string; own: ScanStripEntry | null }) {
  return (
    <section className={cn("flex flex-col gap-1 rounded-[var(--r)] border p-4", TONE_CARD.neutral)} aria-live="polite">
      <p className={cn("text-caption font-semibold", TONE_KICKER.neutral)}>No signal</p>
      <p className="text-reading-body font-semibold text-ink">{tag}</p>
      <p className="text-ui-text text-ink-2">{own?.text ?? "Saving on this phone…"}</p>
    </section>
  );
}

/** A re-pack scan: the write's own words, tone and Undo (the toast's closure, fired unchanged). */
function EntryCard({ entry }: { entry: ScanStripEntry }) {
  const undo = entry.undo;
  return (
    <section className={cn("flex flex-col gap-3 rounded-[var(--r)] border p-4", TONE_CARD[entry.tone])} aria-live="polite">
      <div className="flex flex-col gap-1">
        <p className={cn("text-caption font-semibold", TONE_KICKER[entry.tone])}>Re-pack</p>
        <p className="text-reading-body font-semibold text-ink">{entry.text}</p>
      </div>
      {undo && <div className="flex gap-2"><Button variant="line" size="sm" onClick={() => void undo()}>Undo</Button></div>}
    </section>
  );
}

/** The write's own tone wins (a refused pack is red even if the read said Packing), except over the read's red. */
function cardTone(read: CardTone, own: ScanStripEntry | null): CardTone {
  if (!own || own.tone === "neutral" || read === "error") return read;
  return own.tone;
}

type Verdict = SmartScanResult["verdict"];

function VerdictExtras({ verdict, onScan }: { verdict: Verdict; onScan: (tag: string) => void }) {
  if (verdict.kind === "blocked" && verdict.swaps.length > 0) return <SwapList swaps={verdict.swaps} onScan={onScan} />;
  if (verdict.kind === "not_on_job" && verdict.suggestion) return <Suggestion s={verdict.suggestion} onScan={onScan} />;
  if (verdict.kind === "case" && verdict.rows.length > 0) return <CaseRows rows={verdict.rows} />;
  return null;
}

type SwapRow = Extract<Verdict, { kind: "blocked" }>["swaps"][number];

function SwapList({ swaps, onScan }: { swaps: SwapRow[]; onScan: (tag: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-muted">Swap in the same model</p>
      {swaps.map((s, i) => (
        <div key={s.assetId} className="flex items-center justify-between gap-3 rounded-[var(--r)] border border-line bg-paper px-3 py-2">
          <span className="flex min-w-0 flex-col">
            <span className="text-ui-text font-medium text-ink">{s.tag} <span className="text-caption text-ok">Available</span></span>
            {s.place && <PlaceText place={s.place} />}
          </span>
          <Button variant={i === 0 ? "primary" : "line"} size="sm" onClick={() => onScan(s.tag)}>Swap to {s.tag}</Button>
        </div>
      ))}
      <p className="text-caption text-muted">Or just scan {swaps[0].tag} and it swaps.</p>
    </div>
  );
}

function Suggestion({ s, onScan }: { s: SwapRow & { modelName: string }; onScan: (tag: string) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--r)] border border-line bg-paper px-3 py-2">
      <span className="flex min-w-0 flex-col">
        <span className="text-caption text-muted">Did you mean</span>
        <span className="text-ui-text font-medium text-ink">{s.modelName} · {s.tag}</span>
        {s.place && <PlaceText place={s.place} />}
      </span>
      <Button variant="line" size="sm" onClick={() => onScan(s.tag)}>Pick {s.tag}</Button>
    </div>
  );
}

function CaseRows({ rows }: { rows: Extract<Verdict, { kind: "case" }>["rows"] }) {
  return (
    <ul className="flex flex-col divide-y divide-line rounded-[var(--r)] border border-line bg-paper">
      {rows.map((r) => (
        <li key={r.lineItemId} className="flex items-center justify-between gap-3 px-3 py-2">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-ui-text text-ink">{r.name}</span>
            {r.tags.length > 0 && <span className="truncate font-mono text-caption text-muted">{r.tags.join(" · ")}</span>}
          </span>
          <span className={cn("shrink-0 text-caption", r.packed >= r.of ? "text-ok" : "text-warn")}>
            {r.packed >= r.of ? `${r.packed} of ${r.of}` : `${r.of - r.packed} not scanned`}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Undo and the action are the strip entry's own closures, fired unchanged; Leave it off only clears the card. */
function CardActions({ verdict, own, onDismiss }: { verdict: Verdict; own: ScanStripEntry | null; onDismiss: () => void }) {
  const leaveOff = verdict.kind === "not_on_job" || verdict.kind === "blocked";
  const undo = own?.undo;
  const action = own?.action;
  return (
    <div className="flex flex-wrap gap-2 empty:hidden">
      {undo && <Button variant="line" size="sm" onClick={() => void undo()}>Undo</Button>}
      {action && <Button variant="line" size="sm" onClick={() => void action.onSelect()}>{actionWords(verdict, action.label)}</Button>}
      {leaveOff && <Button variant="ghost" size="sm" onClick={onDismiss}>Leave it off</Button>}
    </div>
  );
}

/** The pipeline's `Add & prep` reads `Add as extra` on a not-on-this-job card (the mockup's words, the same write). */
const actionWords = (verdict: Verdict, label: string) => (verdict.kind === "not_on_job" && label === "Add & prep" ? "Add as extra" : label);

function PlaceText({ place }: { place: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-caption text-muted">
      <MapPin className="size-3" aria-hidden="true" />{place}
    </span>
  );
}

function Progress({ result, mode }: { result: SmartScanResult; mode: SmartScanMode }) {
  const p = progressWords(result.progress, mode);
  const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-reading-body font-semibold text-ink">{p.text}</p>
        {result.progress.cases > 0 && <p className="text-caption text-muted">{result.progress.cases} case{result.progress.cases === 1 ? "" : "s"}</p>}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-label={p.text}>
        <div className="h-full rounded-full bg-[var(--green)] transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** To pick is done: scan the load-out on Prepped (the checked path), or send it all out now through the same gate. */
function DoneCard({ result, onNext, onDeployAll }: { result: SmartScanResult; onNext: () => void; onDeployAll?: () => void }) {
  return (
    <section className="flex flex-col gap-2 rounded-[var(--r)] border border-ok/60 bg-ok-soft p-4">
      <p className="text-caption font-semibold text-ok">Ready to prep</p>
      <p className="text-reading-body font-semibold text-ink">All {result.progress.total} packed.</p>
      <p className="text-ui-text text-ink-2">{result.progress.cases > 0 ? `${result.progress.cases} cases. ` : ""}Nothing left to pick.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={onNext}>Go to Prepped</Button>
        {onDeployAll && result.progress.packed > 0 && <Button variant="line" size="sm" onClick={onDeployAll}>Deploy all {result.progress.packed}</Button>}
      </div>
    </section>
  );
}

function PickList({ result, full, onToggle }: { result: SmartScanResult; full: boolean; onToggle?: () => void }) {
  const rows = full ? result.pickList : result.nextUp;
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-caption font-semibold text-muted">{full ? "Pick list" : "Next up, nearest first"}</p>
        {onToggle && (
          <button type="button" className="min-h-11 text-caption text-link" onClick={onToggle}>
            {full ? "Next up only" : "Full pick list"}
          </button>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-line rounded-[var(--r)] border border-line">
        {rows.map((r) => {
          const done = r.done >= r.of;
          return (
            <li key={r.lineItemId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-ui-text text-ink">{r.name}</span>
                {r.place && <PlaceText place={r.place} />}
              </span>
              <span className="flex shrink-0 flex-col items-end">
                {full && <span className={cn("text-caption", done ? "text-ok" : "text-muted")}>{done ? "Done" : "To pick"}</span>}
                <span className="text-caption text-ink-2">{r.done} of {r.of}</span>
              </span>
              {r.accessories && <AccessoryRows rows={r.accessories} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** An item's accessories under its row, so the packer sees what goes with it (each with its own count). */
function AccessoryRows({ rows }: { rows: NonNullable<SmartScanResult["pickList"][number]["accessories"]> }) {
  return (
    <ul className="flex w-full flex-col gap-0.5 border-l-2 border-line pl-3" aria-label="Accessories">
      {rows.map((a) => (
        <li key={a.lineItemId} className="flex items-center justify-between gap-3">
          <span className="truncate text-caption text-ink-2">{a.name}</span>
          <span className={cn("shrink-0 text-caption", a.done >= a.of ? "text-ok" : "text-muted")}>{a.done} of {a.of}</span>
        </li>
      ))}
    </ul>
  );
}
