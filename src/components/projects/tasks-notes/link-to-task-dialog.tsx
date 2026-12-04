"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fileName, type JobFile } from "@/components/projects/tasks-notes/file-row";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { usePackingTab } from "@/hooks/use-packing-tab";
import { useProjectServices } from "@/hooks/use-projects";
import { useTaskLinkActions, useTaskLinks } from "@/hooks/use-task-links";
import { lineDisplayName } from "@/lib/packing-tab";
import { linkTargetKey, type TaskLinkKind } from "@/lib/task-links";
import { cn, focusRing } from "@/lib/utils";
import { api } from "../../../../convex/_generated/api";

/** One thing a task can point at, as the picker lists it. */
export interface LinkCandidate {
  kind: TaskLinkKind;
  id: string;
  label: string;
}

/** Every file, service and equipment line the job has, plus the keys this task already points at. */
function useLinkCandidates(projectId: string, orgId: string | undefined, taskId: string) {
  const files = useAuthedQuery(api.projectFiles.listForProject, orgId ? { orgId, projectId } : "skip");
  const packing = usePackingTab(projectId, orgId);
  const services = useProjectServices(projectId, orgId);
  const { byTask } = useTaskLinks(projectId);

  const linked = new Set((byTask.get(taskId) ?? []).map((l) => linkTargetKey(l.kind, l.linkedId)));
  const fileItems: LinkCandidate[] = ((files?.files ?? []) as JobFile[]).map((f) => ({ kind: "file", id: f.id, label: fileName(f) }));
  const lineItems: LinkCandidate[] = packing.lines.map((l) => ({ kind: "lineItem", id: l.item.id, label: lineDisplayName(l.item) }));
  const serviceItems: LinkCandidate[] = (services ?? []).map((s) => ({ kind: "service", id: s.id, label: s.title }));
  const loading = [files, services].includes(undefined) || packing.isLoading;
  const empty = fileItems.length + lineItems.length + serviceItems.length === 0;
  return { loading, fileItems, lineItems, serviceItems, empty, linked };
}

function CandidateSection({ title, items, linked, onPick }: { title: string; items: LinkCandidate[]; linked: ReadonlySet<string>; onPick: (c: LinkCandidate) => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="pb-1 pt-3 text-overline uppercase tracking-wide text-muted">{title}</h3>
      <ul>
        {items.map((c) => {
          const done = linked.has(linkTargetKey(c.kind, c.id));
          return (
            <li key={`${c.kind}:${c.id}`}>
              <button
                type="button"
                disabled={done}
                onClick={() => onPick(c)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 border-b border-line py-2 text-left text-ui-text hover:bg-paper-2 disabled:text-muted disabled:hover:bg-transparent",
                  focusRing,
                )}
              >
                <span className="min-w-0 truncate">{c.label}</span>
                {done && <span className="shrink-0 text-caption">Linked</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * `Link a file, service or line…` from the TASK side (spec §8c): the mirror of `Attach to a
 * task`, through the same ONE link write (`useTaskLinkActions().link`, its toast
 * carries the exact Undo). Lists this job's files, services and equipment lines; a
 * target the task already points at is shown as `Linked` and not offered again.
 * Mounted only while open, since it reads the files, services and the equipment tab.
 */
export function LinkToTaskDialog({
  projectId,
  orgId,
  task,
  onClose,
}: {
  projectId: string;
  orgId: string | undefined;
  task: { id: string; title: string };
  onClose: () => void;
}) {
  const actions = useTaskLinkActions();
  const { loading, fileItems, lineItems, serviceItems, empty, linked } = useLinkCandidates(projectId, orgId, task.id);

  const section = (title: string, items: LinkCandidate[]) => (
    <CandidateSection
      title={title}
      items={items}
      linked={linked}
      onPick={(c) => {
        void actions.link(task, c);
        onClose();
      }}
    />
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Link a file, service or line</DialogTitle>
          <DialogDescription>To “{task.title}”</DialogDescription>
        </DialogHeader>
        {loading ? (
          <p className="t-micro text-muted">Loading…</p>
        ) : empty ? (
          <p className="t-micro text-muted">Nothing on this job to link yet. Upload a file, add a service or add equipment first.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            {section("Files", fileItems)}
            {section("Services", serviceItems)}
            {section("Equipment lines", lineItems)}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="line" onClick={onClose}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
