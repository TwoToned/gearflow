"use client";
// use-client: interactive checklist saved per toggle (R-8.1.1)

import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { FadeIn } from "@/components/ui/motion";
import { SettingsSection, SettingsSections } from "@/components/settings/settings-section";
import { useJobPaperwork, useJobPaperworkWrites } from "@/hooks/use-job-paperwork";
import { useActiveOrganization } from "@/lib/auth-client";
import { FILE_CATEGORIES } from "@/lib/file-category";
import { announceListWrite } from "@/lib/list-write-toast";
import { useJobTypes } from "@/hooks/use-job-types";
import { showError } from "@/lib/show-error";
import { useCanDo } from "@/lib/use-permissions";
import { PAPERWORK_CATEGORIES } from "../../../../../convex/lib/jobPaperwork";

/** The categories a job type can require: the existing file categories a person can give an uploaded file. */
const REQUIRABLE = FILE_CATEGORIES.filter((c) => (PAPERWORK_CATEGORIES as readonly string[]).includes(c.value));

/**
 * Settings → Operations → Job paperwork (owner decision 2026-12-02). Each job type lists the file
 * categories it requires; the job's Overview readiness then reads `Missing: Risk assessment` until a
 * file of that category is on the job. A toggle saves at once (one toast with an exact Undo).
 */
export default function JobPaperworkSettingsPage() {
  const canEdit = useCanDo("orgSettings", "update");
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const required = useJobPaperwork(orgId);
  const writes = useJobPaperworkWrites(orgId);
  const jobTypes = useJobTypes(orgId);

  if (!required || !jobTypes) return <Skeleton className="h-64 w-full rounded-[var(--r-lg)]" />;

  const toggle = async (projectType: string, typeLabel: string, category: string, on: boolean) => {
    const current = required.get(projectType) ?? [];
    const next = on ? [...current, category] : current.filter((c) => c !== category);
    try {
      const r = await writes.set({ projectType, categories: next as never });
      if (!r.changed) return;
      announceListWrite({
        title: `${typeLabel} jobs: paperwork updated`,
        undoneTitle: `${typeLabel} paperwork put back`,
        performUndo: () => writes.undo(projectType, r.auditId),
      });
    } catch (e) {
      showError(e, { fallbackTitle: "Couldn't save the paperwork list" });
    }
  };

  return (
    <FadeIn>
      <SettingsSections>
        {jobTypes.filter((t) => !t.archived).map(({ key: value, label }) => {
          const chosen = required.get(value) ?? [];
          return (
            <SettingsSection key={value} title={label} description={`Files a ${label.toLowerCase()} job needs on file before it reads as ready.`}>
              <div role="group" aria-label={`${label} required files`} className="grid gap-2 sm:grid-cols-2">
                {REQUIRABLE.map((c) => (
                  <label key={c.value} className="flex items-center gap-2 text-ui-text text-ink">
                    <Checkbox
                      checked={chosen.includes(c.value)}
                      disabled={!canEdit}
                      onCheckedChange={(on) => void toggle(value, label, c.value, on === true)}
                      aria-label={`${label}: ${c.label}`}
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            </SettingsSection>
          );
        })}
      </SettingsSections>
    </FadeIn>
  );
}
