"use client";

import { useRef, useState } from "react";
import type { ScanStripEntry } from "@/components/ui/scan-strip";
import { useProjectContainerWrites } from "@/hooks/use-project-container-writes";
import type { ScanActOutcome } from "@/hooks/use-warehouse-scan";
import type { ScanFeedbackKind } from "@/lib/scan-feedback";
import { planRepackScan, type RepackTarget } from "@/lib/warehouse-repack-scan";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import { announceUnitMove } from "./use-move-to-case";
import type { CaseSelection } from "./use-case-selection";
import type { ScanPrompt, ScanPrompts } from "./use-scan-prompts";
import type { JobStageKey } from "./stage-card";

type Tone = ScanStripEntry["tone"];
type Outcome = { text: string; tone: Tone; undo?: ScanActOutcome["undo"] };
const FEEDBACK: Record<Tone, ScanFeedbackKind> = { success: "success", warning: "exception", error: "error", neutral: "info", info: "info" };
const MAX_ENTRIES = 5;

/** Re-pack is off, or on with a target (`undefined` until a case is scanned or chosen). */
type RepackState = { target: RepackTarget | undefined } | null;

/**
 * Re-pack on Prepped (docs/designs/scanner-run-mode.md Phase 1b): its OWN switch in the scanner's run bar, never the
 * toolbar's To pick case, so a case left chosen can't turn load-out scans into moves. Off (the default) a Prepped scan
 * loads out exactly as before. On, a case tag sets where gear goes (a sealed case asks `Unseal and pack`), and a gear
 * tag moves it there through the existing `moveUnits` write with its exact Undo (`announceUnitMove`, one closure for the
 * toast and the strip). Gear packed in another case asks first (a blocking prompt). Leaving Prepped switches it off.
 */
export function useRepack(deps: {
  stage: JobStageKey;
  lineItems: LineItem[];
  cases: CaseSelection;
  prompts: ScanPrompts;
  checkOnly: boolean;
  play: (kind: ScanFeedbackKind) => void;
}) {
  const { stage, cases, prompts } = deps;
  const writes = useProjectContainerWrites();
  const [state, setState] = useState<RepackState>(null);
  const [entries, setEntries] = useState<ScanStripEntry[]>([]);
  const [pending, setPending] = useState(false);
  const seq = useRef(0);
  // Re-pack is a Prepped run: switching stage switches it off, so it never waits on a later visit.
  const [prevStage, setPrevStage] = useState(stage);
  if (prevStage !== stage) {
    setPrevStage(stage);
    if (state) setState(null);
  }
  const on = stage === "prepped" && state !== null;
  const target = state?.target;
  const labelOf = (id: string) => cases.containerLabelById.get(id) ?? "the case";
  const placeWords = (t: RepackTarget) => (t === null ? "Loose" : labelOf(t));

  const push = (o: Outcome) => {
    deps.play(FEEDBACK[o.tone]);
    setEntries((prev) => [{ id: `repack-${++seq.current}`, tone: o.tone, text: o.text, undo: o.undo }, ...prev].slice(0, MAX_ENTRIES));
  };

  /** A case for the target: an open one at once, a sealed one asks to unseal first (the seal vouches for its contents). */
  const chooseCase = (id: string): Outcome => {
    const c = cases.realContainers.find((x) => x.id === id);
    if (c?.sealedAt != null) {
      setState({ target: undefined });
      prompts.push({ kind: "unseal", key: `case:${id}`, containerId: id, label: c.label, then: "repack" });
      return { text: `${c.label} is sealed: unseal it to re-pack into it`, tone: "warning" };
    }
    setState({ target: id });
    return { text: `Re-packing into ${labelOf(id)}`, tone: "neutral" };
  };

  /** The run bar's choice: `off`, a case, Loose (`null`), or on with no target yet (`undefined`). */
  const choose = (next: RepackTarget | undefined | "off") => {
    if (next === "off") setState(null);
    else if (typeof next === "string") push(chooseCase(next));
    else setState({ target: next });
  };

  const move = async (unitIds: string[], to: RepackTarget, name: string): Promise<Outcome> => {
    setPending(true);
    try {
      const { auditId } = await writes.moveUnits(unitIds, to);
      const words = `Moved ${name} ${to === null ? "to Loose" : `into ${labelOf(to)}`}`;
      return { text: words, tone: "success", undo: announceUnitMove(writes, words, auditId) };
    } catch (e) {
      return { text: e instanceof Error && e.message ? e.message : "Could not move it", tone: "error" };
    } finally {
      setPending(false);
    }
  };

  const plan = async (tag: string, to: RepackTarget): Promise<Outcome> => {
    const p = planRepackScan(tag, deps.lineItems, to, labelOf);
    if (p.kind === "refuse") return { text: p.text, tone: p.tone };
    if (p.kind === "here") return { text: `${p.name} is already in ${placeWords(to)}`, tone: "neutral" };
    if (deps.checkOnly) return { text: `${p.name}: ${p.kind === "ask" ? `in ${p.from}` : "loose"} (check only, nothing moved)`, tone: "info" };
    if (typeof navigator !== "undefined" && !navigator.onLine) return { text: `${p.name} not moved — needs signal`, tone: "neutral" };
    if (p.kind === "ask") {
      prompts.push({ kind: "repack", key: `repack:${p.unitIds[0]}`, unitIds: p.unitIds, name: p.name, from: p.from, target: to, to: placeWords(to) });
      return { text: `${p.name} is in ${p.from}: move it to ${placeWords(to)}?`, tone: "warning" };
    }
    return move(p.unitIds, to, p.name);
  };

  /** One re-pack scan: a case tag sets the target; anything else moves (or asks) per `planRepackScan`. */
  const scan = async (raw: string) => {
    const tag = raw.trim();
    if (!tag) return;
    const c = cases.realContainers.find((x) => x.tag === tag);
    if (c) { push(chooseCase(c.id)); return; }
    if (target === undefined) { push({ text: `${tag}: scan a case first, or choose one above`, tone: "warning" }); return; }
    push(await plan(tag, target));
  };

  /** `Move it` on the ask card: the same write, to the target the question named. */
  const confirm = async (prompt: Extract<ScanPrompt, { kind: "repack" }>) => {
    prompts.resolve(prompt.id);
    push(await move(prompt.unitIds, prompt.target, prompt.name));
  };
  const leave = (prompt: Extract<ScanPrompt, { kind: "repack" }>) => {
    prompts.resolve(prompt.id);
    push({ text: `${prompt.name} left in ${prompt.from}`, tone: "neutral" });
  };
  /** An unsealed case becoming the target (the unseal card's answer). */
  const setTarget = (id: string) => setState({ target: id });

  return { on, target, pending, entries, choose, scan, confirm, leave, setTarget };
}
export type Repack = ReturnType<typeof useRepack>;
