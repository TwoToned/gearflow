"use client";

import { useState } from "react";
import { ChevronDown, Lock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ContainerChoice } from "@/lib/warehouse-container-choice";
import type { CaseChip } from "../case-chips";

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
export function ScanRunBar({ cases, choice, onChoose, newCase }: {
  cases: readonly CaseChip[];
  choice: ContainerChoice;
  onChoose: (next: ContainerChoice) => void;
  newCase: NewCaseControl;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line-2 bg-paper px-3 text-caption font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red"
              aria-label={`Case: ${caseChoiceWords(choice, cases)}. Change`}
            >
              <span className="text-muted">Case</span>
              <span className="truncate">{caseChoiceWords(choice, cases)}</span>
              <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Pack into</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onChoose(undefined)}>
              <CaseRow title="Planned" hint="Each line goes where the plan says" />
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChoose(null)}>
              <CaseRow title="Loose" hint="Not in a case" />
            </DropdownMenuItem>
            {cases.map((c) => (
              <DropdownMenuItem key={c.id} onClick={() => onChoose(c.id)}>
                <CaseRow title={c.label} hint={`${c.packed} packed${c.sealed ? " · sealed" : ""}`} sealed={c.sealed} />
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={newCase.start}>
              <Plus className="size-4" aria-hidden="true" />New case
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {newCase.open && <NewCaseForm control={newCase} />}
    </div>
  );
}

function CaseRow({ title, hint, sealed }: { title: string; hint: string; sealed?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ui-text text-ink">{title}</span>
        <span className="text-caption text-muted">{hint}</span>
      </span>
      {sealed && <Lock className="size-4 shrink-0 text-muted" aria-label="Sealed" />}
    </span>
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
