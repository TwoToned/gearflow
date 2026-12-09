"use client";

import type { ReactNode } from "react";

import { useDiscussionCounts } from "@/components/projects/tasks-notes/discussion-threads";
import type { JobFile } from "@/components/projects/tasks-notes/file-row";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useProjectTaskList } from "@/hooks/use-project-task-list";
import { useTaskDueClock } from "@/hooks/use-task-due-clock";
import { isOpenTask } from "@/lib/project-task-groups";
import { isTaskOverdue } from "../../../../convex/lib/taskDue";
import { api } from "../../../../convex/_generated/api";

/**
 * The counts that sit after a section heading (spec §8c): `TASKS · 5 open · 1
 * overdue`, `FILES · 6 · 1 without a category`, `DISCUSSION · 2 open · 1 blocking`.
 * Each reads what its section already reads (the same subscriptions, deduped by
 * Convex), so a count and its list can never disagree. A part that is zero is
 * absent, and until a read has arrived nothing prints (never a guess). Red is the
 * `error` token and only the overdue / blocking part carries it.
 */
function Meta({ parts }: { parts: { text: string; alert?: boolean; warn?: boolean }[] }) {
  if (parts.length === 0) return null;
  const out: ReactNode[] = [];
  parts.forEach((p, i) => {
    out.push(
      <span key={i} className={p.alert ? "text-red-text" : p.warn ? "text-warn" : undefined}>
        {" · "}
        {p.text}
      </span>,
    );
  });
  return <span className="text-overline uppercase tracking-wide text-faint">{out}</span>;
}

export function TasksHeadingMeta({ projectId }: { projectId: string }) {
  const { tasks, isLoading } = useProjectTaskList(projectId);
  const { now, timezone, ready } = useTaskDueClock();
  if (isLoading) return null;
  const open = tasks.filter(isOpenTask).length;
  const overdue = ready
    ? tasks.filter((t) => isTaskOverdue({ status: t.status, dueDate: t.dueDate ? new Date(t.dueDate).getTime() : null }, now, timezone)).length
    : 0;
  return <Meta parts={[...(open > 0 ? [{ text: `${open} open` }] : []), ...(overdue > 0 ? [{ text: `${overdue} overdue`, alert: true }] : [])]} />;
}

export function FilesHeadingMeta({ projectId, orgId }: { projectId: string; orgId: string | undefined }) {
  const data = useAuthedQuery(api.projectFiles.listForProject, orgId ? { orgId, projectId } : "skip");
  if (!data) return null;
  const files = data.files as JobFile[];
  const uncategorised = files.filter((f) => f.type === "OTHER").length;
  return <Meta parts={[...(files.length > 0 ? [{ text: String(files.length) }] : []), ...(uncategorised > 0 ? [{ text: `${uncategorised} without a category`, warn: true }] : [])]} />;
}

export function DiscussionHeadingMeta({ projectId, orgId }: { projectId: string; orgId: string | undefined }) {
  const { openCount, blockingCount } = useDiscussionCounts(orgId, projectId);
  return <Meta parts={[...(openCount > 0 ? [{ text: `${openCount} open` }] : []), ...(blockingCount > 0 ? [{ text: `${blockingCount} blocking`, alert: true }] : [])]} />;
}
