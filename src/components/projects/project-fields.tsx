"use client";

import { useEffect, useRef, useState } from "react";
import type { Path, UseFormReturn } from "react-hook-form";
import { Controller } from "react-hook-form";
import { X, Truck, ChevronDown } from "lucide-react";
import { cn, focusRing } from "@/lib/utils";
import { useFormatters } from "@/components/providers/format-provider";
import {
  RangeCalendar, DURATION_PRESETS, presetRange, rangeLengthLabel, type DateRange,
} from "@/components/ui/range-calendar";
import { useServerQuery } from "@/hooks/use-server-query";
import type { ProjectFormValues } from "@/lib/validations/project";
import { peekNextProjectNumber } from "@/server/projects";
import { useClientSearch, useClient, useClientContacts } from "@/hooks/use-clients";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useLocations } from "@/hooks/use-locations";
import { useOrgTags } from "@/hooks/use-org-tags";
import { getOrgMembers } from "@/server/org-members";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LockedField } from "@/components/ui/locked-field";
import { Textarea } from "@/components/ui/textarea";
import { useProjectPricingLock } from "@/hooks/use-project-lock";
import { resolveLockCopy, scrollToLockStrip } from "@/lib/lock-copy";
import { ComboboxPicker } from "@/components/ui/combobox-picker";
import { TagInput } from "@/components/ui/tag-input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { InlineNewClient, InlineNewLocation } from "./inline-create";
import { DEFAULT_JOB_TYPE, defaultJobTypeKey, jobTypeOptions, type JobType } from "@/lib/project-type-labels";
import { useJobTypes } from "@/hooks/use-job-types";
import { useIsMobile } from "@/hooks/use-mobile";
import { fromDateStr, normalizeDate, shiftWindowWithRental, toDateStr } from "@/lib/project-form-dates";

/**
 * `ProjectFields` — THE job field list (UX Phase 9, spec 7c.6), in
 * `projectSchema`'s order, rendered by the wizard's steps now and by the edit
 * sheet next. `status` is deliberately not a field: it moves only through the
 * header stepper, which runs the accepted-quote, blocking-discussion and
 * confirm-impact checks the old Select skipped.
 *
 * Sections let a caller place the same fields: the wizard shows `job`+`money`,
 * then `schedule`, then `where` as its steps; the sheet shows all four.
 */

/**
 * The project detail shape the form needs when editing. Loosely typed (all
 * optional, dates as `unknown`) so the page can pass its `useProjectDetail`
 * composite straight through — `projectFormDefaults` normalises everything to the
 * form's `yyyy-MM-dd` / `HH:mm` string shape.
 */
export interface EditableProject {
  id: string;
  projectNumber?: string | null;
  name?: string | null;
  clientId?: string | null;
  clientContactId?: string | null;
  status?: ProjectFormValues["status"] | null;
  type?: ProjectFormValues["type"] | null;
  description?: string | null;
  locationId?: string | null;
  siteContactName?: string | null;
  siteContactPhone?: string | null;
  siteContactEmail?: string | null;
  accessNote?: string | null;
  loadInDate?: unknown;
  loadInTime?: string | null;
  eventStartDate?: unknown;
  eventStartTime?: string | null;
  eventEndDate?: unknown;
  eventEndTime?: string | null;
  loadOutDate?: unknown;
  loadOutTime?: string | null;
  /** WS2 (#941) — the gear-committed window; blank means "same as rental". */
  projectStartDate?: unknown;
  projectStartTime?: string | null;
  projectEndDate?: unknown;
  projectEndTime?: string | null;
  rentalStartDate?: unknown;
  rentalEndDate?: unknown;
  crewNotes?: string | null;
  internalNotes?: string | null;
  clientNotes?: string | null;
  discountPercent?: number | string | null;
  tags?: string[] | null;
  isTemplate?: boolean;
  projectManagers?: { user: { id: string } }[];
}

