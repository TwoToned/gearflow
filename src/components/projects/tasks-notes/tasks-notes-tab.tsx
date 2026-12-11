"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";

import { PinnedAboveBottomNav } from "@/components/ui/bulk-bar";
import { CardStack, CardTitle, RecordCard } from "@/components/ui/record-cards/card";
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
 * section. Each section is a card from the record-card kit (DESIGN.md "Record cards,
 * one size smaller"): its title with the counts beside it, then the section. Desktop
 * is two columns of cards (tasks then files; notes then discussion) that collapse to
 * ONE below `xl` (the context sidebar keeps its width); a phone gets a sticky
 * `Tasks · Notes · Files · Discussion` chip row that jumps to each.
 */
const SECTIONS: { key: TasksNotesSection; label: string }[] = [
  { key: "tasks", label: "Tasks" },
  { key: "notes", label: "Notes" },
  { key: "files", label: "Files" },
  { key: "discussion", label: "Discussion" },
];

/**
 * One section as a card: `Tasks · 5 open · 1 overdue` (the title, then its counts as `meta`), then the body. The
 * outer `section` is the scroll target a deep link or a chip lands on; `scroll-mt` keeps the title clear of the
 * sticky chip row.
 */
function SectionCard({ id, title, meta, slot, children }: { id: string; title: string; meta?: ReactNode; slot: (el: HTMLElement | null) => void; children: ReactNode }) {
  return (
    <section ref={slot} aria-labelledby={id} className="scroll-mt-28">
      <RecordCard as="div" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-x-1">
          <CardTitle id={id}>{title}</CardTitle>
          {meta}
        </div>
        {children}
      </RecordCard>
    </section>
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
      <div className="grid items-start gap-3 pt-3 md:gap-4 md:pt-0 xl:grid-cols-2">
        <CardStack>
          <SectionCard id="tn-tasks" title="Tasks" meta={<TasksHeadingMeta projectId={projectId} />} slot={slot("tasks")}>
            <VersionNotTrackedNote what="Tasks" />
            {/* Keyed by org: switching organisation must drop the selection and any open sheet. */}
            <TasksSection key={orgId} projectId={projectId} orgId={orgId} onOpenLink={openLink} onSelectionChange={setSelectedTasks} />
          </SectionCard>
          <SectionCard id="tn-files" title="Files" meta={<FilesHeadingMeta projectId={projectId} orgId={orgId} />} slot={slot("files")}>
            <VersionNotTrackedNote what="Files" />
            <FilesSection projectId={projectId} orgId={orgId} />
          </SectionCard>
        </CardStack>
        <CardStack>
          <SectionCard id="tn-notes" title="Notes" slot={slot("notes")}>
            <NotesSection projectId={projectId} orgId={orgId} composed={composedNotes} onSave={onSaveNote} />
          </SectionCard>
          <SectionCard id="tn-discussion" title="Discussion" meta={<DiscussionHeadingMeta projectId={projectId} orgId={orgId} />} slot={slot("discussion")}>
            <DiscussionSection projectId={projectId} orgId={orgId} onOpenEquipment={() => onOpenTab("equipment")} />
          </SectionCard>
        </CardStack>
      </div>
      {/* The BulkBar takes this slot while tasks are selected (one pinned bar above the bottom nav, never two). */}
      {isMobile && selectedTasks === 0 && (
        <PinnedAboveBottomNav>
          <button
            type="button"
            onClick={addTask}
            className={cn("flex min-h-11 w-full items-center justify-center gap-1 rounded-[var(--r)] bg-ink px-3 text-ui-text font-medium text-paper", focusRing)}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add task
          </button>
        </PinnedAboveBottomNav>
      )}
    </div>
  );
}
