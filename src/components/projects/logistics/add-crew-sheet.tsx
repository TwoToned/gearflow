"use client";

/**
 * Add crew (the redesign, 2026-12; grown from Pick crew): put people on a SERVICE of
 * this job or on the whole job, as Pending (offer later) or Confirmed (already booked),
 * including someone not in the crew list yet. Members are ranked preferred, available,
 * pencilled, booked, with the advisory clash badges; nothing blocks a double booking.
 *
 * ONE write, `createManyNative` (one transaction; a member already on that service, or
 * on the job for a whole-job call, is skipped and named), and its toast's Undo is the
 * server's exact `undoCreateManyNative`. Nobody is emailed: offers go out separately.
 * A new crew member is the People crew create (`crewWrites.createNative`) with its own
 * exact Undo, then picked.
 */
import * as React from "react";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";

import { PersonAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { useSheetAnnounce } from "@/components/people/sheets/use-sheet-announce";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useCrewWrites } from "@/hooks/use-crew-writes";
import { useIsMobile } from "@/hooks/use-mobile";
import { useSession } from "@/lib/auth-client";
import { announceListWrite, listWriteTitle } from "@/lib/list-write-toast";
import { crewPickRank, crewShort, dayKeyOf, dayLabel, filledOf, type LogisticsService } from "@/lib/logistics-model";
import { showError } from "@/lib/show-error";
import { cn } from "@/lib/utils";
import { crewMemberSchema } from "@/lib/validations/crew";
import { api } from "../../../../convex/_generated/api";
import { pickConflictBadge, type CrewConflictSummary } from "../service-dialogs";
import { refreshLogistics } from "./use-logistics-writes";

type Member = {
  id: string;
  firstName: string;
  lastName: string;
  image: string | null;
  defaultDayRate: number | null;
  defaultHourlyRate: number | null;
  crewRole: { id: string; name: string } | null;
} & CrewConflictSummary;

export type AddAs = "PENDING" | "CONFIRMED";
const WHOLE_JOB = "";

const nameOf = (m: { firstName: string; lastName: string }) => m.firstName + " " + m.lastName;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function rateOf(m: Member): string {
  if (m.defaultDayRate != null) return "$" + m.defaultDayRate + "/day";
  if (m.defaultHourlyRate != null) return "$" + m.defaultHourlyRate + "/hr";
  return "";
}

/** Members not already taken, role-filtered when asked, best pick first. */
export function rankMembers(all: Member[], taken: Set<string>, roleId: string | null): Member[] {
  const rank = (m: Member) => crewPickRank(pickConflictBadge(m)?.severity ?? null);
  return all
    .filter((m) => !taken.has(m.id) && (!roleId || m.crewRole?.id === roleId))
    .sort((a, b) => rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b)));
}

/** The createManyNative args for a pick: a service call takes the service's own dates server-side; a whole-job call takes none. */
export function addCrewArgs(p: { projectId: string; memberIds: string[]; serviceId: string | null; addAs: AddAs; roleId?: string | null }) {
  return {
    projectId: p.projectId,
    items: p.memberIds.map((crewMemberId) => ({ id: createId(), crewMemberId, ...(p.roleId ? { crewRoleId: p.roleId } : {}) })),
    ...(p.serviceId ? { serviceId: p.serviceId } : {}),
    status: p.addAs,
  };
}