/** The form's starting values: a stored project, or blank. */
export function projectFormDefaults(project?: EditableProject): ProjectFormValues {
  if (!project) {
    return {
      projectNumber: "", name: "", clientId: "", clientContactId: "", status: "ENQUIRY", type: "OTHER",
      description: "", locationId: "", siteContactName: "", siteContactPhone: "", siteContactEmail: "", accessNote: "",
      loadInDate: undefined, loadInTime: "", eventStartDate: undefined, eventStartTime: "",
      eventEndDate: undefined, eventEndTime: "", loadOutDate: undefined, loadOutTime: "",
      projectStartDate: undefined, projectStartTime: "", projectEndDate: undefined, projectEndTime: "",
      rentalStartDate: undefined, rentalEndDate: undefined,
      crewNotes: "", internalNotes: "", clientNotes: "", tags: [],
    };
  }
  return storedProjectDefaults(project);
}

const text = (v?: string | null) => v ?? "";

function storedProjectDefaults(p: EditableProject): ProjectFormValues {
  return {
    projectNumber: text(p.projectNumber), name: text(p.name), clientId: text(p.clientId),
    clientContactId: text(p.clientContactId),
    status: p.status ?? "ENQUIRY", type: p.type ?? "OTHER",
    description: text(p.description), locationId: text(p.locationId),
    siteContactName: text(p.siteContactName), siteContactPhone: text(p.siteContactPhone),
    siteContactEmail: text(p.siteContactEmail), accessNote: text(p.accessNote),
    // loadIn/loadOut/eventStart/eventEnd are DEPRECATED — read for a pre-WS2
    // project (so an old value isn't silently dropped) but never written by the UI;
    // project*/rental* are the two windows now.
    loadInDate: normalizeDate(p.loadInDate), loadInTime: text(p.loadInTime),
    eventStartDate: normalizeDate(p.eventStartDate), eventStartTime: text(p.eventStartTime),
    eventEndDate: normalizeDate(p.eventEndDate), eventEndTime: text(p.eventEndTime),
    loadOutDate: normalizeDate(p.loadOutDate), loadOutTime: text(p.loadOutTime),
    projectStartDate: normalizeDate(p.projectStartDate), projectStartTime: text(p.projectStartTime),
    projectEndDate: normalizeDate(p.projectEndDate), projectEndTime: text(p.projectEndTime),
    rentalStartDate: normalizeDate(p.rentalStartDate), rentalEndDate: normalizeDate(p.rentalEndDate),
    crewNotes: text(p.crewNotes), internalNotes: text(p.internalNotes), clientNotes: text(p.clientNotes),
    discountPercent: p.discountPercent != null ? Number(p.discountPercent) : undefined,
    tags: p.tags ?? [],
  };
}

const managerIdsOf = (p?: EditableProject) => (p?.projectManagers ?? []).map((pm) => pm.user.id);

export type ProjectFieldsSection = "job" | "schedule" | "detail" | "where" | "money";

