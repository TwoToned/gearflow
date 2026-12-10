/**
 * The job TYPE words. The list is org-managed (Settings → Job types): the one definition, the built-in
 * defaults and the label resolver live in `convex/lib/jobTypes.ts`; read an org's list with `useJobTypes`
 * (`src/hooks/use-job-types.ts`). Never keep a second map of type labels.
 */
export {
  DEFAULT_JOB_TYPE, JOB_TYPE_LABEL_MAX, defaultJobTypeKey, jobTypeLabel, jobTypeLabelProblem,
  normaliseJobTypeLabel, resolveJobTypes, type JobType,
} from "../../convex/lib/jobTypes";

import type { JobType } from "../../convex/lib/jobTypes";

/**
 * A Select's options: the types still in the list, plus `keep` (the job's own type) when it was removed, so an
 * edit never silently changes it. A removed type reads `Name (removed)`.
 */
export function jobTypeOptions(types: readonly JobType[], keep?: string | null): { value: string; label: string }[] {
  return types
    .filter((t) => !t.archived || t.key === keep)
    .map((t) => ({ value: t.key, label: t.archived ? `${t.label} (removed)` : t.label }));
}
