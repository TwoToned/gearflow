"use client";

import { createContext, useContext, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Check, ChevronDown, Lock, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ContainerChoice } from "@/lib/warehouse-container-choice";
import { ACCESSORY_CHOICE_WORDS, ACCESSORY_PICK_HINTS, SCAN_ACCESSORY_CHOICES, type ScanAccessoryChoice } from "@/lib/scan-accessory-choice";
import type { ScanCheckMode } from "@/components/warehouse/scan-prep-dialogs";
import type { CaseChip } from "../case-chips";
import type { ReturnConditionValue } from "../job-types";

/** The scanner's mode pill, which leads the run bar's chip row (provided by the smart scan panel): one line holds
 *  what you're scanning for and the run's main setting, so the camera keeps its height. */
export const RunBarLead = createContext<ReactNode>(null);

/** The run bar's one line: the mode pill, the stage's main chip, then the ⋯ of everything else. */
function RunRow({ children }: { children: ReactNode }) {
  const lead = useContext(RunBarLead);
  return <div className="flex min-w-0 items-center gap-2">{lead}{children}</div>;
}

/** The chip's word for a choice: nothing chosen means the PM's plan decides each line's case. */
export function caseChoiceWords(choice: ContainerChoice, cases: readonly CaseChip[]): string {
  if (choice === undefined) return "Planned";
  if (choice === null) return "Loose";
  return cases.find((c) => c.id === choice)?.label ?? "Case";
}

/**
 * The scanner's run bar (docs/designs/scanner-run-mode.md §2, §3): the run's settings beside the camera, so changing one
 * never means closing it. Phase 1 holds the Case chip: the SAME choice the page toolbar sets (one source), with the
 * job's cases and their packed counts, sealed cases locked (choosing one asks to unseal), and `+ New case`: a name, or
 * the next scan of a case's tag.
 */
export function ScanRunBar({ cases, choice, onChoose, newCase, checks, accessories }: {
  cases: readonly CaseChip[];
  choice: ContainerChoice;
  onChoose: (next: ContainerChoice) => void;
  newCase: NewCaseControl;
  /** Checks (Phase 2, in the ⋯): the page's own check timing and Check only. */
  checks?: ChecksControl;
  /** Accessories (Phase 3, in the ⋯). */
  accessories?: AccessoriesControl;
}) {
  return (
    <div className="flex flex-col gap-2">
      <RunRow>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <RunChip name="Case" value={caseChoiceWords(choice, cases)} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={8} className="w-64 max-h-[min(60dvh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Pack into</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onChoose(undefined)}>
              <CaseRow title="Planned" hint="Each line goes where the plan says" chosen={choice === undefined} />
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChoose(null)}>
              <CaseRow title="Loose" hint="Not in a case" chosen={choice === null} />
            </DropdownMenuItem>
            {cases.map((c) => (
              <DropdownMenuItem key={c.id} onClick={() => onChoose(c.id)}>
                <CaseRow title={c.label} hint={`${c.packed} packed${c.sealed ? " · sealed" : ""}`} sealed={c.sealed} chosen={choice === c.id} />
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={newCase.start}>
              <Plus className="size-4" aria-hidden="true" />New case
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {(checks || accessories) && <RunSettingsMenu checks={checks} accessories={accessories} stage="pick" />}
      </RunRow>
      {checks?.checkOnly.on && <CheckOnlyLine toggle={checks.checkOnly.toggle} />}
      {newCase.open && <NewCaseForm control={newCase} />}
      {checks && <HeldLine checks={checks} />}
    </div>
  );
}

/** The run's check timing: `ask` until the first check-needing scan is answered. Never "off" (Q4). */
const TIMING_WORDS: Record<ScanCheckMode, string> = { ask: "Ask", inline: "As I scan", batch: "Bulk after" };

/** What the Checks chip reads and sets: the SAME state the page toolbar's checks control uses (one source). */
export interface ChecksControl {
  mode: ScanCheckMode;
  onMode: (mode: "inline" | "batch") => void;
  checkOnly: { on: boolean; toggle: () => void };
  /** Held scans still needing their check. */
  toCheck: number;
  /** Every held scan (checks and the ones that only wait to be packed). */
  held: number;
  /** A check is on the form (the verb would start a second run, so it waits). */
  running: boolean;
  onRun: () => void;
}

/** The ⋯ beside the main chip: the run's other settings (checks, accessories), each group marking its current choice. */
function RunSettingsMenu({ checks, accessories, stage }: { checks?: ChecksControl; accessories?: AccessoriesControl; stage: "pick" | "prepped" }) {
  const words = [
    checks ? `Checks ${checks.checkOnly.on ? "Check only" : TIMING_WORDS[checks.mode]}` : null,
    accessories ? `Accessories ${ACCESSORY_CHOICE_WORDS[accessories.choice]}` : null,
  ].filter(Boolean).join(", ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="ml-auto grid size-11 shrink-0 place-items-center rounded-full border border-line-2 bg-paper text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
          aria-label={`More settings: ${words}`}
        >
          <MoreHorizontal className="size-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="max-h-[min(60dvh,var(--radix-dropdown-menu-content-available-height))] w-72 overflow-y-auto">
        {checks && <ChecksItems checks={checks} />}
        {checks && accessories && <DropdownMenuSeparator />}
        {accessories && <AccessoriesItems control={accessories} stage={stage} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ChecksItems({ checks }: { checks: ChecksControl }) {
  const current = checks.checkOnly.on ? null : checks.mode;
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>When an item needs a check</DropdownMenuLabel>
      </DropdownMenuGroup>
      <DropdownMenuItem onClick={() => checks.onMode("inline")}>
        <CaseRow title="As I scan" hint="Its check opens here as you scan it" chosen={current === "inline"} />
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => checks.onMode("batch")}>
        <CaseRow title="Bulk after" hint="Keep scanning; run the checks after" chosen={current === "batch"} />
      </DropdownMenuItem>
      <DropdownMenuItem onClick={checks.checkOnly.toggle}>
        <CaseRow title={checks.checkOnly.on ? "Turn off Check only" : "Check only"} hint="Record a check, move nothing" chosen={checks.checkOnly.on} />
      </DropdownMenuItem>
    </>
  );
}

/** Check only moves nothing, so it never hides in the ⋯: one quiet line says it is on, and turns it off. */
function CheckOnlyLine({ toggle }: { toggle: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--r)] border border-warn/60 bg-warn-soft px-3 py-1">
      <p className="text-caption font-medium text-ink">Check only: scans record a check, nothing moves</p>
      <Button type="button" variant="line" size="sm" onClick={toggle}>Turn off</Button>
    </div>
  );
}

/** `4 to check · Run checks ›`: the held scans, and the one verb that runs them in the panel. */
function HeldLine({ checks }: { checks: ChecksControl }) {
  if (checks.held === 0) return null;
  const toPack = checks.held - checks.toCheck;
  const words = [checks.toCheck > 0 ? `${checks.toCheck} to check` : null, toPack > 0 ? `${toPack} to pack` : null].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--r)] border border-line-2 bg-elev px-3 py-1">
      <p className="text-caption font-medium text-ink">{words}</p>
      {/* While a check is on the form the verb waits (it would start a second run). */}
      {!checks.running && (
        <Button type="button" variant="line" size="sm" onClick={checks.onRun}>
          {checks.toCheck > 0 ? "Run checks ›" : `Pack ${toPack} ›`}
        </Button>
      )}
    </div>
  );
}

