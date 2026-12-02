import { Boxes, CalendarDays, Download, ExternalLink, Handshake, PackagePlus, Printer, Users } from "lucide-react";

import type { ActionItem, ActionMenuSpec, BulkAction } from "@/lib/primitives/types";

/**
 * Overbookings list verbs (UX Phase 14, 14a-4). An omitted handler means the caller cannot (or the row cannot),
 * so the item is ABSENT, never disabled: a crew row never offers Sub-hire, only a hard gear row does, and only a
 * sale-stock row offers Reorder. Every verb here only navigates or opens the existing prefilled sub-hire dialog,
 * so none has an Undo to offer: the cover itself is written on the job's Equipment tab.
 */
export interface OverbookingActionCtx {
  /** The jobs this row involves: one `Open job` each (a single job reads `Open job`). */
  jobs: { id: string; projectNumber: string }[];
  onOpenJob: (projectId: string) => void;
  onOpenModel?: () => void;
  /** Present only for a hard gear row. */
  onSubHire?: () => void;
  /** Present only for a sale-stock row: opens Sales stock filtered to the model. */
  onReorder?: () => void;
}

type Entry = ActionItem | false | undefined | null;

export function buildOverbookingActions(ctx: OverbookingActionCtx): ActionMenuSpec {
  const many = ctx.jobs.length > 1;
  const jobItems: ActionItem[] = ctx.jobs.map((j) => ({
    key: `open-${j.id}`,
    label: many ? `Open ${j.projectNumber}` : "Open job",
    group: "edit",
    icon: ExternalLink,
    onSelect: () => ctx.onOpenJob(j.id),
  }));
  const entries: Entry[] = [
    ...jobItems,
    ctx.onOpenModel && { key: "open-model", label: "Open model", group: "edit", icon: Boxes, onSelect: ctx.onOpenModel },
    ctx.onSubHire && { key: "sub-hire", label: "Sub-hire…", group: "organise", icon: Handshake, onSelect: ctx.onSubHire },
    ctx.onReorder && { key: "reorder", label: "Reorder", group: "organise", icon: PackagePlus, onSelect: ctx.onReorder },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
}

/**
 * Bulk verbs over the selected issues. `Sub-hire n short` is the ONE all-or-nothing batch write
 * (`subHireShortfallManyWrites.coverShortfallManyNative`, the shared core in `convex/lib/subHireCoverBatch.ts`) over the
 * selected hard gear rows that have no sub-hire yet; `Open n jobs` opens each distinct job in its own tab. A handler
 * is passed only when the caller can use it, and a verb with nothing to act on is absent.
 */
export interface OverbookingBulkCtx {
  /** Selected hard gear rows with no sub-hire requested yet. */
  shortCount: number;
  onSubHire?: () => void;
  /** Distinct jobs across the selection. */
  jobCount: number;
  onOpenJobs?: () => void;
}

export function buildOverbookingBulkActions(ctx: OverbookingBulkCtx): BulkAction[] {
  const actions: (BulkAction | false | undefined)[] = [
    ctx.onSubHire && ctx.shortCount > 0 && { key: "sub-hire", label: () => `Sub-hire ${ctx.shortCount} short`, group: "organise", icon: Handshake, onSelect: ctx.onSubHire },
    ctx.onOpenJobs && ctx.jobCount > 0 && { key: "open-jobs", label: () => `Open ${ctx.jobCount} ${ctx.jobCount === 1 ? "job" : "jobs"}`, group: "edit", icon: ExternalLink, onSelect: ctx.onOpenJobs },
  ];
  return actions.filter((a): a is BulkAction => !!a);
}

/**
 * The page ⋯ (`Schedule · Crew planner · Export this view · Print sheet`): two links to the boards that fix what is
 * short, the board's own rows as a CSV, and the browser's print of the page. A verb the caller cannot use is ABSENT:
 * each link follows what its target page asks for.
 */
export function buildOverbookingPageMenu(ctx: { onSchedule?: () => void; onPlanner?: () => void; onExport: () => void; onPrint: () => void }): ActionMenuSpec {
  const entries: Entry[] = [
    ctx.onSchedule && { key: "schedule", label: "Schedule", group: "edit", icon: CalendarDays, onSelect: ctx.onSchedule },
    ctx.onPlanner && { key: "planner", label: "Crew planner", group: "edit", icon: Users, onSelect: ctx.onPlanner },
    { key: "export", label: "Export this view (CSV)", group: "reporting", icon: Download, onSelect: ctx.onExport },
    { key: "print", label: "Print sheet", group: "reporting", icon: Printer, onSelect: ctx.onPrint },
  ];
  return { items: entries.filter((e): e is ActionItem => !!e) };
}
