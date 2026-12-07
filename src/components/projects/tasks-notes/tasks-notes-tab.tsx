"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";

import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { useIsMobile } from "@/hooks/use-mobile";
import { DiscussionHeadingMeta, FilesHeadingMeta, TasksHeadingMeta } from "@/components/projects/tasks-notes/section-meta";
import { DiscussionSection } from "@/components/projects/tasks-notes/discussion-section";
import { FilesSection } from "@/components/projects/tasks-notes/files-section";
import { NotesSection, type NoteValues } from "@/components/projects/tasks-notes/notes-section";
import { TasksSection } from "@/components/projects/tasks-notes/tasks-section";
import { VersionNotTrackedNote } from "@/components/projects/version-not-tracked-note";
import type { JobTabKey, TasksNotesSection } from "@/lib/job-tabs";
import type { TaskLink } from "@/lib/task-links";
import { cn, focusRing } from "@/lib/utils";

/**
 * The job's one `Tasks & notes` tab (UX Phase 10, spec §8c). Tasks, Notes and Files
 * merged here; `?tab=tasks|notes|files|discussion` all land on it and scroll to their
 * section. Desktop is two columns (tasks then files; notes then discussion) that
 * collapse to ONE below `xl` (the context sidebar keeps its width); a phone gets a
 * sticky `Tasks · Notes · Files · Discussion` chip row that jumps to each.
 */
const SECTION_GAP = "pt-8 first:pt-0";

const SECTIONS: { key: TasksNotesSection; label: string }[] = [
  { key: "tasks", label: "Tasks" },
  { key: "notes", label: "Notes" },
  { key: "files", label: "Files" },
  { key: "discussion", label: "Discussion" },
];

/**
 * `TASKS · 5 open · 1 overdue`: the label is the heading, the counts (`meta`) sit beside it. The gap ABOVE a
 * section is the section's (`SECTION_GAP`): a heading is always its section's first child, so a `first:` rule on
 * the heading never let any section breathe (`No tasks yet.` ran straight into `FILES`).
 */
function Heading({ id, children, meta }: { id: string; children: ReactNode; meta?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-0 pb-2">
      <h2 id={id} className="scroll-mt-28 text-overline uppercase tracking-wide text-muted">
        {children}
      </h2>
      {meta}
    </div>
  );
}

/** The phone's sticky jump row: filled chips, the section you jumped to is the dark one. */
function SectionChips({ active, onJump }: { active: TasksNotesSection; onJump: (key: TasksNotesSection) => void }) {
  return (
    <nav aria-label="Jump to a section" className="no-scrollbar sticky top-0 z-10 -mx-4 flex gap-2 overflow-x-auto border-b border-line bg-paper px-4 py-2 md:hidden">
      {SECTIONS.map((s) => (
        <button
          key={s.key}
          type="button"
          aria-current={active === s.key ? "true" : undefined}
          onClick={() => onJump(s.key)}
          className={cn(
            "min-h-9 shrink-0 rounded-full px-3 text-ui-text [@media(pointer:coarse)]:min-h-11",
            active === s.key ? "bg-ink font-medium text-paper" : "bg-elev text-ink-2 hover:text-ink",
            focusRing,
          )}
        >
          {s.label}
        </button>
      ))}
    </nav>
  );
}

export function TasksNotesTab({
  projectId,
  orgId,
  section,
  composedNotes,
  onSaveNote,
  onOpenTab,
}: {
  projectId: string;
  orgId: string | undefined;
  section: TasksNotesSection | null;
  /** The notes the page shows (a viewed version's when one is open). */
  composedNotes: NoteValues;
  onSaveNote: (field: "crewNotes" | "internalNotes" | "clientNotes", text: string) => Promise<unknown>;
  onOpenTab: (tab: JobTabKey) => void;
}) {
  const refs = useRef<Partial<Record<TasksNotesSection, HTMLElement | null>>>({});
  const isMobile = useIsMobile();
  const [active, setActive] = useState<TasksNotesSection>(section ?? "tasks");
  const [selectedTasks, setSelectedTasks] = useState(0);
  const jump = (key: TasksNotesSection) => {
    setActive(key);
    refs.current[key]?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  };
  useEffect(() => {
    if (section) refs.current[section]?.scrollIntoView?.({ block: "start" });
  }, [section]);
  /** The phone's sticky `+ Add task`: bring the add row into view and put the cursor in it. */
  const addTask = () => {
    jump("tasks");
    document.querySelector<HTMLInputElement>('input[aria-label="New task title"]')?.focus({ preventScroll: true });
  };
  // A task link opens where its target lives: a line item on Equipment, a file and a discussion on this tab.
  const openLink = (l: TaskLink) => (l.kind === "lineItem" ? onOpenTab("equipment") : jump(l.kind === "file" ? "files" : "discussion"));
  const slot = (key: TasksNotesSection) => (el: HTMLElement | null) => {
    refs.current[key] = el;
  };

  return (
    <div>
      <SectionChips active={active} onJump={jump} />
      <div className="grid gap-x-10 xl:grid-cols-2">
        <div className="min-w-0">
          <section ref={slot("tasks")} className={SECTION_GAP}>
            <Heading id="tn-tasks" meta={<TasksHeadingMeta projectId={projectId} />}>
              Tasks
            </Heading>
            <VersionNotTrackedNote what="Tasks" />
            {/* Keyed by org: switching organisation must drop the selection and any open sheet. */}
            <TasksSection key={orgId} projectId={projectId} orgId={orgId} onOpenLink={openLink} onSelectionChange={setSelectedTasks} />
          </section>
          <section ref={slot("files")} className={SECTION_GAP}>
            <Heading id="tn-files" meta={<FilesHeadingMeta projectId={projectId} orgId={orgId} />}>
              Files
            </Heading>
            <VersionNotTrackedNote what="Files" />
            <FilesSection projectId={projectId} orgId={orgId} />
          </section>
        </div>
        {/* Stacked below xl, the second column's first section needs the same gap the first column's sections get. */}
        <div className="min-w-0 pt-8 xl:pt-0">
          <section ref={slot("notes")} className={SECTION_GAP}>
            <Heading id="tn-notes">Notes</Heading>
            <NotesSection projectId={projectId} orgId={orgId} composed={composedNotes} onSave={onSaveNote} />
          </section>
          <section ref={slot("discussion")} className={SECTION_GAP}>
            <Heading id="tn-discussion" meta={<DiscussionHeadingMeta projectId={projectId} orgId={orgId} />}>
              Discussion
            </Heading>
            <DiscussionSection projectId={projectId} orgId={orgId} onOpenEquipment={() => onOpenTab("equipment")} />
          </section>
        </div>
      </div>
      {/* The BulkBar takes this slot while tasks are selected (one pinned bar above the bottom nav, never two). */}
      {isMobile && selectedTasks === 0 && (
        <PinnedAboveBottomNav>
          <button
            type="button"
            onClick={addTask}
            className={cn("flex min-h-11 w-full items-center justify-center gap-1 rounded-[var(--r-md)] bg-ink px-3 text-ui-text font-medium text-paper", focusRing)}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add task
          </button>
        </PinnedAboveBottomNav>
      )}
    </div>
  );
}