/** Everything the fields read (pickers' data, the discount lock, the manager set). */
export function useProjectFieldsState({
  form, project, orgId, isTemplate, prefillCode,
}: {
  form: UseFormReturn<ProjectFormValues>;
  project?: EditableProject;
  orgId: string | undefined;
  isTemplate: boolean;
  /** The wizard turns this off: its draft allocates the number in the create
   *  mutation (counter reserved atomically), so the field must stay blank until then. */
  prefillCode?: boolean;
}) {
  const isEditing = !!project;
  const initialManagerIds = managerIdsOf(project);
  const [managerIds, setManagerIds] = useState<string[]>(initialManagerIds);

  // #1230 — `discountPercent` is a LOCKED_PROJECT_FIELDS entry. Skipped on create.
  const lockStatus = useProjectPricingLock(isEditing ? project.id : undefined, orgId);
  const discountLocked = isEditing && lockStatus.pricingLocked;
  const discountLockReason = resolveLockCopy(lockStatus).oneLiner;

  const { data: nextProjectNumber } = useServerQuery({
    queryKey: ["project-number-next", orgId],
    queryFn: () => peekNextProjectNumber(),
    enabled: !isTemplate && !isEditing && !!orgId,
  });

  const { setClientQuery, clients, clientOptions, locationOptions, orgTags, memberOptions, membersError } = usePickerData(orgId);

  const clientId = form.watch("clientId");
  // Resolve the selected client directly (it may not be in the current search page) —
  // used for the display label AND the discount-default prefill.
  const selectedClient = useClient(clientId || undefined);
  const discountTouchedRef = useDiscountPrefill(form, clientId, selectedClient, project?.clientId);
  const { clientContacts, contactOptions } = useClientContactState(form, clientId, orgId, project?.clientId);
  useProjectCodePrefill(form, nextProjectNumber, prefillCode);
  const jobTypes = useJobTypes(orgId);
  useNewJobTypeDefault(form, jobTypes, isEditing);

  return {
    isEditing, isTemplate, initialManagerIds, managerIds, setManagerIds,
    discountLocked, discountLockReason, markDiscountTouched: () => { discountTouchedRef.current = true; },
    nextProjectNumber, setClientQuery, clients, clientOptions, locationOptions, orgTags,
    memberOptions, membersError, selectedClient, selectedClientName: selectedClient?.name,
    clientContacts, contactOptions, jobTypes,
  };
}

type FormApi = UseFormReturn<ProjectFormValues>;

/** The pickers' option lists: clients (bounded indexed search), locations, tags, org members. */
function usePickerData(orgId: string | undefined) {
  const [clientQuery, setClientQuery] = useState("");
  const debouncedClientQuery = useDebouncedValue(clientQuery, 200);
  const clients = useClientSearch(orgId, debouncedClientQuery);
  const clientOptions = (clients ?? []).map((c) => ({ value: c.id, label: c.name, description: c.contactName || undefined }));
  const rawLocations = useLocations(orgId) ?? [];
  const locNameById = new Map(rawLocations.map((l) => [l.id, l.name]));
  const locationOptions = rawLocations.map((l) => ({ value: l.id, label: l.parentId ? `${locNameById.get(l.parentId) ?? ""} → ${l.name}` : l.name, description: l.address || undefined }));
  const orgTags = useOrgTags(orgId);
  const { data: membersData, error: membersError } = useServerQuery({ queryKey: ["org-members", orgId], queryFn: () => getOrgMembers({ pageSize: 200 }) });
  const memberOptions = (membersData?.members || []).map((m) => ({ value: m.user.id, label: m.user.name || m.user.email, description: m.user.name ? m.user.email : undefined }));
  return { setClientQuery, clients, clientOptions, locationOptions, orgTags, memberOptions, membersError };
}

/**
 * QW-4 (#953): prefill Discount from the selected client's `defaultDiscount` — a
 * UX convenience only; the server-authoritative snapshot happens in
 * `projectWrites.createNative` (R-9.3). Re-prefills each time the client changes,
 * but ONLY while the user hasn't touched the field (an explicit 0 counts as
 * touched). Never fires on the initial load of an existing project. Returns the
 * "touched" ref the Discount input sets.
 */
