"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import type { ScanFeedbackKind } from "@/lib/scan-feedback";
import {
  classifyScan,
  type ScanContext,
  type ScanLookup,
  type ScanPlan,
  type ScanStage,
  type ScanTone,
} from "@/lib/warehouse-scan-classify";
import { ADD_INTERNAL_ACTION } from "@/lib/vocabulary";

/** What a stage writer reports back; the strip entry is built from it here, once. */
export interface ScanActOutcome {
  text: string;
  tone?: ScanTone;
  /** `AnnouncedWrite.scanUndo`, passed through UNCHANGED (same closure as the toast). */
  undo?: () => void | Promise<void>;
  /** Warning outcomes: queue/run the prep check. */
  action?: { label: string; onSelect: () => void | Promise<void> };
}

type Offer = Extract<ScanPlan, { kind: "offerAdd" }>;

/** Everything the page owns, injected so the pipeline is one testable unit. */
export interface WarehouseScanDeps {
  stage: ScanStage;
  /** `prep` writes for the stage; `check` resolves and shows, with NO write. */
  mode: "prep" | "check";
  lookup: (raw: string, stage: ScanStage) => Promise<ScanLookup>;
  context: () => ScanContext;
  /** Make a scanned case active. An outcome replaces the default `Active case: X` line (a sealed case asks first). */
  setCase: (containerId: string) => ScanActOutcome | void;
  verifyKitMember: (p: { kitId: string; assetId: string; name: string }) => void;
  actKit: (p: { kitId: string; lineItemId: string; name: string }) => Promise<ScanActOutcome>;
  act: (p: { lineItemId: string; assetId: string | null; name: string; tag: string }) => Promise<ScanActOutcome>;
  /** Check-only: describe the item (flags, `Run check`) without writing. */
  describe: (p: { lineItemId: string; assetId: string | null; name: string }) => ScanActOutcome;
  /** A kit unit scanned at pick onto a loose line: the host confirms before anything is written. */
  borrow: (p: Extract<ScanPlan, { kind: "borrow" }>) => Promise<ScanActOutcome>;
  /** Put the offered item on the job and act on it. Rejects when the add is refused (nothing written): the offer stays. */
  addAndAct: (offer: Offer, tag: string) => Promise<ScanActOutcome>;
  /** Neutral "not saved, needs signal" for the online-direct stages when offline. */
  isOffline?: () => boolean;
  /**
   * Offline: save the raw scan durably instead (the Pick stage's prep queue, `scanIntake` op `prep`). Returns
   * whether it was saved; the strip then says so. Without it an offline scan is only reported as not saved.
   */
  saveOffline?: (tag: string) => boolean;
  play: (kind: ScanFeedbackKind) => void;
}

const FEEDBACK: Record<ScanTone, ScanFeedbackKind> = { success: "success", warning: "exception", error: "error", neutral: "info" };
const MAX_ENTRIES = 5;
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * ONE scan pipeline for the warehouse job page (spec §5.7): wedge, camera and
 * dock all call `scan(raw)`. Every outcome becomes exactly one strip entry
 * synchronously with its tone, so a failed / waiting / needs-check scan is
 * visible within the same tick it resolves (§13), and `undo` is the caller's
 * `scanUndo` closure, never a second reverse.
 */
