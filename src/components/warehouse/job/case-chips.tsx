"use client";

import { createContext } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ContainerChoice } from "@/lib/warehouse-container-choice";

export interface CaseChip {
  id: string;
  label: string;
  /** Units packed into it. */
  packed: number;
  sealed?: boolean;
}

/**
 * The next choice after a click: picking the active chip again CLEARS it
 * (back to "nothing chosen", so the PM's plan applies — 2c); Loose is `null`
 * and clears the same way.
 */
export function nextCaseChoice(current: ContainerChoice, clicked: string | null): ContainerChoice {
  return current === clicked ? undefined : clicked;
}

/** The page's case choice, for surfaces that sit away from the toolbar (the phone row sheet's `Pack into`). */
export interface PackIntoValue { cases: CaseChip[]; choice: ContainerChoice; onChoose: (next: ContainerChoice) => void; onNew: () => void }
export const PackIntoContext = createContext<PackIntoValue | null>(null);

/**
 * `Packing into` words with packed counts; the active one underlined (§9.2), or with `filled` the prototype's
 * filled pill (`.chip.on`, the phone sheet's `Pack into`). A sealed case refuses to be active.
 */
export function CaseChips({
  cases, choice, onChoose, onNew, filled = false, label = "Packing into",
}: {
  cases: CaseChip[];
  choice: ContainerChoice;
  onChoose: (next: ContainerChoice) => void;
  onNew?: () => void;
  filled?: boolean;
  label?: string;
}) {
  const word = (key: string, label: string, count: number | null, active: boolean, clicked: string | null, disabled = false) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      disabled={disabled}
      title={disabled ? "Sealed — unseal it to pack more" : undefined}
      onClick={() => onChoose(nextCaseChoice(choice, clicked))}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 text-caption font-medium [@media(pointer:fine)]:min-h-8",
        filled
          ? cn("rounded-full border px-3", active ? "border-control-line bg-elev text-ink" : "border-line-2 text-muted hover:text-ink")
          : cn("border-b-2 px-1", active ? "border-red text-ink" : "border-transparent text-muted hover:text-ink"),
        disabled && "opacity-50",
      )}
    >
      {label}
      {count != null && <span className="t-mono text-muted">{count}</span>}
    </button>
  );
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-3">
      <span className="text-caption text-muted">{label}</span>
      {word("loose", "Loose", null, choice === null, null)}
      {cases.map((c) => word(c.id, c.label, c.packed, choice === c.id, c.id, !!c.sealed && choice !== c.id))}
      {onNew && (
        <button type="button" onClick={onNew} className="inline-flex min-h-11 items-center gap-1 text-caption text-muted hover:text-ink [@media(pointer:fine)]:min-h-8">
          <Plus aria-hidden="true" className="size-3.5" /> New
        </button>
      )}
    </div>
  );
}