function useDiscountPrefill(
  form: FormApi,
  clientId: string | undefined,
  selectedClient: { id: string; defaultDiscount?: number | null } | null | undefined,
  initialClientId: string | null | undefined,
) {
  const touchedRef = useRef(false);
  const prefilledFor = useRef(initialClientId ?? "");
  useEffect(() => {
    const current = clientId || "";
    if (!current || touchedRef.current || prefilledFor.current === current) return;
    if (selectedClient?.id !== current) return; // still loading / stale
    prefilledFor.current = current;
    form.setValue(
      "discountPercent",
      selectedClient.defaultDiscount != null ? Number(selectedClient.defaultDiscount) : undefined,
      { shouldDirty: false },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, selectedClient]);
  return touchedRef;
}

/**
 * Per-project contact picker (WS9 #948). A contact belongs to ONE client, so
 * changing the client clears it (the server enforces this too; this is UX).
 */
function useClientContactState(form: FormApi, clientId: string | undefined, orgId: string | undefined, initialClientId: string | null | undefined) {
  const clientContacts = useClientContacts(clientId || undefined, orgId);
  const contactOptions = (clientContacts ?? []).map((c) => ({
    value: c.id,
    label: c.name || c.email || c.phone || "Unnamed contact",
    description: c.isPrimary ? "Primary" : undefined,
  }));
  const prevClientIdRef = useRef(initialClientId ?? "");
  useEffect(() => {
    const current = clientId || "";
    if (current !== prevClientIdRef.current) {
      prevClientIdRef.current = current;
      form.setValue("clientContactId", "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);
  return { clientContacts, contactOptions };
}

/** Pre-fill the project code from the org's next sequence so the (required)
 *  field is populated by default — the user accepts it or types their own. */
function useProjectCodePrefill(form: FormApi, nextProjectNumber: string | null | undefined, enabled?: boolean) {
  useEffect(() => {
    if (enabled !== false && nextProjectNumber && !form.getValues("projectNumber")) {
      form.setValue("projectNumber", nextProjectNumber);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextProjectNumber]);
}

/**
 * A NEW job starts on `Other`; when the org removed it (Settings → Job types), on the first type still in the
 * list instead, so the create is never refused for a type nobody chose. An edit keeps the job's own type.
 */
function useNewJobTypeDefault(form: FormApi, types: readonly JobType[] | undefined, isEditing: boolean) {
  const value = form.watch("type");
  useEffect(() => {
    if (isEditing || !types || value !== DEFAULT_JOB_TYPE) return;
    if (types.some((t) => t.key === value && !t.archived)) return;
    const next = defaultJobTypeKey(types);
    if (next) form.setValue("type", next, { shouldDirty: false });
  }, [form, types, value, isEditing]);
}

/** The wizard's availability extras around the rental calendar: dots, the line under it, and the visible month. */
interface ScheduleExtras {
  busyDays?: ReadonlyMap<string, string>;
  footer?: React.ReactNode;
  onMonthChange?: (month: Date) => void;
}

type ProjectFieldsState = ReturnType<typeof useProjectFieldsState>;

export function ProjectFields({
  form, state, sections, schedule,
}: {
  form: UseFormReturn<ProjectFormValues>;
  state: ProjectFieldsState;
  sections: ProjectFieldsSection[];
  /** The wizard's availability extras under the rental calendar. */
  schedule?: ScheduleExtras;
}) {
  const has = (s: ProjectFieldsSection) => sections.includes(s);
  return (
    <>
      {has("job") && <JobFields form={form} state={state} />}
      {has("schedule") && <ScheduleFields form={form} extras={schedule} />}
      {has("job") && <TypeManagerFields form={form} state={state} />}
      {has("detail") && <DetailFields form={form} />}
      {has("where") && <WhereFields form={form} state={state} />}
      {has("money") && <MoneyFields form={form} state={state} />}
    </>
  );
}

function JobFields({ form, state }: { form: UseFormReturn<ProjectFormValues>; state: ProjectFieldsState }) {
  const [quickClient, setQuickClient] = useState(false);
  const clientId = form.watch("clientId");
  // Focus the name only where it starts empty (a new job) and never on a phone, where focusing raises the keyboard
  // over the form before it has been read. The edit sheet used to land in the name with the keyboard up.
  const isMobile = useIsMobile();
  const focusName = !isMobile && !form.getValues("name");
  return (
    <div className="space-y-5">
      {/* Prototype §7c fieldsHtml: Name · code, Client · Contact, dates, Type · Managers, Tags. */}
      <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)]">
        <div data-tour-anchor="tour-project-name">
          <Field label="Name" required error={form.formState.errors.name?.message}>
            <Input {...form.register("name")} placeholder="e.g. Summer Festival 2026" autoFocus={focusName} />
          </Field>
        </div>
        {!state.isTemplate && (
          <Field label="Job code" required hint="Pre-filled from your next sequence." error={form.formState.errors.projectNumber?.message}>
            <Input {...form.register("projectNumber")} placeholder={state.nextProjectNumber ? `Auto: ${state.nextProjectNumber}` : "e.g. PROJ-2026-0001"} className="font-mono" />
          </Field>
        )}
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Field label="Client">
            <Controller control={form.control} name="clientId" render={({ field }) => (
              <ComboboxPicker value={field.value || ""} onChange={field.onChange} options={state.clientOptions}
                onSearchChange={state.setClientQuery} loading={state.clients === undefined} selectedLabel={state.selectedClientName}
                placeholder="Select client…" searchPlaceholder="Search clients…" allowClear
                onCreateNew={() => setQuickClient(true)} createNewLabel="New client" emptyMessage="No clients found." />
            )} />
          </Field>
          {/* Inline under the field (prototype newClientHtml), not a dialog: same People create write + exact Undo. */}
          {quickClient && (
            <InlineNewClient
              onCancel={() => setQuickClient(false)}
              onCreated={(id) => { form.setValue("clientId", id, { shouldDirty: true }); setQuickClient(false); }}
              onUndone={(id) => { if (form.getValues("clientId") === id) form.setValue("clientId", "", { shouldDirty: true }); }}
            />
          )}
        </div>
        {clientId && (
          <Field label="Contact" hint="Who this job's documents address.">
            <Controller control={form.control} name="clientContactId" render={({ field }) => (
              <ComboboxPicker value={field.value || ""} onChange={field.onChange} options={state.contactOptions}
                loading={state.clientContacts === undefined} placeholder="Primary contact (default)" searchPlaceholder="Search contacts…"
                allowClear emptyMessage="This client has no contacts yet." />
            )} />
          </Field>
        )}
      </div>
    </div>
  );
}

/** Type · Job manager(s), then Tags: the rows under the dates (prototype §7c). */
function TypeManagerFields({ form, state }: { form: UseFormReturn<ProjectFormValues>; state: ProjectFieldsState }) {
  const typeValue = form.watch("type");
  // The types still in the list, plus the job's own type if it was removed since (an edit never changes it silently).
  const typeOptions = jobTypeOptions(state.jobTypes ?? [], form.formState.defaultValues?.type);
  const typeName = typeOptions.find((t) => t.value === typeValue)?.label;
  const { managerIds, setManagerIds, memberOptions } = state;
  return (
    <div className="mt-5 space-y-5">
      <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Type">
        <Controller control={form.control} name="type" render={({ field }) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger><SelectValue>{typeName ?? "Choose a type"}</SelectValue></SelectTrigger>
            <SelectContent>{typeOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        )} />
      </Field>
      <Field label="Job manager(s)" error={state.membersError ? "Couldn't load org members — you may not have permission to view them." : undefined}>
        <ComboboxPicker value="" onChange={(id) => { if (id && !managerIds.includes(id)) setManagerIds((p) => [...p, id]); }}
          options={memberOptions.filter((m) => !managerIds.includes(m.value))} placeholder="Add manager…" searchPlaceholder="Search members…" emptyMessage="No members found." />
        {managerIds.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-2">
            {managerIds.map((id) => {
              const m = memberOptions.find((x) => x.value === id);
              return (
                <span key={id} className="inline-flex items-center gap-1 rounded-full bg-paper-2 px-2 py-0.5 text-[12px] text-ink-2">
                  {m?.label ?? id}
                  <button type="button" aria-label="Remove manager" onClick={() => setManagerIds((p) => p.filter((x) => x !== id))} className={cn("rounded-full text-muted transition-colors hover:text-ink", focusRing)}><X className="h-3 w-3" /></button>
                </span>
              );
            })}
          </div>
        )}
      </Field>
      </div>
      <Field label="Tags">
        <Controller name="tags" control={form.control} render={({ field }) => (
          <TagInput value={field.value ?? []} onChange={field.onChange} suggestions={state.orgTags} placeholder="Add tags…" />
        )} />
      </Field>
    </div>
  );
}

/** Description: behind `Site, description and discount ▾` in the wizard, plain in the edit sheet (prototype §7c). */
function DetailFields({ form }: { form: UseFormReturn<ProjectFormValues> }) {
  return (
    <Field label="Description">
      <Textarea {...form.register("description")} placeholder="Brief description of the job" rows={2} />
    </Field>
  );
}

function MoneyFields({ form, state }: { form: UseFormReturn<ProjectFormValues>; state: ProjectFieldsState }) {
  return (
    <div className="mt-5 space-y-5">
      <Field
        label="Discount (%)"
        hint={
          state.selectedClient?.defaultDiscount != null
            ? "From client default — edit anytime. Won't retroactively change if you switch clients again after saving."
            : undefined
        }
      >
        <LockedField
          locked={state.discountLocked}
          reason={state.discountLockReason}
          exitLabel="Unlock financials"
          onExit={scrollToLockStrip}
        >
          <Input
            type="number" step="0.01" min="0" max="100" placeholder="0"
            {...form.register("discountPercent", { onChange: state.markDiscountTouched })}
          />
        </LockedField>
      </Field>
    </div>
  );
}

function WhereFields({ form, state }: { form: UseFormReturn<ProjectFormValues>; state: ProjectFieldsState }) {
  const [quickLocation, setQuickLocation] = useState(false);
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Location">
          <Controller control={form.control} name="locationId" render={({ field }) => (
            <ComboboxPicker value={field.value || ""} onChange={field.onChange} options={state.locationOptions}
              placeholder="Select location…" searchPlaceholder="Search locations…" allowClear
              onCreateNew={() => setQuickLocation(true)} createNewLabel="New location" emptyMessage="No locations found." />
          )} />
        </Field>
        {/* Inline under the field (prototype newLocHtml), not a dialog: the Locations create write + its exact Undo. */}
        {quickLocation && (
          <InlineNewLocation
            onCancel={() => setQuickLocation(false)}
            onCreated={(id) => { form.setValue("locationId", id, { shouldDirty: true }); setQuickLocation(false); }}
            onUndone={(id) => { if (form.getValues("locationId") === id) form.setValue("locationId", "", { shouldDirty: true }); }}
          />
        )}
      </div>
      <div className="sm:col-span-2">
        <Field label="Access note" error={form.formState.errors.accessNote?.message}>
          <Input {...form.register("accessNote")} maxLength={500} placeholder="Dock 3 · load-in via Clarence St · lift key from security" />
        </Field>
      </div>
      <Field label="Contact name"><Input {...form.register("siteContactName")} placeholder="Contact person on site" /></Field>
      <Field label="Contact phone"><Input {...form.register("siteContactPhone")} placeholder="+61 400 000 000" /></Field>
      <div className="sm:col-span-2">
        <Field label="Contact email" error={form.formState.errors.siteContactEmail?.message}>
          <Input type="email" {...form.register("siteContactEmail")} placeholder="contact@example.com" />
        </Field>
      </div>
    </div>
  );
}

// ─── Schedule fields ───────────────────────────────────────────

/**
 * Two windows (WS2 #941, locked decision): RENTAL (chargeable — what's invoiced)
 * and PROJECT (gear committed — availability/conflicts read this one). Rental is
 * the spine — pick it with a preset or the range calendar. Project defaults to
 * "same as rental" (ghost text, ungenerated — R-3.1) until the user explicitly
 * diverges it. D25: moving the rental dates carries a SET project window by the
 * same offset. Soft (non-blocking) hints flag a window that doesn't contain the
 * rental window.
 */
/** Set the rental range; D25: a SET project window moves by the same offset. */
function applyRentalRange(form: UseFormReturn<ProjectFormValues>, r: DateRange) {
  const cur = form.getValues();
  const winStart = normalizeDate(cur.projectStartDate);
  const winEnd = normalizeDate(cur.projectEndDate);
  const shifted = shiftWindowWithRental(
    { rentalStartDate: normalizeDate(cur.rentalStartDate), rentalEndDate: normalizeDate(cur.rentalEndDate) },
    { rentalStartDate: toDateStr(r.start), rentalEndDate: toDateStr(r.end), projectStartDate: winStart, projectEndDate: winEnd },
  );
  const opts = { shouldDirty: true };
  form.setValue("rentalStartDate", toDateStr(r.start), opts);
  form.setValue("rentalEndDate", toDateStr(r.end), opts);
  if (shifted.projectStartDate !== winStart) form.setValue("projectStartDate", shifted.projectStartDate ?? "", opts);
  if (shifted.projectEndDate !== winEnd) form.setValue("projectEndDate", shifted.projectEndDate ?? "", opts);
}

function PresetChips({ range, onPick }: { range: DateRange; onPick: (r: DateRange) => void }) {
  const lenLabel = rangeLengthLabel(range);
  return (
    <div className="flex flex-wrap gap-2">
      {DURATION_PRESETS.map((p) => {
        const active = lenLabel === (p.days === 0 ? "1 day" : `${p.days + 1} days`);
        return (
          <button
            key={p.label}
            type="button"
            onClick={() => onPick(presetRange(p, range.start))}
            className={cn(
              "rounded-full border-2 px-3 py-1 text-table-cell font-medium transition-colors",
              focusRing,
              active ? "border-red bg-red-soft text-ink" : "border-line text-ink-2 hover:border-red/50 hover:text-ink",
            )}
          >
            {p.label}
          </button>
        );
      })}
      {range.start && (
        <button
          type="button"
          onClick={() => onPick({ start: undefined, end: undefined })}
          className={cn("rounded-full px-3 py-1 text-table-cell font-medium text-muted transition-colors hover:text-t-out", focusRing)}
        >
          Clear
        </button>
      )}
    </div>
  );
}

function rangeSummary(r: DateRange, empty: string, fmt: (d: Date) => string): string {
  if (!r.start) return empty;
  const from = fmt(r.start);
  return r.end ? `${from} → ${fmt(r.end)}` : `${from} — pick an end date`;
}

/** Soft (non-blocking) hint: a diverging project window is expected to CONTAIN
 *  the rental window. Flag it, don't block — an unusual booking is still valid. */
function windowWarning(range: DateRange, projectRange: DateRange): string | undefined {
  if (projectRange.start && range.start && projectRange.start > range.start) {
    return "The job window starts after the rental window — usually load-in is on or before the rental start.";
  }
  if (projectRange.end && range.end && projectRange.end < range.end) {
    return "The job window ends before the rental window — usually load-out is on or after the rental end.";
  }
  return undefined;
}

function ScheduleFields({ form, extras }: { form: UseFormReturn<ProjectFormValues>; extras?: ScheduleExtras }) {
  const { busyDays, footer, onMonthChange } = extras ?? {};
  const { formatWeekdayDayMonth } = useFormatters();
  const v = form.watch();
  const range: DateRange = { start: fromDateStr(v.rentalStartDate), end: fromDateStr(v.rentalEndDate) };
  const hasWindow = !!fromDateStr(v.projectStartDate);
  // The dates field is collapsed to one line; its inline calendar opens on click (prototype §7c).
  const [open, setOpen] = useState(false);
  const [windowOpen, setWindowOpen] = useState(hasWindow);

  const setRange = (r: DateRange) => applyRentalRange(form, r);
  const lenLabel = rangeLengthLabel(range);
  const summary = rangeSummary(range, "Pick the rental dates", formatWeekdayDayMonth);
  const softWarning = windowWarning(range, { start: fromDateStr(v.projectStartDate), end: fromDateStr(v.projectEndDate) });
  const toggleOpen = () => setOpen((o) => !o);

  return (
    <div className="mt-5 space-y-3">
      <div className="space-y-1.5">
        <Label>Rental dates</Label>
        <button
          type="button"
          aria-expanded={open}
          aria-label="Rental dates"
          onClick={toggleOpen}
          className={cn(
            "flex min-h-11 w-full items-center justify-between gap-3 rounded-[var(--r)] border border-line bg-card px-3 text-left text-table-cell md:min-h-9",
            focusRing,
          )}
        >
          <span className={cn("truncate", range.start ? "text-ink" : "text-muted")}>{summary}</span>
          <span className="flex shrink-0 items-center gap-2">
            {lenLabel && <span className="rounded-full bg-red-soft px-2.5 py-0.5 text-[12px] font-semibold text-ink">{lenLabel}</span>}
            <ChevronDown className={cn("size-4 text-muted transition-transform", open && "rotate-180")} aria-hidden />
          </span>
        </button>
        <p className="t-micro text-muted">When does the gear leave and come back? This is what gets charged.</p>
      </div>
      {open && (
        <div className="space-y-3">
          <PresetChips range={range} onPick={setRange} />
          <div className="rounded-[var(--r-lg)] border border-line bg-paper-2/40 p-4">
            <RangeCalendar value={range} onChange={setRange} busyDays={busyDays} onViewMonthChange={onMonthChange} />
          </div>
        </div>
      )}
      {footer}

      <p className="text-table-cell text-ink-2">
        Job window · {hasWindow ? "set below" : "same as rental"} ·{" "}
        <button type="button" aria-expanded={windowOpen} onClick={() => setWindowOpen((o) => !o)} className={cn("font-medium text-ink underline-offset-4 hover:underline", focusRing)}>
          {windowOpen ? "Hide" : "Change"}
        </button>
      </p>
      {windowOpen && <WindowFields form={form} hasWindow={hasWindow} softWarning={softWarning} />}
    </div>
  );
}

/** The job window's own start/end rows, the Reset to rental word and the soft warning. */
function WindowFields({ form, hasWindow, softWarning }: { form: UseFormReturn<ProjectFormValues>; hasWindow: boolean; softWarning: ReturnType<typeof windowWarning> }) {
  return (
    <div className="space-y-3 rounded-[var(--r-lg)] border border-line bg-paper-2/40 p-4">
      <p className="t-micro text-muted">
        When the gear is actually committed. Set this only if load-in or load-out fall outside the rental dates (an earlier bump-in, a later strike).
      </p>
      <div className="space-y-3">
        <MomentRow icon={Truck} label="Job starts" dateName="projectStartDate" timeName="projectStartTime" form={form} />
        <MomentRow icon={Truck} label="Job ends" dateName="projectEndDate" timeName="projectEndTime" form={form} />
      </div>
      {hasWindow && (
        <button
          type="button"
          onClick={() => {
            for (const k of ["projectStartDate", "projectEndDate", "projectStartTime", "projectEndTime"] as const) form.setValue(k, "", { shouldDirty: true });
          }}
          className={cn("text-[12px] font-medium text-muted transition-colors hover:text-t-out", focusRing)}
        >
          Reset to rental
        </button>
      )}
      {softWarning && <p className="t-micro text-red-text" role="status">{softWarning}</p>}
    </div>
  );
}

function MomentRow({
  icon: Icon, label, dateName, timeName, form,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  dateName: Path<ProjectFormValues>;
  timeName: Path<ProjectFormValues>;
  form: UseFormReturn<ProjectFormValues>;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--r)] bg-paper-2 text-muted">
        <Icon className="h-4 w-4" />
      </span>
      <span className="w-24 shrink-0 text-table-cell font-medium text-ink-2">{label}</span>
      <Input type="date" aria-label={`${label} date`} {...form.register(dateName)} className="flex-1" />
      <Input type="time" aria-label={`${label} time`} {...form.register(timeName)} className="w-28" />
    </div>
  );
}

function Field({ label, required, hint, error, children }: { label: string; required?: boolean; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}{required && <span className="text-red-text"> *</span>}</Label>
      {children}
      {hint && !error && <p className="t-micro text-muted">{hint}</p>}
      {error && <p className="t-micro text-t-out">{error}</p>}
    </div>
  );
}