export function useWarehouseScan(deps: WarehouseScanDeps) {
  const [entries, setEntries] = useState<ScanStripEntry[]>([]);
  const seq = useRef(0);
  const d = useRef(deps);
  useEffect(() => { d.current = deps; });

  const nextId = useCallback(() => `scan-${++seq.current}`, []);
  const push = useCallback((o: ScanActOutcome & { tone: ScanTone } & Pick<ScanStripEntry, "tag" | "offer">, id = nextId()) => {
    d.current.play(FEEDBACK[o.tone]);
    setEntries((prev) => [{ id, tone: o.tone, text: o.text, tag: o.tag, offer: o.offer, undo: o.undo, action: o.action }, ...prev].slice(0, MAX_ENTRIES));
  }, [nextId]);
  const dismiss = useCallback((id: string) => setEntries((prev) => prev.filter((e) => e.id !== id)), []);

  const guarded = useCallback(async (run: () => Promise<ScanActOutcome>, failure: string) => {
    try {
      const o = await run();
      push({ ...o, tone: o.tone ?? "success" });
    } catch (e) {
      push({ text: errorText(e, failure), tone: "error" });
    }
  }, [push]);

  /**
   * Gear this job has no line left for: one entry that offers to add it. One scan adds once: taking the offer spends it,
   * and only a refused add (nothing was written) offers again, with the reason. With no signal nothing is tried.
   */
  const offerAdd = (p: Offer, tag: string, said: { text: string; tone: ScanTone; offer: "new" | "again" }) => {
    const id = nextId();
    let taken = false;
    const amend = (patch: Partial<ScanStripEntry>) => setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    const take = async () => {
      if (taken) return;
      if (d.current.isOffline?.()) { amend({ text: `${p.name} not added — needs signal`, tone: "neutral", offer: "again" }); return; }
      taken = true;
      amend({ text: `Adding ${p.name}…`, tone: "neutral", offer: undefined, action: undefined });
      try {
        const o = await d.current.addAndAct(p, tag);
        dismiss(id);
        // Only an outcome with its own Undo stays on the scanner's card; the live read words everything else.
        push({ ...o, tone: o.tone ?? "success", ...(o.undo ? { tag } : {}) });
      } catch (e) {
        dismiss(id);
        offerAdd(p, tag, { text: errorText(e, "Could not add to job"), tone: "error", offer: "again" });
      }
    };
    push({ ...said, tag, action: { label: ADD_INTERNAL_ACTION, onSelect: take } }, id);
  };

  const handlersFor = (tag: string): Record<ScanPlan["kind"], (p: never) => void | Promise<void>> => ({
    setCase: (p: Extract<ScanPlan, { kind: "setCase" }>) => {
      const o = d.current.setCase(p.containerId);
      push(o ? { ...o, tone: o.tone ?? "neutral" } : { text: `Active case: ${p.label}`, tone: "neutral" });
    },
    verifyKitMember: (p: Extract<ScanPlan, { kind: "verifyKitMember" }>) => { d.current.verifyKitMember(p); push({ text: `Verified: ${p.name}`, tone: "success" }); },
    borrow: (p: Extract<ScanPlan, { kind: "borrow" }>) => guarded(() => (d.current.mode === "check" ? Promise.resolve(d.current.describe(p)) : d.current.borrow(p)), "Scan failed"),
    kit: (p: Extract<ScanPlan, { kind: "kit" }>) => guarded(() => d.current.actKit(p), "Failed to prep kit"),
    act: (p: Extract<ScanPlan, { kind: "act" }>) => guarded(async () => (d.current.mode === "check" ? d.current.describe(p) : d.current.act(p)), "Scan failed"),
    offerAdd: (p: Offer) => offerAdd(p, tag, { text: `${p.name} is not on this job`, tone: "error", offer: "new" }),
    duplicate: (p: Extract<ScanPlan, { kind: "duplicate" }>) => push({ text: `${p.name} is already in this scan batch`, tone: "warning" }),
    refuse: (p: Extract<ScanPlan, { kind: "refuse" }>) => push({ text: p.text, tone: p.tone }),
  });

  const scan = useCallback(async (raw: string) => {
    const tag = raw.trim();
    if (!tag) return;
    const { stage, lookup, context, isOffline, saveOffline } = d.current;
    let result: ScanLookup | null = null;
    const ctx = context();
    const offlineSave = () => saveOffline?.(tag)
      ? push({ text: `${tag} saved on this phone · syncs when back online`, tone: "neutral" })
      : push({ text: `${tag} not saved — needs signal`, tone: "neutral" });
    if (!ctx.containersByTag.has(tag)) {
      // No signal: the lookup is a server call that cannot answer, so save the scan durably straight away.
      if (saveOffline && isOffline?.()) { offlineSave(); return; }
      try {
        result = await lookup(tag, stage);
      } catch (e) {
        if (isOffline?.()) offlineSave();
        else push({ text: errorText(e, "Scan failed"), tone: "error" });
        return;
      }
    }
    const plan = classifyScan(tag, result, stage, ctx);
    await (handlersFor(tag)[plan.kind] as (p: ScanPlan) => void | Promise<void>)(plan);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers read live deps through `d`
  }, [push, guarded]);

  return { scan, entries, dismiss };
}