/** One run-bar chip: `Name  value ▾`, a 44px target (DropdownMenuTrigger `asChild` passes the props through). */
function RunChip({ name, value, ...rest }: { name: string; value: string } & ComponentPropsWithoutRef<"button">) {
  return (
    <button
      type="button"
      className="inline-flex min-h-11 min-w-0 shrink items-center gap-1 rounded-full border border-line-2 bg-paper px-3 text-caption font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
      aria-label={`${name}: ${value}. Change`}
      {...rest}
    >
      <span className="shrink-0 text-muted">{name}</span>
      <span className="truncate">{value}</span>
      <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
    </button>
  );
}

/** A re-pack choice: off, on waiting for a case (`undefined`), Loose (`null`) or a case id. */
export type RepackChoice = "off" | string | null | undefined;

/** The Scans chip's words on Prepped. */
function repackWords(on: boolean, target: string | null | undefined, cases: readonly CaseChip[]): string {
  if (!on) return "Load out";
  if (target === undefined) return "Re-pack · scan a case";
  if (target === null) return "Re-pack to Loose";
  return `Re-pack into ${cases.find((c) => c.id === target)?.label ?? "case"}`;
}

/**
 * The Prepped run bar (docs/designs/scanner-run-mode.md Phase 1b): the Scans chip is re-pack's OWN switch. `Load out`
 * (the default) keeps a scan sending gear out; a re-pack choice makes a scan move it into that case instead. It never
 * reads the To pick case, so a case left chosen there can't turn load-out scans into moves.
 */
