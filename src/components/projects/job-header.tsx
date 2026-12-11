"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOpenJobEdit } from "@/hooks/use-open-job-edit";
import { ChevronDown } from "lucide-react";

import { DetailHeader } from "@/components/ui/detail-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { DeleteDialog } from "@/components/ui/delete-dialog";
import { DiscussionBadge } from "@/components/projects/discussion-badge";
import { CallSheetDialog } from "@/components/projects/call-sheet-dialog";
import { DuplicateProjectDialog } from "@/components/projects/duplicate-project-dialog";
import { ConfirmStatusImpactDialog } from "@/components/projects/confirm-status-impact-dialog";
import { PaymentProgressStrip } from "@/components/projects/payment-progress-strip";
import { JobVersionStrip } from "@/components/projects/job-version-strip";
import { useProjectVersion, type ProjectVersionSummary } from "@/components/projects/project-version-context";
import { useVersionMenuItem } from "@/components/projects/use-version-menu-item";
import { useJobHeaderWrites } from "@/components/projects/use-job-header-writes";
import { useLabelIndex, openLabel } from "@/components/documents/label-submenu";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useProjectPricingLock } from "@/hooks/use-project-lock";
import { useCanDo } from "@/lib/use-permissions";
import { resolveLockCopy } from "@/lib/lock-copy";
import { fireConfettiFromElement } from "@/lib/confetti";
import {
  jobHeaderProps, jobPhoneMenuSpec, jobPhoneSummary, rentalDatesLabel, setStatusItems,
  type JobHeaderInput, type LabelDocType,
} from "@/lib/job-header";
import { CELEBRATED_STATUSES, projectStatusLabel } from "@/lib/job-lifecycle";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { type JobTabKey } from "@/lib/job-tabs";
import { cn, focusRing } from "@/lib/utils";
import { api } from "../../../convex/_generated/api";
import { eventKey } from "@/lib/keyboard-event-key";

export interface JobHeaderProject {
  id: string;
  name: string;
  status: string;
  isTemplate: boolean;
  projectNumber: string;
  /** The job TYPE (`DRY_HIRE`, …): a live fact, shown in the meta line. */
  type?: string | null;
  client?: { id: string; name: string } | null;
  rentalStartDate?: string | null;
  rentalEndDate?: string | null;
}

/** The id the page's lock "exits" scroll to (`scrollToLockStrip`, `lock-copy.ts`). */
const JOB_HEADER_ID = "job-header";

const linkClass = cn("rounded-sm text-table-cell text-muted underline-offset-2 hover:text-ink hover:underline", focusRing);

/**
 * `V` opens Versions: skipped while typing or while any dialog, sheet or menu
 * is open (DESIGN.md §4). Same rule the unmounted header pill used.
 */
const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function isBareV(e: KeyboardEvent): boolean {
  return eventKey(e) === "v" && !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey);
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (TYPING_TAGS.has(el.tagName) || el.isContentEditable);
}

const overlayOpen = () => !!document.querySelector('[data-state="open"][role="dialog"], [data-state="open"][role="menu"]');

function useVersionsShortcut(onOpen: () => void) {
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!isBareV(e) || isTyping(e.target) || overlayOpen()) return;
      e.preventDefault();
      onOpen();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpen]);
}

/** Confetti out of the current progress segment when a job REACHES Confirmed or Completed (never on load). */
function useStatusConfetti(status: string, root: React.RefObject<HTMLDivElement | null>) {
  const prev = React.useRef(status);
  React.useEffect(() => {
    if (prev.current === status) return;
    prev.current = status;
    if (!CELEBRATED_STATUSES.has(status)) return;
    requestAnimationFrame(() => {
      const seg = root.current?.querySelector<HTMLElement>('[aria-current="step"]') ?? null;
      fireConfettiFromElement(seg, { power: 16 });
    });
  }, [status, root]);
}

