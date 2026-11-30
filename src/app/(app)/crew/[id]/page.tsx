"use client";
// use-client: interactive form (react-hook-form + client validation) (R-8.1.1)

import { use, useEffect, useState, useRef } from "react";
import { RecordShell, type HealthItem, type RecordTab } from "@/components/people/record-shell";
import { CrewAvailabilityTab, CrewCallsTab, CrewTimesheetsTab } from "@/components/crew/record/crew-record-tabs";
import type { BlockSource, CallSource, MemberEntrySource } from "@/lib/crew-record-rows";
import { CrewDocumentsTab, crewDocumentHealthItem, type CrewDocumentRow } from "@/components/crew/record/crew-documents-tab";
import { useCrewDocumentWrites } from "@/components/crew/record/use-crew-document-writes";
import { usePeopleBulk } from "@/components/people/use-people-writes";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { useServerQuery } from "@/hooks/use-server-query";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Mail,
  Send,
  Download,
  Trash2,
  CalendarOff,
  CalendarDays,
  Clock,
  CheckCircle,
  Briefcase,
  Camera,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useCrewWrites } from "@/hooks/use-crew-writes";
import { sendCrewOffer } from "@/server/crew-communication";
import { useConvex, useConvexAuth } from "convex/react";
import { useCrewAvailabilityWrites } from "@/hooks/use-crew-availability-writes";
import { api as crewAvailApi } from "../../../../../convex/_generated/api";
import { CrewIcalFeedCard } from "@/components/crew/crew-ical-feed-card";
import { useCrewTimeWrites } from "@/hooks/use-crew-time-writes";
import {
  crewMemberStatusLabels,
  crewMemberTypeLabels,
  formatLabel,
} from "@/lib/status-labels";
import {
  crewAvailabilitySchema,
  type CrewAvailabilityFormValues,
  crewTimeEntrySchema,
  type CrewTimeEntryFormValues,
} from "@/lib/validations/crew";
import { useActiveOrganization } from "@/lib/auth-client";
import { useCanDo } from "@/lib/use-permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { PersonAvatar } from "@/components/ui/avatar";
import { Column, FactsBand, Line, LinkButton, LowerBand, NotesBlock, OverviewHero, OverviewRows, RailBlock, RecentBlock } from "@/components/people/record-overview";
import { RecordHistory } from "@/components/people/record-history";
import { StatusWord } from "@/components/ui/status-word";
import { callIsUpcoming, callState, entryWords, hoursText, utcDay, utcRange } from "@/lib/crew-record-rows";
import { focusRing } from "@/lib/utils";
import { formatDate, formatCurrency } from "@/lib/formatters";

const TAB_ALIASES: Record<string, string> = { assignments: "calls", "time-entries": "timesheets" };

// ─── At-a-glance tile ────────────────────────────────────────────────────────

/**
 * One tile in the crew profile's at-a-glance strip — mirrors the project
 * detail summary strip (single surface, vertical dividers; DESIGN dashboard
 * rule). Calm by default: callers pass a muted node for empty/zero values
 * rather than a bare "—".
 */