export function RepackRunBar({ cases, on, target, onChoose, accessories }: {
  cases: readonly CaseChip[];
  on: boolean;
  target: string | null | undefined;
  onChoose: (next: RepackChoice) => void;
  /** The SAME Accessories chip as To pick: on Prepped it pre-decides the deploy gate. */
  accessories?: AccessoriesControl;
}) {
  return (
    <RunRow>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <RunChip name="Scans" value={repackWords(on, target, cases)} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" collisionPadding={8} className="w-64 max-h-[min(60dvh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
          <DropdownMenuItem onClick={() => onChoose("off")}>
            <CaseRow title="Load out" hint="A scan sends it out" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Re-pack into</DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onChoose(undefined)}>
            <CaseRow title="Scan a case" hint="The next case tag you scan" />
          </DropdownMenuItem>
          {cases.map((c) => (
            <DropdownMenuItem key={c.id} onClick={() => onChoose(c.id)}>
              <CaseRow title={c.label} hint={`${c.packed} packed${c.sealed ? " · sealed" : ""}`} sealed={c.sealed} />
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onClick={() => onChoose(null)}>
            <CaseRow title="Loose" hint="Take it out of its case" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {accessories && <RunSettingsMenu accessories={accessories} stage="prepped" />}
    </RunRow>
  );
}

/** The run's Accessories chip (docs/designs/scanner-run-mode.md §5): one setting for picking AND the deploy gate. */
export interface AccessoriesControl {
  choice: ScanAccessoryChoice;
  onChoose: (next: ScanAccessoryChoice) => void;
  /** The org's default and, when the user has their own choice, the way back to it (`Use the office default`). */
  office?: { choice: ScanAccessoryChoice; onUse?: () => void };
}

const ACCESSORY_HINTS: Record<"pick" | "prepped", Record<ScanAccessoryChoice, string>> = {
  pick: ACCESSORY_PICK_HINTS,
  prepped: {
    ask: "Ask about any not packed",
    defaults: "Leave optional ones without asking",
    all: "Start every one on Pack now",
    item: "Start every one on Leave",
  },
};

function AccessoriesItems({ control, stage }: { control: AccessoriesControl; stage: "pick" | "prepped" }) {
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{stage === "pick" ? "When an item has accessories" : "Accessories not packed at load-out"}</DropdownMenuLabel>
      </DropdownMenuGroup>
      {SCAN_ACCESSORY_CHOICES.map((c) => (
        <DropdownMenuItem key={c} onClick={() => control.onChoose(c)}>
          <CaseRow title={ACCESSORY_CHOICE_WORDS[c]} hint={ACCESSORY_HINTS[stage][c]} chosen={control.choice === c} />
        </DropdownMenuItem>
      ))}
      {control.office?.onUse && (
        <DropdownMenuItem onClick={control.office.onUse}>
          <CaseRow title="Use the office default" hint={`${ACCESSORY_CHOICE_WORDS[control.office.choice]}, set in Settings`} />
        </DropdownMenuItem>
      )}
    </>
  );
}

function CaseRow({ title, hint, sealed, chosen }: { title: string; hint: string; sealed?: boolean; chosen?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ui-text text-ink">{title}</span>
        <span className="text-caption text-muted">{hint}</span>
      </span>
      {sealed && <Lock className="size-4 shrink-0 text-muted" aria-label="Sealed" />}
      {chosen && <Check className="size-4 shrink-0 text-ink" aria-label="Current" />}
    </span>
  );
}

/** The return condition received scans save as: the SAME state the Out list's link sets (one source). */
export interface ConditionControl {
  value: { condition: ReturnConditionValue; notes: string };
  onChange: (next: { condition: ReturnConditionValue; notes: string }) => void;
}

const CONDITION_WORDS: Record<ReturnConditionValue, { title: string; hint: string }> = {
  GOOD: { title: "Good", hint: "Back on the shelf" },
  DAMAGED: { title: "Damaged", hint: "Comes off stock until repaired" },
  MISSING: { title: "Missing", hint: "Comes off stock until found" },
};

/**
 * The Out run bar (docs/designs/scanner-run-mode.md §6): `Condition ▾` is what the next received scans save as, so a
 * bad return never means closing the camera. A bad condition offers a note, kept for the scans that follow.
 */
export function ReturnRunBar({ control }: { control: ConditionControl }) {
  const { condition, notes } = control.value;
  return (
    <div className="flex flex-col gap-2">
      <RunRow>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <RunChip name="Condition" value={CONDITION_WORDS[condition].title} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" collisionPadding={8} className="w-64 max-h-[min(60dvh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Received scans save as</DropdownMenuLabel>
            </DropdownMenuGroup>
            {(Object.keys(CONDITION_WORDS) as ReturnConditionValue[]).map((c) => (
              <DropdownMenuItem key={c} onClick={() => control.onChange({ condition: c, notes: c === "GOOD" ? "" : notes })}>
                <CaseRow title={CONDITION_WORDS[c].title} hint={CONDITION_WORDS[c].hint} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </RunRow>
      {condition !== "GOOD" && (
        <Input
          aria-label="Return note" placeholder="What's wrong? (optional)" value={notes} maxLength={500}
          onChange={(e) => control.onChange({ condition, notes: e.target.value })}
        />
      )}
    </div>
  );
}

/** What the run bar needs from `useNewCaseByScan`. */
export interface NewCaseControl {
  open: boolean;
  pending: boolean;
  start: () => void;
  cancel: () => void;
  create: (label: string) => void;
}

function NewCaseForm({ control }: { control: NewCaseControl }) {
  const [label, setLabel] = useState("");
  return (
    <form
      className="flex flex-col gap-2 rounded-[var(--r)] border border-line-2 bg-elev p-3"
      onSubmit={(e) => { e.preventDefault(); if (label.trim()) control.create(label.trim()); }}
    >
      <p className="text-ui-text font-medium text-ink">New case</p>
      <p className="text-caption text-muted">Scan the case&apos;s tag, or name it.</p>
      <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Case name" aria-label="Case name" maxLength={120} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="line" size="sm" onClick={control.cancel}>Cancel</Button>
        <Button type="submit" size="sm" disabled={!label.trim() || control.pending} loading={control.pending}>Create and pack into it</Button>
      </div>
    </form>
  );
}
