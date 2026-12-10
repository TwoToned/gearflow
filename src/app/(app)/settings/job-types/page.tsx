"use client";
// use-client: inline add / rename, each saved at once with an Undo toast (R-8.1.1)

import { useState } from "react";

import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { FadeIn } from "@/components/ui/motion";
import { SettingsSection, SettingsSections } from "@/components/settings/settings-section";
import { useJobTypes, useJobTypeWrites } from "@/hooks/use-job-types";
import { useActiveOrganization } from "@/lib/auth-client";
import { announceListWrite } from "@/lib/list-write-toast";
import { JOB_TYPE_LABEL_MAX, jobTypeLabelProblem, normaliseJobTypeLabel, type JobType } from "@/lib/project-type-labels";
import { buildJobTypeRowActions } from "@/lib/row-actions/job-type";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";

/**
 * Settings → Operations → Job types: the types a job can be (Dry hire, Wet hire, …). Add a type, rename one (every
 * job that has it changes with it: jobs store the type, not its name), or remove one (it leaves the picker; jobs that
 * have it keep it). Each change saves at once with ONE toast and an exact Undo (`convex/jobTypes.ts`).
 */
export default function JobTypesSettingsPage() {
  const canEdit = useCanDo("orgSettings", "update");
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const types = useJobTypes(orgId);
  const writes = useJobTypeWrites(orgId);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (!types) return <Skeleton className="h-64 w-full rounded-[var(--r-lg)]" />;

  const active = types.filter((t) => !t.archived);
  const removed = types.filter((t) => t.archived);

  const add = async (label: string): Promise<boolean> => {
    try {
      const r = await writes.add(label);
      announceListWrite({
        title: `Added ${label}`,
        undoneTitle: `${label} taken back off`,
        performUndo: () => writes.undoAdd(r.key, r.auditId),
      });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't add the job type" });
      return false;
    }
  };

  const update = async (t: JobType, change: { label?: string; archived?: boolean }, title: string, undoneTitle: string) => {
    try {
      const r = await writes.update(t.key, change);
      if (!r.changed) return;
      announceListWrite({ title, undoneTitle, performUndo: () => writes.undoUpdate(t.key, r.auditId) });
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't save the job type" });
    }
  };

  const rename = async (t: JobType, label: string) => {
    setRenaming(null);
    await update(t, { label }, `Renamed ${t.label} to ${label}`, `${t.label} name put back`);
  };

  return (
    <FadeIn>
      <SettingsSections>
        <SettingsSection title="Job types" description="The types a job can be. Renaming one renames it on every job that has it.">
          <ul className="divide-y divide-line rounded-md border border-line" aria-label="Job types">
            {active.map((t) => (
              <li key={t.key} className="flex min-h-12 items-center gap-3 px-3 py-1.5">
                {renaming === t.key ? (
                  <LabelEditor
                    types={types}
                    selfKey={t.key}
                    initial={t.label}
                    submitLabel="Save"
                    ariaLabel={`Rename ${t.label}`}
                    onSubmit={async (label) => {
                      await rename(t, label);
                      return true;
                    }}
                    onCancel={() => setRenaming(null)}
                  />
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-ui-text text-ink">{t.label}</span>
                    <ActionMenu
                      label={`Actions for ${t.label}`}
                      spec={buildJobTypeRowActions({ label: t.label, archived: false, onlyOneLeft: active.length <= 1 }, canEdit, {
                        rename: () => setRenaming(t.key),
                        remove: () => void update(t, { archived: true }, `Removed ${t.label}`, `${t.label} is back in the list`),
                        restore: () => undefined,
                      })}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <LabelEditor types={types} initial="" submitLabel="Add" placeholder="New type, e.g. Wedding" ariaLabel="New job type" onSubmit={add} />
          )}
        </SettingsSection>
        {removed.length > 0 && (
          <SettingsSection title="Removed" description="Not offered for new jobs. Jobs that already have one keep it.">
            <ul className="divide-y divide-line rounded-md border border-line" aria-label="Removed job types">
              {removed.map((t) => (
                <li key={t.key} className="flex min-h-12 items-center gap-3 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-ui-text text-muted">{t.label}</span>
                  <ActionMenu
                    label={`Actions for ${t.label}`}
                    spec={buildJobTypeRowActions({ label: t.label, archived: true, onlyOneLeft: false }, canEdit, {
                      rename: () => undefined,
                      remove: () => undefined,
                      restore: () => void update(t, { archived: false }, `Restored ${t.label}`, `${t.label} removed again`),
                    })}
                  />
                </li>
              ))}
            </ul>
          </SettingsSection>
        )}
      </SettingsSections>
    </FadeIn>
  );
}

/**
 * One name field (add or rename). The same rule the server applies (`jobTypeLabelProblem`) shows inline before a
 * save, so a duplicate or an empty name never round-trips; the server still decides.
 */
function LabelEditor({
  types, selfKey, initial, submitLabel, placeholder, ariaLabel, onSubmit, onCancel,
}: {
  types: readonly JobType[];
  selfKey?: string;
  initial: string;
  submitLabel: string;
  placeholder?: string;
  ariaLabel: string;
  onSubmit: (label: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [pending, setPending] = useState(false);
  const label = normaliseJobTypeLabel(value);
  const unchanged = label === normaliseJobTypeLabel(initial);
  const problem = label.length > 0 && !unchanged ? jobTypeLabelProblem(label, types, selfKey) : null;
  const canSubmit = label.length > 0 && !unchanged && !problem && !pending;

  const submit = async () => {
    if (!canSubmit) return;
    setPending(true);
    const ok = await onSubmit(label);
    setPending(false);
    if (ok && !onCancel) setValue("");
  };

  return (
    <form
      className="flex w-full flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && onCancel) onCancel();
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={problem ? true : undefined}
          maxLength={JOB_TYPE_LABEL_MAX}
          autoFocus={!!onCancel}
          className="flex-1"
        />
        <Button type="submit" variant={onCancel ? "primary" : "line"} disabled={!canSubmit}>{submitLabel}</Button>
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
      {problem && <p className="t-micro text-red-text" role="alert">{problem}</p>}
    </form>
  );
}
