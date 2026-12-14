"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { GatePrefill } from "@/lib/scan-accessory-choice";
import type { LeaveScope } from "@/lib/warehouse-leave-scope";
import { PromptFrame, type PromptVariant } from "@/components/warehouse/prompt-frame";

/** Reason chips for leaving a DEFAULT accessory behind (§9.5). */
const LEAVE_REASONS = ["Still charging", "Out of stock", "Client supplies", "Not needed"] as const;

export interface GateAccessory {
  id: string;
  name: string;
  tier: "DEFAULT" | "OPTIONAL";
  /** Parent line the accessory rides with. */
  parentName: string;
  /** D9: the office's note on the plan, prefilled into the reason, editable. */
  officeNote: string;
  /** Q8: other lines of the parent's model still to pick this same accessory; absent when it can't be skipped on the
   *  plan (no permission, a free-text accessory, none left). */
  sameModel?: { name: string; count: number };
}

export type GateDecision = { id: string; action: "pack" | "leave"; reason: string; scope?: LeaveScope };

/** A DEFAULT left behind needs a reason; OPTIONAL and packed ones do not (§9.5). */
export function gateReady(rows: GateAccessory[], decisions: Record<string, GateDecision | undefined>): boolean {
  return rows.every((r) => {
    const d = decisions[r.id];
    if (!d) return false;
    return d.action === "pack" || r.tier === "OPTIONAL" || d.reason.trim().length > 0;
  });
}

/** The chip's pre-decisions as starting rows (a Leave starts on its office note, D9). */
function startingDecisions(rows: GateAccessory[], prefill: GatePrefill): Record<string, GateDecision | undefined> {
  const out: Record<string, GateDecision | undefined> = {};
  for (const r of rows) {
    const p = prefill[r.id];
    if (p) out[r.id] = { id: r.id, action: p.action, reason: p.action === "leave" ? r.officeNote : "" };
  }
  return out;
}

/**
 * The deploy gate: shown ONLY when an accessory is unpacked or skipped. One row per accessory with `Pack now` /
 * `Leave`; leaving a DEFAULT asks why, with the reason prefilled from the office note (D9) — still logged by the caller.
 * The run bar's Accessories chip pre-decides the rows (`prefill`); a reason can then be widened (Q8): `Every <model>
 * on this job` or `All left behind`. A dialog with the camera closed, a card in the scanner's panel with it open.
 */
export function DeployGateDialog({
  rows, onConfirm, onCancel, variant = "dialog", prefill = {},
}: {
  rows: GateAccessory[];
  onConfirm: (decisions: GateDecision[]) => void;
  onCancel: () => void;
  variant?: PromptVariant;
  prefill?: GatePrefill;
}) {
  const [decisions, setDecisions] = useState<Record<string, GateDecision | undefined>>(() => startingDecisions(rows, prefill));
  const set = (r: GateAccessory, action: "pack" | "leave") =>
    setDecisions((p) => ({ ...p, [r.id]: { id: r.id, action, reason: p[r.id]?.reason || r.officeNote } }));
  const setReason = (id: string, reason: string) =>
    setDecisions((p) => (p[id] ? { ...p, [id]: { ...p[id]!, reason } } : p));
  const setScope = (id: string, scope: LeaveScope) => setDecisions((p) => (p[id] ? { ...p, [id]: { ...p[id]!, scope } } : p));
  const leftDefaults = rows.filter((r) => r.tier === "DEFAULT" && decisions[r.id]?.action === "leave");
  /** `All left behind`: this reason for every DEFAULT left behind on this card. */
  const applyToAll = (from: GateDecision) => setDecisions((p) => {
    const next = { ...p };
    for (const r of leftDefaults) next[r.id] = { ...next[r.id]!, reason: from.reason, scope: r.id === from.id ? "all" : next[r.id]!.scope };
    return next;
  });
  return (
    <PromptFrame
      variant={variant}
      title="Accessories not packed"
      onDismiss={onCancel}
      footer={
        <>
          <Button variant="line" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" disabled={!gateReady(rows, decisions)} onClick={() => onConfirm(Object.values(decisions).filter((x): x is GateDecision => !!x))}>Deploy</Button>
        </>
      }
    >
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <GateRow
            key={r.id} row={r} decision={decisions[r.id]} wide={leftDefaults.length > 1}
            onAction={(action) => set(r, action)} onReason={(reason) => setReason(r.id, reason)}
            onScope={(scope) => (scope === "all" ? applyToAll(decisions[r.id]!) : setScope(r.id, scope))}
          />
        ))}
      </ul>
    </PromptFrame>
  );
}

function GateRow({ row: r, decision: d, wide, onAction, onReason, onScope }: {
  row: GateAccessory; decision: GateDecision | undefined; wide: boolean;
  onAction: (action: "pack" | "leave") => void; onReason: (reason: string) => void; onScope: (scope: LeaveScope) => void;
}) {
  return (
    <li className="flex flex-col gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-40 truncate text-ui-text text-ink">{r.name} <span className="text-muted">· {r.parentName} · {r.tier}</span></span>
        <Button size="sm" variant={d?.action === "pack" ? "primary" : "line"} onClick={() => onAction("pack")}>Pack now</Button>
        <Button size="sm" variant={d?.action === "leave" ? "primary" : "line"} onClick={() => onAction("leave")}>Leave</Button>
      </div>
      {d?.action === "leave" && r.tier === "DEFAULT" && <LeaveReason row={r} decision={d} wide={wide} onReason={onReason} onScope={onScope} />}
    </li>
  );
}

/** A DEFAULT left behind: the reason chips, the reason (D9 prefill), and once given, how far it reaches (Q8). */
function LeaveReason({ row: r, decision: d, wide, onReason, onScope }: {
  row: GateAccessory; decision: GateDecision; wide: boolean; onReason: (reason: string) => void; onScope: (scope: LeaveScope) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        {LEAVE_REASONS.map((c) => (
          <button key={c} type="button" onClick={() => onReason(c)} className="min-h-8 border-b-2 border-transparent text-caption text-muted hover:text-ink">{c}</button>
        ))}
      </div>
      <Input aria-label={`Reason for leaving ${r.name}`} value={d.reason} onChange={(e) => onReason(e.target.value)} placeholder="Why is it staying behind?" />
      {d.reason.trim() && (r.sameModel || wide) && <ScopeChips row={r} decision={d} wide={wide} onScope={onScope} />}
    </div>
  );
}

/** Q8: how far this reason reaches. `Just this one` is the default; the others are offered only when they mean something. */
function ScopeChips({ row, decision, wide, onScope }: {
  row: GateAccessory; decision: GateDecision; wide: boolean; onScope: (scope: LeaveScope) => void;
}) {
  const current = decision.scope ?? "one";
  const chip = (scope: LeaveScope, label: string) => (
    <button
      key={scope} type="button" aria-pressed={current === scope} onClick={() => onScope(scope)}
      className={cn("min-h-9 rounded-full border px-3 text-caption", current === scope ? "border-ink bg-ink text-paper" : "border-line-2 text-ink")}
    >
      {label}
    </button>
  );
  return (
    <div className="flex flex-col gap-1">
      <p className="text-caption text-muted">Use this reason for</p>
      <div className="flex flex-wrap gap-2">
        {chip("one", "Just this one")}
        {row.sameModel && chip("model", `Every ${row.sameModel.name} on this job (${row.sameModel.count} more)`)}
        {wide && chip("all", "All left behind")}
      </div>
    </div>
  );
}