function useAddCrew(orgId: string | undefined, projectId: string) {
  const { data: session } = useSession();
  const actor = () => ({ userId: session?.user.id ?? "", userName: session?.user.name ?? "" });
  const createMany = useMutation(api.crewAssignmentsWrites.createManyNative);
  const undoCreateMany = useMutation(api.crewAssignmentsWrites.undoCreateManyNative);
  const [saving, setSaving] = React.useState(false);

  async function add(memberIds: string[], to: { serviceId: string | null; title: string }, addAs: AddAs, names: (id: string) => string): Promise<boolean> {
    if (!orgId) return false;
    setSaving(true);
    try {
      const auditId = createId();
      const res = await createMany({ orgId, ...addCrewArgs({ projectId, memberIds, serviceId: to.serviceId, addAs }), now: Date.now(), actor: actor(), auditId });
      refreshLogistics(projectId);
      const n = res.created.length;
      announceListWrite({
        title: listWriteTitle(`Added ${plural(n, "person")} to ${to.title} as ${addAs === "CONFIRMED" ? "Confirmed" : "Pending"}`, res.skipped.map((s) => ({ name: names(s.crewMemberId), why: s.reason }))),
        undoneTitle: `Undone · ${plural(n, "call")} removed`,
        performUndo: n > 0
          ? async () => {
              const r = await undoCreateMany({ orgId, forwardAuditId: auditId, now: Date.now(), actor: actor() });
              refreshLogistics(projectId);
              return r.kept.length > 0 ? `${plural(r.removed, "call")} removed · ${r.kept.length} stayed (${r.reasons.join(", ")})` : undefined;
            }
          : undefined,
      });
      return true;
    } catch (e) {
      showError(e, { fallbackTitle: "Could not add crew" });
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { add, saving };
}

function useMembers(orgId: string | undefined, projectId: string, service: LogisticsService | null) {
  const start = service?.date ? new Date(service.date).getTime() : undefined;
  const end = service?.endDate ? new Date(service.endDate).getTime() : start;
  return useAuthedQuery(
    api.crewAssignments.membersForAssignment,
    orgId ? { projectId, orgId, rangeStartMs: start, rangeEndMs: end, ...(service ? { excludeServiceId: service.id } : {}) } : "skip",
  ) as Member[] | undefined;
}

function MemberRow({ m, checked, onToggle }: { m: Member; checked: boolean; onToggle: () => void }) {
  const badge = pickConflictBadge(m);
  return (
    <li className="flex min-h-14 items-center gap-3 border-t border-line px-1">
      <Checkbox aria-label={"Pick " + nameOf(m)} checked={checked} onCheckedChange={onToggle} />
      <PersonAvatar name={nameOf(m)} src={m.image ?? undefined} className="size-8" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui-text font-medium text-ink">{nameOf(m)}</div>
        <div className="truncate text-caption text-muted">{[m.crewRole?.name, rateOf(m)].filter(Boolean).join(" · ")}</div>
      </div>
      {badge ? (
        <StatusIndicator category="conflictSeverity" value={badge.severity} label={badge.label} variant="pill" />
      ) : (
        <span className="whitespace-nowrap text-caption text-muted">Available</span>
      )}
    </li>
  );
}

function ToField({ services, value, onChange }: { services: LogisticsService[]; value: string; onChange: (v: string) => void }) {
  const label = (s: LogisticsService) => `${s.title} · ${dayLabel(dayKeyOf(s.date))}`;
  const current = services.find((s) => s.id === value);
  return (
    <label className="grid gap-1 text-caption text-muted">
      To
      <Select value={value || "__job"} onValueChange={(v) => onChange(v === "__job" ? WHOLE_JOB : v)}>
        <SelectTrigger aria-label="Add to">
          <SelectValue>{current ? label(current) : "The whole job, no service"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {services.map((s) => (
            <SelectItem key={s.id} value={s.id}>{label(s)}</SelectItem>
          ))}
          <SelectItem value="__job">The whole job, no service</SelectItem>
        </SelectContent>
      </Select>
    </label>
  );
}

function AddAsField({ value, onChange }: { value: AddAs; onChange: (v: AddAs) => void }) {
  const opts: { key: AddAs; label: string }[] = [
    { key: "PENDING", label: "Pending — offer later" },
    { key: "CONFIRMED", label: "Confirmed — already booked" },
  ];
  return (
    <div role="group" aria-label="Add as" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-ui-text">
      <span className="text-caption text-muted">Add as</span>
      {opts.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={value === o.key ? "font-medium text-ink underline decoration-red decoration-2 underline-offset-4" : "text-muted hover:text-ink"}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** `+ New crew member`: first, last, phone, email; the People crew create with its own exact Undo, then picked. */
function NewMemberForm({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const crew = useCrewWrites();
  const announce = useSheetAnnounce("crew");
  const [f, setF] = React.useState({ firstName: "", lastName: "", phone: "", email: "" });
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((v) => ({ ...v, [k]: e.target.value }));

  async function save() {
    const parsed = crewMemberSchema.safeParse(f);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the fields");
    setSaving(true);
    try {
      const saved = await crew.create(parsed.data);
      announce.created("crew member", nameOf(f), saved);
      onCreated(saved.id);
    } catch (e) {
      showError(e, { fallbackTitle: "Could not create the crew member" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-2 rounded-[var(--r)] border border-line p-3" aria-label="New crew member">
      <div className="grid grid-cols-2 gap-2">
        <Input aria-label="First name" placeholder="First name" value={f.firstName} onChange={set("firstName")} />
        <Input aria-label="Last name" placeholder="Last name" value={f.lastName} onChange={set("lastName")} />
        <Input aria-label="Phone" placeholder="Phone" value={f.phone} onChange={set("phone")} />
        <Input aria-label="Email" placeholder="Email" type="email" value={f.email} onChange={set("email")} />
      </div>
      {error && <p className="text-caption text-t-out">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="line" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>Create and pick</Button>
      </div>
    </div>
  );
}

/** The sheet's sub-title: where the crew go, and how many are still needed there. */
function addCrewSubtitle(service: LogisticsService | null): string {
  if (!service) return "On the job, not tied to a service";
  const needed = crewShort(service);
  return service.title + " · " + dayLabel(dayKeyOf(service.date)) + (needed > 0 ? " · " + needed + " needed" : "");
}

/** The role filter word, `+ New crew member` and `Request availability instead`. */
function PickTools({
  roleName, roleOnly, onRoleOnly, creating, onCreate, onRequestAvailability,
}: {
  roleName: string | null;
  roleOnly: boolean;
  onRoleOnly: () => void;
  creating: boolean;
  onCreate: () => void;
  onRequestAvailability: () => void;
}) {
  return (
    <div className="flex items-center gap-3 text-ui-text">
      {roleName && (
        <button
          type="button"
          aria-pressed={roleOnly}
          onClick={onRoleOnly}
          className={roleOnly ? "font-medium text-ink underline decoration-red decoration-2 underline-offset-4" : "text-muted"}
        >
          {"Role: " + roleName}
        </button>
      )}
      <button type="button" onClick={onCreate} className={cn("text-link hover:underline", creating && "hidden")}>
        + New crew member
      </button>
      <button type="button" onClick={onRequestAvailability} className="ml-auto text-link hover:underline">
        Request availability instead
      </button>
    </div>
  );
}

/** The ranked roster, with its loading and empty words. */
function MemberList({
  loading, list, picked, onToggle,
}: { loading: boolean; list: ReturnType<typeof rankMembers>; picked: Set<string>; onToggle: (id: string) => void }) {
  return (
    <ul className="-mx-1 min-h-0 flex-1 overflow-y-auto">
      {loading && <li className="p-3 text-muted">Loading crew…</li>}
      {!loading && list.length === 0 && <li className="p-3 text-muted">No crew to add. Try all roles, or add a new crew member.</li>}
      {list.map((m) => (
        <MemberRow key={m.id} m={m} checked={picked.has(m.id)} onToggle={() => onToggle(m.id)} />
      ))}
    </ul>
  );
}

/** The ranked roster for where the crew go: people already on that service are left out. */
function rosterFor(service: LogisticsService | null, members: Member[] | undefined, roleOnly: boolean) {
  const taken = new Set(service ? filledOf(service).map((a) => a.crewMember.id) : []);
  const roleId = roleOnly ? (service?.crewRole?.id ?? null) : null;
  return rankMembers(members ?? [], taken, roleId);
}

const toggled = (set: Set<string>, id: string): Set<string> => {
  const n = new Set(set);
  if (!n.delete(id)) n.add(id);
  return n;
};

const memberName = (members: Member[] | undefined, id: string): string => {
  const m = members?.find((x) => x.id === id);
  return m ? nameOf(m) : "someone";
};

const targetOf = (service: LogisticsService | null) => ({ serviceId: service?.id ?? null, title: service ? service.title : "the job" });

function AddButton({ count, saving, onClick }: { count: number; saving: boolean; onClick: () => void }) {
  return (
    <Button onClick={onClick} disabled={count === 0 || saving}>
      {count ? "Add " + count : "Add"}
    </Button>
  );
}

function AddCrewBody({
  orgId, projectId, services, initialServiceId, onDone, onRequestAvailability,
}: {
  orgId: string | undefined;
  projectId: string;
  services: LogisticsService[];
  initialServiceId: string | null;
  onDone: () => void;
  onRequestAvailability: () => void;
}) {
  const [to, setTo] = React.useState<string>(initialServiceId ?? WHOLE_JOB);
  const [addAs, setAddAs] = React.useState<AddAs>("PENDING");
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [roleOnly, setRoleOnly] = React.useState(true);
  const [creating, setCreating] = React.useState(false);
  const service = services.find((s) => s.id === to) ?? null;
  const members = useMembers(orgId, projectId, service);
  const { add, saving } = useAddCrew(orgId, projectId);

  const list = rosterFor(service, members, roleOnly);
  const toggle = (id: string) => setPicked((p) => toggled(p, id));

  async function save() {
    const ok = await add([...picked], targetOf(service), addAs, (id) => memberName(members, id));
    if (ok) onDone();
  }

  return (
    <>
      <SheetHeader>
        <SheetTitle>Add crew</SheetTitle>
        <SheetDescription>{addCrewSubtitle(service)}</SheetDescription>
      </SheetHeader>
      <div className="grid gap-3 px-1">
        <ToField services={services} value={to} onChange={(v) => { setTo(v); setRoleOnly(true); }} />
        <AddAsField value={addAs} onChange={setAddAs} />
        <PickTools
          roleName={service?.crewRole?.name ?? null}
          roleOnly={roleOnly}
          onRoleOnly={() => setRoleOnly((v) => !v)}
          creating={creating}
          onCreate={() => setCreating(true)}
          onRequestAvailability={onRequestAvailability}
        />
        {creating && (
          <NewMemberForm
            onCancel={() => setCreating(false)}
            onCreated={(id) => { setCreating(false); setRoleOnly(false); setPicked((p) => new Set(p).add(id)); }}
          />
        )}
      </div>
      <MemberList loading={members === undefined} list={list} picked={picked} onToggle={toggle} />
      <SheetFooter>
        <Button variant="line" onClick={onDone}>Cancel</Button>
        <AddButton count={picked.size} saving={saving} onClick={() => void save()} />
      </SheetFooter>
    </>
  );
}

export function AddCrewSheet({
  open, onOpenChange, orgId, projectId, services, initialServiceId, onRequestAvailability,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string | undefined;
  projectId: string;
  services: LogisticsService[];
  /** The service it opened from (`+ Add crew` under a row); null = the whole job. */
  initialServiceId: string | null;
  onRequestAvailability: () => void;
}) {
  const isMobile = useIsMobile();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? "bottom" : "right"} className="flex flex-col overflow-hidden sm:max-w-md">
        {open && (
          <AddCrewBody
            key={initialServiceId ?? "job"}
            orgId={orgId}
            projectId={projectId}
            services={services.filter((s) => s.status !== "CANCELLED")}
            initialServiceId={initialServiceId}
            onDone={() => onOpenChange(false)}
            onRequestAvailability={onRequestAvailability}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