export default function CrewMemberDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const caConvex = useConvex();
  const { isAuthenticated: caAuthed } = useConvexAuth();
  const availWrites = useCrewAvailabilityWrites();
  const canReadCrew = useCanDo("crew", "read");

  const [addAvailOpen, setAddAvailOpen] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [addTimeOpen, setAddTimeOpen] = useState(false);
  const [editingTimeEntry, setEditingTimeEntry] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Slash command listener
  useEffect(() => {
    const handler = (e: Event) => {
      const ce = e as CustomEvent;
      const { event, dialog } = ce.detail || {};

      // Tab switching
      if (event?.startsWith("switch-tab:")) {
        const tab = event.replace("switch-tab:", "");
        // The calendar feed is a dialog now (spec 9m.4), not a tab.
        if (tab === "calendar") { setFeedOpen(true); return; }
        // The old tab names still arrive from the slash commands; the record's own names are the URL's.
        router.replace(`/crew/${id}?tab=${TAB_ALIASES[tab] ?? tab}`, { scroll: false });
      }

      // Dialog opening
      if (dialog === "add-availability") setAddAvailOpen(true);
      if (dialog === "add-time-entry") setAddTimeOpen(true);
    };

    window.addEventListener("slash-command", handler);
    return () => window.removeEventListener("slash-command", handler);
  }, [router, id]);

  const crewWrites = useCrewWrites();
  const { data: member, isLoading, refetch: refetchMember } = useServerQuery({
    queryKey: ["crew-member", orgId, id, caAuthed],
    queryFn: () => caConvex.query(crewAvailApi.crew.memberDetail, { id, orgId: orgId as string }),
    enabled: !!orgId && caAuthed,
  });


  const stableNow = useStableNow();
  const canUpdate = useCanDo("crew", "update");
  const canDelete = useCanDo("crew", "delete");
  const canCreateCrew = useCanDo("crew", "create");
  // The Documents tab exists only when the server returns the list: the member themself or crew:update on a user session.
  const documents = useAuthedQuery(crewAvailApi.crewDocuments.listForMember, orgId ? { orgId, crewMemberId: id } : "skip") as CrewDocumentRow[] | null | undefined;
  const docWrites = useCrewDocumentWrites(orgId);
  const peopleBulk = usePeopleBulk("crew", orgId, "crew member");
  const setActiveMember = async (active: boolean) => {
    await peopleBulk.setActive([id], active);
    void refetchMember();
  };

  const deleteMutation = useServerMutation({
    mutationFn: () => crewWrites.remove(id),
    onSuccess: () => {
      toast.success("Crew member deleted");
      // The crew roster (/crew) is Convex-reactive (useCrewMembers); the old
      // ["crew-members"] invalidation had no React Query reader left. Navigate.
      router.push("/crew");
    },
    onError: (e) => toast.error(e.message),
  });

  const { data: availabilityRecords, refetch: refetchAvailability } = useServerQuery({
    queryKey: ["crew-availability", orgId, id],
    queryFn: () => caConvex.query(crewAvailApi.crewAvailability.memberAvailability, { orgId: orgId as string, crewMemberId: id }),
    enabled: !!orgId && caAuthed,
  });

  const { data: timeEntries, refetch: refetchTimeEntries } = useServerQuery({
    queryKey: ["crew-time-entries", orgId, id, caAuthed],
    queryFn: () => caConvex.query(crewAvailApi.crewTimeEntries.forMember, { crewMemberId: id, orgId: orgId as string }),
    enabled: !!orgId && caAuthed,
  });

  const removeAvailMutation = useServerMutation({
    mutationFn: (availId: string) => availWrites.remove(availId),
    onSuccess: () => {
      toast.success("Availability block removed");
      refetchAvailability();
    },
    onError: (e) => toast.error(e.message),
  });

  const resendMutation = useServerMutation({
    mutationFn: (callId: string) => sendCrewOffer(callId),
    onSuccess: () => {
      toast.success("Offer sent");
      refetchMember();
    },
    onError: (e) => toast.error(e.message),
  });

  const uploadAvatarMutation = useServerMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("crewMemberId", id);
      const res = await fetch("/api/crew/avatar", { method: "POST", body: formData });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Upload failed");
      }
      return res.json();
    },
    onSuccess: () => {
      refetchMember();
      toast.success("Profile picture updated");
    },
    onError: (e) => toast.error(e.message),
  });

  const removeAvatarMutation = useServerMutation({
    mutationFn: async () => {
      const res = await fetch("/api/crew/avatar", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crewMemberId: id }),
      });
      if (!res.ok) throw new Error("Failed to remove image");
    },
    onSuccess: () => {
      refetchMember();
      toast.success("Profile picture removed");
    },
    onError: (e) => toast.error(e.message),
  });

  if (isLoading)
    return <DetailPageSkeleton />;
  if (!member)
    return (
      <div className="mx-auto max-w-3xl rounded-[var(--r-lg)] border-l-2 border-l-t-out border border-line bg-card p-6 text-center">
        <p className="text-ui-text text-ink-2">Crew member not found.</p>
        <p className="mt-1 text-caption text-muted">It may have been deleted, or you don&apos;t have access to it.</p>
      </div>
    );

  const isOwnProfile = !!(member as { isOwnProfile?: boolean }).isOwnProfile;

  // Allow access if user has crew.read permission OR is viewing their own profile
  if (!canReadCrew && !isOwnProfile) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <h2 className="text-page-title font-display font-extrabold text-ink">Access denied</h2>
        <p className="mt-2 text-ui-text text-muted">
          You don&apos;t have permission to access this page.
        </p>
      </div>
    );
  }

  // Resolve display values — linked users inherit name/email/image from their user account
  const displayImage = member.user?.image || member.image;
  const displayName = member.user
    ? member.user.name || `${member.firstName} ${member.lastName}`
    : `${member.firstName} ${member.lastName}`;
  const displayEmail = member.user?.email || member.email;

  const fullName = displayName;
  const skills = member.skills || [];
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const assignments = (member as any).assignments || [];

  // Compute availability status
  const now = new Date();
  const activeUnavailable = availabilityRecords?.find(
    (av: { type: string; startDate: string | Date; endDate: string | Date }) =>
      av.type === "UNAVAILABLE" &&
      new Date(av.startDate) <= now &&
      new Date(av.endDate) >= now
  );

  // ── At-a-glance metrics (calm-by-default — computed, not "—" noise) ────────
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  // Upcoming shifts: assignments that haven't ended yet, in a live state.
  const upcomingAssignments = (assignments as any[]).filter((a) => {
    if (["CANCELLED", "DECLINED", "COMPLETED"].includes(a.status)) return false;
    const end = a.endDate ? new Date(a.endDate) : a.startDate ? new Date(a.startDate) : null;
    return end ? end >= todayStart : true;
  });
  const nextAssignment = [...upcomingAssignments]
    .filter((a) => a.startDate)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())[0];

  const goTab = (t: string) => router.replace(`/crew/${id}?tab=${t}`, { scroll: false });
  const callList = assignments as CallSource[];
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const unconfirmedCalls = callList.filter((a) => ["PENDING", "OFFERED"].includes(a.status));
  const docHealth = documents ? crewDocumentHealthItem(documents, stableNow, () => goTab("documents")) : null;
  const pendingEntries = ((timeEntries ?? []) as MemberEntrySource[]).filter((e) => entryWords(e.status).includes("pending"));
  const pendingHours = pendingEntries.reduce((s, e) => s + (e.totalHours ?? 0), 0);
  const weekCalls = callList.filter((a) => a.startDate && !["CANCELLED", "DECLINED"].includes(a.status) && new Date(a.startDate).getTime() >= todayUtc && new Date(a.startDate).getTime() < todayUtc + 7 * 86_400_000);
  const weekHours = weekCalls.reduce((s, a) => s + (a.estimatedHours ?? 0), 0);
  const upcomingCalls = callList.filter((a) => callIsUpcoming(a, todayUtc) && a.status !== "CANCELLED").sort((a, b) => new Date(a.startDate ?? 0).getTime() - new Date(b.startDate ?? 0).getTime());
  const nextBlock = ((availabilityRecords ?? []) as BlockSource[]).filter((b) => b.type === "UNAVAILABLE" && new Date(b.endDate).getTime() >= todayUtc).sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())[0];
  // The offer itself is re-sent from Calls (it emails the crew, so it keeps its confirm and has no Undo).
  const health: HealthItem[] = [
    ...unconfirmedCalls.map((a) => ({ key: `call-${a.id}`, tone: "warning" as const, text: `${[a.project?.projectNumber, a.crewRole?.name].filter(Boolean).join(" ")} not confirmed`, action: { label: "Calls", onSelect: () => goTab("calls") } })),
    ...(docHealth ? [docHealth] : []),
    ...(pendingEntries.length > 0 ? [{ key: "times", tone: "warning" as const, text: `${pendingEntries.length === 1 ? "1 timesheet" : `${pendingEntries.length} timesheets`} awaiting approval${pendingHours > 0 ? ` · ${hoursText(pendingHours)}` : ""}`, action: { label: "Review", onSelect: () => goTab("timesheets") } }] : []),
    ...(activeUnavailable ? [{ key: "away", tone: "neutral" as const, text: "Unavailable right now", action: { label: "Availability", onSelect: () => goTab("availability") } }] : []),
  ];
  const statusWord: StatusValue =
    member.status === "ACTIVE" ? { label: "Active", intent: "success" }
    : member.status === "ON_LEAVE" ? { label: crewMemberStatusLabels.ON_LEAVE ?? "On leave", intent: "warning" }
    : { label: crewMemberStatusLabels[member.status] || formatLabel(member.status), intent: "neutral", outline: true };
  const inactive = member.status === "INACTIVE" || member.status === "ARCHIVED" || member.isActive === false;
  const setActive = (active: boolean) => void setActiveMember(active);

  // The first call still waiting on an answer: what the ⋯'s Offer / Resend offer acts on (the call-verb table decides which).
  const resendCall = (assignments as { id: string; status: string; project: { projectNumber: string } | null }[]).find((a) => a.status === "PENDING" || a.status === "OFFERED");
  const menu: ActionMenuSpec = {
    items: [
      // Mail is the user's own (a mailto), as on the crew list's Message.
      ...(displayEmail && !inactive ? [{ key: "message", label: `Message ${member.firstName}…`, group: "edit" as const, icon: Mail, onSelect: () => { window.location.href = `mailto:${displayEmail}`; } }] : []),
      ...(canUpdate && resendCall && displayEmail ? [{ key: "resend", label: `${resendCall.status === "OFFERED" ? "Resend offer" : "Offer"} · ${resendCall.project?.projectNumber ?? "call"}`, group: "edit" as const, icon: Send, onSelect: () => void resendMutation.mutate(resendCall.id), confirm: { title: resendCall.status === "OFFERED" ? "Resend the offer?" : "Send the offer?", body: "They get an email with Accept and Decline now. It can't be unsent, so there is no Undo.", confirmLabel: resendCall.status === "OFFERED" ? "Resend offer" : "Send offer" } }] : []),
      ...(canCreateCrew && !inactive ? [{ key: "log-time", label: "Log time…", group: "edit" as const, icon: Clock, onSelect: () => { setEditingTimeEntry(null); setAddTimeOpen(true); } }] : []),
      ...(canUpdate && !inactive ? [{ key: "add-block", label: "Add availability block…", group: "edit" as const, icon: CalendarOff, onSelect: () => setAddAvailOpen(true) }] : []),
      { key: "calendar", label: "Calendar feed…", group: "organise" as const, icon: CalendarDays, onSelect: () => setFeedOpen(true) },
      { key: "export", label: "Export timesheets (CSV)", group: "reporting" as const, icon: Download, onSelect: () => { window.location.href = `/api/crew/timesheet?crewMemberId=${id}`; } },
      { key: "planner", label: "Crew planner", group: "reporting" as const, icon: CalendarDays, onSelect: () => router.push("/crew/planner") },
      ...(canUpdate && inactive ? [{ key: "reactivate", label: "Reactivate", group: "organise" as const, icon: CheckCircle, onSelect: () => setActive(true) }] : []),
      ...(canUpdate && !inactive
        ? [{ key: "deactivate", label: "Deactivate…", group: "danger" as const, icon: CalendarOff, danger: true, onSelect: () => setActive(false), confirm: { title: `Deactivate ${fullName}?`, body: "They leave the pickers and the planner's open list. Their calls, timesheets and history stay, and you can reactivate them. Someone with a confirmed call cannot be deactivated.", confirmLabel: "Deactivate" } }]
        : []),
      // Delete sits behind Deactivate: absent while the person is active (the server refuses it too).
      ...(canDelete && inactive
        ? [{ key: "delete", label: "Delete…", group: "danger" as const, icon: Trash2, danger: true, onSelect: () => deleteMutation.mutate(), confirm: { title: `Delete ${fullName}?`, body: "Removes the crew member, their documents and their stored files. Past assignments and timesheets are removed with them. This cannot be undone.", confirmLabel: "Delete crew member" } }]
        : []),
    ],
  };

  const overview = (
    <div className="flex flex-col gap-8">
      <div className="flex items-start gap-4">
        <div className="relative group shrink-0">
          <PersonAvatar name={fullName} src={displayImage || undefined} className="size-16 text-lg" />
          {/* Only crew without a linked user: linked users sync their photo from the account. */}
          {!member.user && canUpdate && (
            <>
              <button
                type="button"
                aria-label="Change profile picture"
                className={`absolute inset-0 flex items-center justify-center rounded-full bg-paper/70 opacity-0 transition-opacity cursor-pointer group-hover:opacity-100 pointer-coarse:inset-auto pointer-coarse:-bottom-1 pointer-coarse:-right-1 pointer-coarse:size-11 pointer-coarse:border-2 pointer-coarse:border-border pointer-coarse:bg-paper pointer-coarse:opacity-100 ${focusRing}`}
                onClick={() => avatarInputRef.current?.click()}
              >
                <Camera className="size-5 text-ink" />
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadAvatarMutation.mutate(file);
                  e.target.value = "";
                }}
              />
              {member.image && (
                <button
                  type="button"
                  aria-label="Remove profile picture"
                  className={`absolute -top-1 -right-1 rounded-full bg-primary text-white p-0.5 opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:p-2.5 pointer-coarse:opacity-100 ${focusRing}`}
                  onClick={() => removeAvatarMutation.mutate()}
                  title="Remove photo"
                >
                  <X className="size-3" />
                </button>
              )}
            </>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <OverviewHero
            overline="This week"
            headline={weekCalls.length > 0 ? `${weekCalls.length === 1 ? "1 call" : `${weekCalls.length} calls`}${weekHours > 0 ? ` · ${hoursText(weekHours)}` : ""}` : "No calls this week"}
            lead={nextAssignment ? `Next: ${[nextAssignment.crewRole?.name, nextAssignment.project?.projectNumber, utcDay(nextAssignment.startDate), nextAssignment.startTime].filter(Boolean).join(" · ")}` : "Nothing booked"}
            items={health}
            allClear="Nothing needs a look."
          />
        </div>
      </div>
      <FactsBand>
        {/* Rates are ABSENT (never zeroed) for a caller without the pay line, so the column only exists when the server sent them. */}
        {member.defaultDayRate != null || member.defaultHourlyRate != null || member.overtimeMultiplier != null ? (
          <Column title="Rates" links={canUpdate ? <LinkButton href={`/crew/${id}?edit=1`}>Edit rates</LinkButton> : undefined}>
            <Line label="Day rate">{member.defaultDayRate != null ? <span className="t-mono">{formatCurrency(Number(member.defaultDayRate))}</span> : null}</Line>
            <Line label="Hourly">{member.defaultHourlyRate != null ? <span className="t-mono">{formatCurrency(Number(member.defaultHourlyRate))}</span> : null}</Line>
            <Line label="Overtime">{member.overtimeMultiplier != null ? <span className="t-mono">×{Number(member.overtimeMultiplier)}</span> : null}</Line>
          </Column>
        ) : null}
        <Column title="Role">
          <Line label="Role">{member.crewRole?.name}</Line>
          <Line label="Department">{member.department}</Line>
          <Line label="Type">{crewMemberTypeLabels[member.type] || formatLabel(member.type)}</Line>
          <Line label="Skills">{[...skills.map((sk: { name: string }) => sk.name), ...(member.tags ?? [])].join(" · ") || null}</Line>
          <Line label="Platform account">{member.user ? member.user.name || member.user.email : <span className="text-muted">Not linked</span>}</Line>
          <Line label="Address">{member.address}</Line>
        </Column>
        <Column title="Availability" links={<LinkButton onClick={() => goTab("availability")}>Availability ›</LinkButton>}>
          <Line>{member.status === "ON_LEAVE" ? <StatusWord status={{ label: "On leave", intent: "warning" }} /> : activeUnavailable ? <StatusWord status={{ label: "Unavailable now", intent: "warning" }} /> : <><StatusWord status={{ label: "Available", intent: "success" }} /> <span className="text-muted">· no blocks today</span></>}</Line>
          <Line>{nextBlock ? <span className="text-muted">Unavailable {utcRange(nextBlock.startDate, nextBlock.endDate)}{nextBlock.reason ? ` · ${nextBlock.reason}` : ""}</span> : <span className="text-muted">No leave booked</span>}</Line>
        </Column>
      </FactsBand>
      <OverviewRows
        title="Upcoming calls"
        count={upcomingCalls.length}
        empty="No upcoming calls."
        action={<LinkButton onClick={() => goTab("calls")}>All calls ›</LinkButton>}
        rows={upcomingCalls.slice(0, 3).map((a) => ({
          id: a.id, code: a.project?.projectNumber, title: [a.crewRole?.name, a.project?.name].filter(Boolean).join(" · ") || "Call",
          meta: [utcRange(a.startDate, a.endDate), a.startTime, a.estimatedHours != null ? hoursText(a.estimatedHours) : null],
          status: callState(a.status), href: a.project ? `/projects/${a.project.id}?tab=logistics` : `/crew/${id}?tab=calls`,
        }))}
      />
      <LowerBand>
        <NotesBlock notes={member.notes} canEdit={canUpdate} onEdit={() => router.push(`/crew/${id}?edit=1`)} />
        <Column title="Emergency contact">
          <Line>{member.emergencyContactName || <span className="text-muted">—</span>}</Line>
          <Line><span className="text-muted">{member.emergencyContactPhone}</span></Line>
        </Column>
      </LowerBand>
      <RecentBlock entityType="crew" entityId={id} onHistory={() => goTab("history")} />
    </div>
  );

  const tabs: RecordTab[] = [
    { value: "overview", label: "Overview", panel: overview },
    {
      value: "calls", label: "Calls", count: assignments.length,
      panel: <CrewCallsTab calls={assignments as CallSource[]} hasEmail={!!displayEmail} canUpdate={canUpdate} canDelete={canDelete} todayMs={Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())} onChanged={() => void refetchMember()} />,
    },
    {
      value: "timesheets", label: "Timesheets", count: timeEntries?.length ?? 0,
      panel: (
        <CrewTimesheetsTab
          entries={(timeEntries ?? []) as MemberEntrySource[]}
          crewMemberId={id}
          memberName={fullName}
          canUpdate={canUpdate}
          canCreate={canCreateCrew}
          canDelete={canDelete}
          onLogTime={() => { setEditingTimeEntry(null); setAddTimeOpen(true); }}
          onEdit={(entryId) => { setEditingTimeEntry(entryId); setAddTimeOpen(true); }}
          onChanged={() => void refetchTimeEntries()}
        />
      ),
    },
    {
      value: "availability", label: "Availability", count: availabilityRecords?.length ?? 0,
      panel: <CrewAvailabilityTab blocks={(availabilityRecords ?? []) as BlockSource[]} firstName={member.firstName} canUpdate={canUpdate} onAdd={() => setAddAvailOpen(true)} onRemove={(blockId) => removeAvailMutation.mutate(blockId)} />,
    },
    // Absent (not empty) for a caller the visibility rule refuses: the server returned null.
    ...(documents
      ? [{
          value: "documents", label: "Documents", count: documents.length,
          panel: <CrewDocumentsTab documents={documents} now={stableNow} canWrite={canUpdate} onAdd={(v, file) => docWrites.add(id, file, v)} onEdit={(did, v) => docWrites.update(id, did, v)} onRemove={(did, label) => docWrites.remove(id, did, label)} />,
        }]
      : []),
    { value: "history", label: "History", panel: <RecordHistory entityType="crew" entityId={id} /> },
  ];

  return (
    <>
      <RecordShell
        crumb={{ label: "Crew", href: "/crew" }}
        title={fullName}
        status={statusWord}
        meta={[member.crewRole?.name ?? "No role assigned", member.department, crewMemberTypeLabels[member.type] || formatLabel(member.type), displayEmail, member.phone].filter(Boolean)}
        banner={inactive ? (
          <span>
            Inactive. Not offered new calls, and left out of the planner&apos;s open list; calls, timesheets and history stay.
            {canUpdate ? <> <button type="button" className="font-medium underline" onClick={() => setActive(true)}>Reactivate</button></> : null}
          </span>
        ) : isOwnProfile ? <span>You are viewing your own crew profile.</span> : undefined}
        onEdit={canUpdate ? () => router.push(`/crew/${id}?edit=1`) : undefined}
        phonePrimary={canUpdate ? { label: "Edit", onSelect: () => router.push(`/crew/${id}?edit=1`) } : undefined}
        menu={menu}
        tabs={tabs}
        rail={
          <>
            <RailBlock title="This week">
              <Line><b>{weekCalls.length === 1 ? "1 call" : `${weekCalls.length} calls`}</b>{weekHours > 0 ? <span className="text-muted"> · {hoursText(weekHours)}</span> : null}</Line>
              {unconfirmedCalls.length > 0 ? <Line><StatusWord status={{ label: `${unconfirmedCalls.length} unconfirmed`, intent: "warning" }} /></Line> : null}
              {displayEmail && !inactive ? <LinkButton href={`mailto:${displayEmail}`}>Message {member.firstName}</LinkButton> : null}
            </RailBlock>
            {member.defaultDayRate != null || member.defaultHourlyRate != null || member.overtimeMultiplier != null ? (
              <RailBlock title="Rates">
                <Line label="Day">{member.defaultDayRate != null ? <span className="t-mono">{formatCurrency(Number(member.defaultDayRate))}</span> : null}</Line>
                <Line label="Hourly">{member.defaultHourlyRate != null ? <span className="t-mono">{formatCurrency(Number(member.defaultHourlyRate))}</span> : null}</Line>
                <Line label="Overtime">{member.overtimeMultiplier != null ? <span className="t-mono">×{Number(member.overtimeMultiplier)}</span> : null}</Line>
                {canUpdate ? <LinkButton href={`/crew/${id}?edit=1`}>Edit crew member</LinkButton> : null}
              </RailBlock>
            ) : null}
            <RailBlock title="Role">
              <Line label="Role">{member.crewRole?.name}</Line>
              <Line label="Type">{crewMemberTypeLabels[member.type] || formatLabel(member.type)}</Line>
              <Line><span className="text-caption text-muted">{skills.map((sk: { name: string }) => sk.name).join(" · ")}</span></Line>
            </RailBlock>
          </>
        }
      />
      <Dialog open={feedOpen} onOpenChange={setFeedOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Calendar feed</DialogTitle></DialogHeader>
          {/* The feed URL's token comes only from memberDetail's redacted row (self or crew:update). */}
          <CrewIcalFeedCard memberId={id} feedToken={(member as { icalToken?: string | null }).icalToken ?? undefined} onTokenChanged={() => void refetchMember()} />
        </DialogContent>
      </Dialog>
      <AddAvailabilityDialog
        crewMemberId={id}
        open={addAvailOpen}
        onOpenChange={setAddAvailOpen}
        onSaved={refetchAvailability}
      />

      {/* Add/Edit Time Entry Dialog */}
      <AddTimeEntryDialog
        crewMemberId={id}
        assignments={assignments}
        onSaved={refetchTimeEntries}
        open={addTimeOpen}
        onOpenChange={(open) => {
          setAddTimeOpen(open);
          if (!open) setEditingTimeEntry(null);
        }}
        editingEntry={
          editingTimeEntry
            ? timeEntries?.find(
                (e: { id: string }) => e.id === editingTimeEntry
              )
            : null
        }
      />
    </>
  );
}

