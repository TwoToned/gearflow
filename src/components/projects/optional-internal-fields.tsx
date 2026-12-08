"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { INTERNAL_LABEL } from "@/lib/vocabulary";

/**
 * The Optional + Internal checkboxes of a line form (add, custom add, edit): ONE pair so every form agrees that the two
 * are mutually exclusive (an Optional line is offered to the client, an Internal one never is; the server refuses both,
 * convex/lib/internalLine.ts `canBeMarkedInternal`). Ticking one unticks the other.
 *
 * A line that is Internal only by INHERITANCE (its category, group or kit) has no checkbox of its own: it shows the
 * source's wording and Optional is off the table (`inheritedLabel`, `internalSourceLabel`).
 */
export function OptionalInternalFields({
  idPrefix,
  optionalLabel,
  isOptional,
  internal,
  onChange,
  inheritedLabel,
  showInternal = true,
}: {
  idPrefix: string;
  optionalLabel: string;
  isOptional: boolean;
  internal: boolean;
  onChange: (next: { isOptional: boolean; internal: boolean }) => void;
  /** Set when the Internal verdict is inherited: shown as words, never a checkbox. */
  inheritedLabel?: string;
  /** False when this line can never be Internal (it keeps only the Optional box). */
  showInternal?: boolean;
}) {
  const inherited = !!inheritedLabel;
  return (
    <>
      <label className="flex cursor-pointer items-center gap-2.5">
        <Checkbox
          id={`${idPrefix}-isOptional`}
          checked={isOptional}
          disabled={internal || inherited}
          onCheckedChange={(c) => onChange({ isOptional: c === true, internal: false })}
        />
        <span className="text-ui-text text-ink-2">{optionalLabel}</span>
      </label>
      {inherited ? (
        <p className="text-ui-text text-muted">{inheritedLabel}: not on the quote or invoice. Change it where it comes from.</p>
      ) : showInternal ? (
        <label className="flex cursor-pointer items-center gap-2.5">
          <Checkbox
            id={`${idPrefix}-internal`}
            checked={internal}
            disabled={isOptional}
            onCheckedChange={(c) => onChange({ isOptional: false, internal: c === true })}
          />
          <span className="text-ui-text text-ink-2">{INTERNAL_LABEL} (never quoted or billed)</span>
        </label>
      ) : null}
    </>
  );
}
