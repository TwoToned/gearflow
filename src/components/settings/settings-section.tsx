"use client";
// use-client: the save bar is interactive (R-8.1.1)

import * as React from "react";

import { SettingsHeaderActions } from "@/components/settings/settings-header-slot";
import { Button } from "@/components/ui/button";

/** A flat form section: title + helper on the left, fields on the right (Dub/Stripe grammar). */
export function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-x-8 gap-y-4 p-5 sm:p-6 md:grid-cols-[minmax(0,200px)_1fr]">
      <div className="md:pt-0.5">
        <h2 className="t-heading text-ink">{title}</h2>
        <p className="mt-1 t-micro text-muted">{description}</p>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** The hairline card that stacks `SettingsSection`s. */
export function SettingsSections({ children }: { children: React.ReactNode }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-[var(--r-lg)] border border-line bg-card shadow-[var(--sh-card)]">
      {children}
    </div>
  );
}

/**
 * A form section's Reset / Save, in the section header's slot (spec §9k.1, `SettingsHeaderActions`): Save is the
 * section's ONE primary and is enabled only while there is something to save; Reset appears with the change. Rendered
 * inline where no layout provides the slot (a unit test, an embedded form), so the behaviour never depends on the shell.
 */
export function SettingsSaveBar({
  isDirty,
  pending,
  saveLabel = "Save changes",
  onReset,
  onSave,
}: {
  isDirty: boolean;
  pending: boolean;
  saveLabel?: string;
  onReset: () => void;
  onSave: () => void;
}) {
  return (
    <SettingsHeaderActions>
      <div className="flex items-center gap-2">
        {isDirty ? (
          <Button type="button" variant="line" size="sm" onClick={onReset} disabled={pending}>
            Reset
          </Button>
        ) : null}
        <Button type="button" size="sm" onClick={onSave} loading={pending} disabled={pending || !isDirty}>
          {saveLabel}
        </Button>
      </div>
    </SettingsHeaderActions>
  );
}