/** `Set status ▾`: every status, through the same gate as Advance. Present only with `project:update`. */
function SetStatusMenu({ status, onPick }: { status: string; onPick: (next: string) => void }) {
  const spec: ActionMenuSpec = { items: setStatusItems(status, onPick) };
  return (
    <ActionMenu
      spec={spec}
      label="Set status"
      header={`Now ${projectStatusLabel(status)}`}
      trigger={
        <button type="button" className={cn(linkClass, "inline-flex items-center gap-1 [@media(pointer:coarse)]:min-h-11")}>
          Set status
          <ChevronDown className="size-3" aria-hidden="true" />
        </button>
      }
    />
  );
}

function useHeaderLabels(projectId: string, enabled: boolean): JobHeaderInput["labels"] {
  const pick = (s: ReturnType<typeof useLabelIndex>) => (s.status === "ready" ? s.labels : null);
  return {
    "container-label": pick(useLabelIndex(projectId, "container-label", enabled)),
    "kit-label": pick(useLabelIndex(projectId, "kit-label", enabled)),
    "item-label": pick(useLabelIndex(projectId, "item-label", enabled)),
  };
}

/** Number · client · rental dates and days (§6b). Type moved to Edit; PMs to Overview's Who column. */
function metaParts(project: JobHeaderProject): React.ReactNode[] {
  return [
    <span key="n" className="t-mono text-ink-2">{project.projectNumber}</span>,
    ...(project.client
      ? [<Link key="c" href={`/clients/${project.client.id}`} className={linkClass}>{project.client.name}</Link>]
      : []),
    <span key="d">{rentalDatesLabel(project.rentalStartDate, project.rentalEndDate) ?? "No rental dates"}</span>,
  ];
}

/** The compact phone header's facts: back link, one meta line, and the single ⋯ (every inline action folded in). */
function phoneHeader(
  project: JobHeaderProject,
  props: ReturnType<typeof jobHeaderProps>,
  liveVersionNumber: number | null,
  onSetStatus: ((next: string) => void) | undefined,
) {
  return {
    backHref: "/projects",
    backLabel: "Back to jobs",
    summary: jobPhoneSummary({
      projectNumber: project.projectNumber,
      statusLabel: props.status.label,
      start: project.rentalStartDate,
      end: project.rentalEndDate,
      liveVersionNumber,
    }),
    menu: jobPhoneMenuSpec({ props, status: project.status, onSetStatus }),
  };
}