function AddAvailabilityDialog({
  crewMemberId,
  open,
  onOpenChange,
  onSaved,
}: {
  crewMemberId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const form = useForm<CrewAvailabilityFormValues>({
    resolver: zodResolver(crewAvailabilitySchema),
    defaultValues: {
      crewMemberId,
      type: "UNAVAILABLE",
      isAllDay: true,
      reason: "",
      startTime: "",
      endTime: "",
    },
  });

  const isAllDay = form.watch("isAllDay");
  const availWrites = useCrewAvailabilityWrites();

  const mutation = useServerMutation({
    mutationFn: (data: CrewAvailabilityFormValues) => availWrites.add(data),
    onSuccess: () => {
      toast.success("Availability block added");
      onSaved();
      onOpenChange(false);
      form.reset({ crewMemberId, type: "UNAVAILABLE", isAllDay: true, reason: "", startTime: "", endTime: "" });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add availability block</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={form.handleSubmit((data) => mutation.mutate(data))}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select
              value={form.watch("type")}
              onValueChange={(v) =>
                form.setValue("type", v as CrewAvailabilityFormValues["type"])
              }
            >
              <SelectTrigger>
                <SelectValue>{({"UNAVAILABLE": "Unavailable", "TENTATIVE": "Tentative", "PREFERRED": "Preferred"} as Record<string, string>)[form.watch("type") ?? ""] ?? form.watch("type")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UNAVAILABLE">Unavailable</SelectItem>
                <SelectItem value="TENTATIVE">Tentative</SelectItem>
                <SelectItem value="PREFERRED">Preferred</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Start date *</Label>
              <Input type="date" {...form.register("startDate")} aria-invalid={!!form.formState.errors.startDate} />
              {form.formState.errors.startDate && (
                <p className="text-caption text-t-out">
                  {form.formState.errors.startDate.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>End date *</Label>
              <Input type="date" {...form.register("endDate")} aria-invalid={!!form.formState.errors.endDate} />
              {form.formState.errors.endDate && (
                <p className="text-caption text-t-out">
                  {form.formState.errors.endDate.message}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="isAllDay"
              checked={isAllDay}
              onCheckedChange={(v) => form.setValue("isAllDay", v === true)}
            />
            <Label htmlFor="isAllDay" className="cursor-pointer">
              All day
            </Label>
          </div>

          {!isAllDay && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Start time</Label>
                <Input type="time" {...form.register("startTime")} />
              </div>
              <div className="space-y-1.5">
                <Label>End time</Label>
                <Input type="time" {...form.register("endTime")} />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Reason</Label>
            <Input
              placeholder="e.g. Holiday, Another gig, Personal"
              {...form.register("reason")}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="line"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              Add block
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Add/Edit Time Entry Dialog ─────────────────────────────────────────────

/* eslint-disable @typescript-eslint/no-explicit-any */
function AddTimeEntryDialog({
  crewMemberId,
  assignments,
  open,
  onOpenChange,
  editingEntry,
  onSaved,
}: {
  crewMemberId: string;
  assignments: any[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingEntry?: any;
  onSaved: () => void;
}) {
  const isEditing = !!editingEntry;
  const timeWrites = useCrewTimeWrites();
  const [isGeneral, setIsGeneral] = useState(false);

  const form = useForm<CrewTimeEntryFormValues>({
    resolver: zodResolver(crewTimeEntrySchema),
    defaultValues: {
      assignmentId: "",
      crewMemberId,
      description: "",
      date: "",
      startTime: "",
      endTime: "",
      breakMinutes: "",
      notes: "",
    },
  });

  // Reset form when editing entry changes
  const resetKey = `${open}-${editingEntry?.id}`;
  const [prevKey, setPrevKey] = useState(resetKey);
  if (prevKey !== resetKey) {
    setPrevKey(resetKey);
    if (open && editingEntry) {
      const isGen = !editingEntry.assignmentId;
      setIsGeneral(isGen);
      form.reset({
        assignmentId: editingEntry.assignmentId || "",
        crewMemberId,
        description: editingEntry.description || "",
        date: editingEntry.date
          ? new Date(editingEntry.date).toISOString().split("T")[0]
          : "",
        startTime: editingEntry.startTime || "",
        endTime: editingEntry.endTime || "",
        breakMinutes: editingEntry.breakMinutes || "",
        notes: editingEntry.notes || "",
      });
    } else if (open) {
      setIsGeneral(false);
      form.reset({
        assignmentId: assignments.length === 1 ? assignments[0].id : "",
        crewMemberId,
        description: "",
        date: new Date().toISOString().split("T")[0],
        startTime: "",
        endTime: "",
        breakMinutes: "",
        notes: "",
      });
    }
  }

  const createMutation = useServerMutation({
    mutationFn: (data: CrewTimeEntryFormValues) => timeWrites.create(data),
    onSuccess: () => {
      toast.success("Time entry added");
      onSaved();
      onOpenChange(false);
      form.reset();
    },
    onError: (e) => toast.error(e.message),
  });

  const updateMutation = useServerMutation({
    mutationFn: (data: CrewTimeEntryFormValues) =>
      timeWrites.update(editingEntry?.id as string, data),
    onSuccess: () => {
      toast.success("Time entry updated");
      onSaved();
      onOpenChange(false);
      form.reset();
    },
    onError: (e) => toast.error(e.message),
  });

  const mutation = isEditing ? updateMutation : createMutation;

  // Active (non-cancelled/declined) assignments for the picker
  const activeAssignments = assignments.filter(
    (a: any) => !["CANCELLED", "DECLINED"].includes(a.status)
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? "Edit time entry" : "Log time"}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={form.handleSubmit((data) => {
            // Clear assignmentId if general shift
            if (isGeneral) data.assignmentId = "";
            mutation.mutate(data);
          })}
          className="space-y-4"
        >
          {/* Type toggle */}
          <div className="flex gap-2">
            <Button
              type="button"
              variant={!isGeneral ? "primary" : "line"}
              size="sm"
              className="flex-1"
              onClick={() => {
                setIsGeneral(false);
                form.setValue("description", "");
              }}
            >
              <Briefcase className="size-5" />
              Job
            </Button>
            <Button
              type="button"
              variant={isGeneral ? "primary" : "line"}
              size="sm"
              className="flex-1"
              onClick={() => {
                setIsGeneral(true);
                form.setValue("assignmentId", "");
              }}
            >
              <Clock className="size-5" />
              General
            </Button>
          </div>

          {!isGeneral ? (
            <div className="space-y-1.5">
              <Label>Assignment</Label>
              <Select
                value={form.watch("assignmentId") || ""}
                onValueChange={(v) =>
                  form.setValue("assignmentId", v || "")
                }
              >
                <SelectTrigger>
                  <SelectValue>
                    {(() => {
                      const selected = activeAssignments.find(
                        (a: any) => a.id === form.watch("assignmentId")
                      );
                      if (!selected) return "Select assignment";
                      return `${selected.project?.projectNumber} — ${selected.project?.name}${selected.crewRole?.name ? ` (${selected.crewRole.name})` : ""}`;
                    })()}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {activeAssignments.map((a: any) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.project?.projectNumber} — {a.project?.name}
                      {a.crewRole?.name ? ` (${a.crewRole.name})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                placeholder="e.g. Warehouse maintenance, Office admin..."
                {...form.register("description")}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Date</Label>
            <Input type="date" {...form.register("date")} aria-invalid={!!form.formState.errors.date} />
            {form.formState.errors.date && (
              <p className="text-caption text-t-out">
                {form.formState.errors.date.message}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Start time</Label>
              <Input type="time" {...form.register("startTime")} aria-invalid={!!form.formState.errors.startTime} />
              {form.formState.errors.startTime && (
                <p className="text-caption text-t-out">
                  {form.formState.errors.startTime.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>End time</Label>
              <Input type="time" {...form.register("endTime")} aria-invalid={!!form.formState.errors.endTime} />
              {form.formState.errors.endTime && (
                <p className="text-caption text-t-out">
                  {form.formState.errors.endTime.message}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Break (minutes)</Label>
            <Input
              type="number"
              min={0}
              placeholder="0"
              {...form.register("breakMinutes")}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea
              placeholder="Optional notes..."
              {...form.register("notes")}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="line"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={mutation.isPending}>
              {isEditing ? "Update" : "Log time"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
