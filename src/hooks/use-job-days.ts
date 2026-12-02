"use client";

import { useMemo } from "react";

import { useProject } from "@/hooks/use-projects";
import { jobDaysFromProject, type JobDays } from "@/lib/task-job-days";

/** The job's own days (load in, show day, load out) for a task's due menu; absent until the job loads. */
export function useJobDays(projectId: string): JobDays | undefined {
  const project = useProject(projectId);
  return useMemo(() => (project ? jobDaysFromProject(project) : undefined), [project]);
}