function CancelledNotice({ onSetStatus, canUpdate, onDelete, status }: {
  onSetStatus: (next: string) => void;
  canUpdate: boolean;
  onDelete: () => void;
  status: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-table-cell text-muted">
      <span>This job is off the pipeline. Reservations are released.</span>
      {canUpdate ? (
        <>
          <SetStatusMenu status={status} onPick={onSetStatus} />
          <button type="button" className={cn(linkClass, "tap-area text-t-out")} onClick={onDelete}>
            Delete job…
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * The job page header (UX Phase 7, spec §6b, D92) on `DetailHeader`. It owns
 * the header's dialogs, the `V` shortcut and the status gate, so the page only
 * places it. Everything the old hero offered is still reachable:
 *  - the status word, lock glyph, meta line and Advance;
 *  - Documents ▾, Edit and ⋯ (comments, warehouse, runsheet, version, duplicate,
 *    template, cancel or delete);
 *  - the progress line, with `Set status ▾` under it;
 *  - the payment strip, and the version strip.
 * See the PR's keep · move · remove table.
 */
type DupMode = "duplicate" | "template" | null;
type HeaderPricingLock = ReturnType<typeof useProjectPricingLock>;

/** The lock glyph's facts. The lock describes the LIVE version's money, so while a draft is on screen the strip speaks instead. */
function lockInput(lock: HeaderPricingLock, viewingDraft: boolean): JobHeaderInput["lock"] {
  if (lock.loading || !lock.pricingLocked || viewingDraft) return null;
  const copy = resolveLockCopy(lock);
  return { headline: copy.headline, detail: copy.detail, canUnlockPricing: lock.canUnlockPricing };
}

function useBlockingCount(orgId: string | undefined, projectId: string, isTemplate: boolean): number {
  const blocking = useAuthedQuery(
    api.collaboration.getProjectBlockingSummary,
    orgId && !isTemplate ? { orgId, projectId } : "skip",
  ) as { count: number } | undefined;
  return blocking?.count ?? 0;
}

const openTab = (path: string) => window.open(path, "_blank");

/** The dialogs and sheets the header opens. Each is the component the old hero used. */
function JobHeaderDialogs({ project, writes, state }: {
  project: JobHeaderProject;
  writes: ReturnType<typeof useJobHeaderWrites>;
  state: {
    dupMode: DupMode; setDupMode: (m: DupMode) => void;
    callSheetOpen: boolean; setCallSheetOpen: (o: boolean) => void;
    deleteOpen: boolean; setDeleteOpen: (o: boolean) => void;
  };
}) {
  const { id } = project;
  return (
    <>
      <ConfirmStatusImpactDialog
        open={!!writes.confirmGate.pending}
        impact={writes.confirmGate.pending?.impact ?? null}
        pending={writes.statusPending}
        onConfirm={writes.confirmGate.confirmPending}
        onCancel={writes.confirmGate.cancelPending}
      />
      {state.dupMode ? (
        <DuplicateProjectDialog
          open
          onOpenChange={(o) => !o && state.setDupMode(null)}
          sourceProject={{ id, projectNumber: project.projectNumber, name: project.name }}
          mode={state.dupMode}
        />
      ) : null}
      <CallSheetDialog projectId={id} open={state.callSheetOpen} onOpenChange={state.setCallSheetOpen} />
      <DeleteDialog
        open={state.deleteOpen}
        onOpenChange={state.setDeleteOpen}
        title="Delete job?"
        description="This permanently removes the job and its line items, crew assignments, and documents. This cannot be undone."
        confirmLabel="Delete job"
        onConfirm={() => {
          writes.remove();
          state.setDeleteOpen(false);
        }}
        pending={writes.deletePending}
      />
    </>
  );
}

/** The progress line (with Set status on desktop) and the phone head. Phone: Set status lives in the header ⋯ (`jobPhoneMenuSpec`), not under the progress line. */
function headerChrome(a: {
  project: JobHeaderProject;
  props: ReturnType<typeof jobHeaderProps>;
  live: boolean;
  isMobile: boolean;
  canUpdate: boolean;
  versionNumber: number | null;
  requestStatus: (next: string) => void;
  phoneTabs: React.ReactNode;
  activeTab: JobTabKey | undefined;
}) {
  const setStatus = a.canUpdate && !a.isMobile ? <SetStatusMenu status={a.project.status} onPick={a.requestStatus} /> : null;
  const progress = a.props.progress ? { ...a.props.progress, action: setStatus } : undefined;
  const head = phoneHeader(a.project, a.props, a.live ? a.versionNumber : null, a.canUpdate && a.live ? a.requestStatus : undefined);
  return { progress, phone: { ...head, tabs: a.phoneTabs, showProgress: showsPhoneProgress(a.activeTab) } };
}

const showsPhoneProgress =(tab: JobTabKey | undefined) => tab === undefined || tab === "overview";

/** Under the header, live (non-template) jobs only: the cancelled notice, the payment strip and the discussion badge. */
function LiveNotices(p: {
  projectId: string;
  orgId: string | undefined;
  status: string;
  now: number;
  canUpdate: boolean;
  onSetStatus: (next: string) => void;
  onDelete: () => void;
  onOpenDiscussion: () => void;
}) {
  return (
    <>
      {p.status === "CANCELLED" && <CancelledNotice status={p.status} canUpdate={p.canUpdate} onSetStatus={p.onSetStatus} onDelete={p.onDelete} />}
      <PaymentProgressStrip projectId={p.projectId} orgId={p.orgId} status={p.status} now={p.now} />
      <DiscussionBadge projectId={p.projectId} orgId={p.orgId} onOpen={p.onOpenDiscussion} />
    </>
  );
}

export function JobHeader({
  project,
  orgId,
  onOpenTab,
  onOpenVersions,
  onMakeLive,
  onOpenDiscussion,
  phoneTabs,
  activeTab,
  advanceQuiet = false,
}: {
  project: JobHeaderProject;
  /**
   * The Overview's Now card is showing its own red primary verb, so `Advance to …` renders as the quiet line button
   * (one red verb per screen). The page decides it on the Overview tab only; every other tab keeps the red Advance.
   */
  advanceQuiet?: boolean;
  /** Phone only: the tab pills, rendered under the compact head. */
  phoneTabs?: React.ReactNode;
  /** Progress, Advance and Set status show on a phone only under the Overview pills. */
  activeTab?: JobTabKey;
  orgId: string | undefined;
  onOpenTab: (tab: JobTabKey) => void;
  onOpenVersions: () => void;
  onMakeLive: (target: ProjectVersionSummary) => void;
  /** Jump to the Discussion section of the Tasks & notes tab (the ⋯ item and the count badge). */
  onOpenDiscussion: () => void;
}) {
  const router = useRouter();
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const { id, isTemplate, status } = project;
  const can = { update: useCanDo("project", "update"), create: useCanDo("project", "create") };

  const [dupMode, setDupMode] = React.useState<DupMode>(null);
  const [callSheetOpen, setCallSheetOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [docsOpened, setDocsOpened] = React.useState(false);
  // Frozen at mount: it only feeds the payment strip's derived EXPIRED read (never query args that tick).
  const now = useStableNow();

  const pricingLock = useProjectPricingLock(id, orgId);
  const { isViewingVersion, liveVersion } = useProjectVersion();
  const versionNumber = liveVersion?.number ?? null;
  const blockingCount = useBlockingCount(orgId, id, isTemplate);

  const writes = useJobHeaderWrites({ projectId: id, orgId, blockingCount, pricingLock, openComments: onOpenDiscussion });
  const versionItem = useVersionMenuItem(onOpenVersions);
  const labels = useHeaderLabels(id, docsOpened);
  useVersionsShortcut(onOpenVersions);
  useStatusConfetti(status, rootRef);
  const requestStatus = (next: string) => writes.requestStatus(status, next);
  const openEdit = useOpenJobEdit();

  const baseProps = jobHeaderProps({
    name: project.name,
    status,
    isTemplate,
    can,
    lock: lockInput(pricingLock, isViewingVersion),
    blockingCount,
    advancing: writes.advancing,
    versionItem: isTemplate ? null : versionItem,
    labels,
    on: {
      advance: requestStatus,
      useTemplate: () => setDupMode("duplicate"),
      edit: openEdit,
      openDocument: (type) => openTab(`/api/documents/${id}?type=${type}`),
      openLabel: (type: LabelDocType, labelId?: string) => openLabel(id, type, labelId),
      openCallSheet: () => setCallSheetOpen(true),
      openTimeline: () => openTab(`/api/documents/timeline/${id}`),
      openFinance: () => onOpenTab("finance"),
      openComments: onOpenDiscussion,
      openWarehouse: () => router.push(`/warehouse/${id}`),
      openRunsheet: () => router.push(`/projects/${id}/runsheet`),
      duplicate: () => setDupMode("duplicate"),
      saveAsTemplate: () => setDupMode("template"),
      cancel: writes.cancel,
      remove: writes.remove,
      unlock: writes.unlock,
    },
  });

  const props = advanceQuiet && baseProps.primary ? { ...baseProps, primary: { ...baseProps.primary, quiet: true } } : baseProps;

  const isMobile = useIsMobile();
  const live = !isTemplate;
  const { progress, phone } = headerChrome({ project, props, live, isMobile, canUpdate: can.update, versionNumber, requestStatus, phoneTabs, activeTab });

  return (
    <div ref={rootRef} id={JOB_HEADER_ID} className="flex flex-col gap-3">
      <DetailHeader
        {...props}
        meta={metaParts(project)}
        progress={progress}
        phone={phone}
        onDocumentsOpenChange={(o) => o && setDocsOpened(true)}
        strip={isViewingVersion && live ? <JobVersionStrip onMakeLive={onMakeLive} /> : undefined}
      />
      {live && (
        <LiveNotices
          projectId={id}
          orgId={orgId}
          status={status}
          now={now}
          canUpdate={can.update}
          onSetStatus={requestStatus}
          onDelete={() => setDeleteOpen(true)}
          onOpenDiscussion={onOpenDiscussion}
        />
      )}
      <JobHeaderDialogs
        project={project}
        writes={writes}
        state={{ dupMode, setDupMode, callSheetOpen, setCallSheetOpen, deleteOpen, setDeleteOpen }}
      />
    </div>
  );
}
