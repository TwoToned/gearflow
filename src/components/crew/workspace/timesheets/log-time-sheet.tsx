"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { crewTimeEntrySchema, type CrewTimeEntryFormValues } from "@/lib/validations/crew";
import { TimeEntryFields, type AssignmentOption } from "./time-entry-fields";

/**
 * Log time (§9h.4): tick everyone who worked the same hours and give ONE set
 * of hours for all of them, in one sheet (one `createManyNative`). A job can be
 * picked only for a single person (it is that person's call); several people
 * log General time with a description, as live.
 */

export interface LogTimePerson {
  id: string;
  name: string;
  /** Role or department, muted beside the name. */
  detail: string;
  assignments: AssignmentOption[];
}

function PeoplePicker({
  people,
  picked,
  setPicked,
}: {
  people: LogTimePerson[];
  picked: string[];
  setPicked: (ids: string[]) => void;
}) {
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? people.filter((p) => `${p.name} ${p.detail}`.toLowerCase().includes(needle)) : people;
  const allOn = shown.length > 0 && shown.every((p) => picked.includes(p.id));
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  // Tick all / Clear act on the people SHOWN: with a search active they add to
  // (or take from) the earlier picks, never replace them.
  const shownIds = new Set(shown.map((p) => p.id));
  const tickAll = () => setPicked(allOn ? picked.filter((id) => !shownIds.has(id)) : [...new Set([...picked, ...shownIds])]);
  return (
    <section aria-label="People" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input aria-label="Search people" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="button" variant="ghost" size="sm" onClick={tickAll}>
          {allOn ? "Clear" : "Tick all"}
        </Button>
      </div>
      <div className="max-h-48 overflow-y-auto">
        {shown.map((p) => (
          <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 border-t border-line text-ui-text first:border-t-0">
            <Checkbox aria-label={p.name} checked={picked.includes(p.id)} onCheckedChange={() => toggle(p.id)} />
            <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
            <span className="text-caption text-muted">{p.detail}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="py-4 text-center text-caption text-muted">No crew members found.</p>}
      </div>
    </section>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

/** One sheet (§9h.4): tick the people, then the shared hours, one `createManyNative`. A job is pickable only for a single person. */
function LogTimeForm({
  people,
  onCancel,
  onSave,
}: {
  people: LogTimePerson[];
  onCancel: () => void;
  onSave: (values: CrewTimeEntryFormValues, chosen: LogTimePerson[]) => Promise<void>;
}) {
  const [picked, setPicked] = React.useState<string[]>([]);
  const [noneTicked, setNoneTicked] = React.useState(false);
  const chosen = people.filter((p) => picked.includes(p.id));
  const form = useForm<CrewTimeEntryFormValues>({
    resolver: zodResolver(crewTimeEntrySchema),
    defaultValues: { assignmentId: "", crewMemberId: "", description: "", date: today(), startTime: "", endTime: "", breakMinutes: "", notes: "" },
  });
  const [saving, setSaving] = React.useState(false);
  const setPickedAndSync = (ids: string[]) => {
    setPicked(ids);
    setNoneTicked(false);
    form.setValue("crewMemberId", ids[0] ?? "");
    if (ids.length !== 1) form.setValue("assignmentId", "");
  };
  const submit = form.handleSubmit(async (values) => {
    setSaving(true);
    await onSave({ ...values, crewMemberId: chosen[0].id }, chosen);
    setSaving(false);
  });
  return (
    <form
      onSubmit={(e) => {
        // Nobody ticked says so first: the form's own errors would otherwise hide the real reason.
        if (chosen.length === 0) {
          e.preventDefault();
          setNoneTicked(true);
          return;
        }
        void submit(e);
      }}
      className="flex flex-col gap-5 p-1"
    >
      <SheetHeader>
        <SheetTitle>Log time</SheetTitle>
        <SheetDescription>Tick everyone who worked the same hours, then the hours.</SheetDescription>
      </SheetHeader>
      <PeoplePicker people={people} picked={picked} setPicked={setPickedAndSync} />
      {noneTicked && <p role="alert" className="text-caption text-t-out">Tick at least one person.</p>}
      <TimeEntryFields form={form} assignments={chosen.length === 1 ? chosen[0].assignments : []} />
      <SheetFooter>
        <Button type="button" variant="line" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={saving}>
          {chosen.length > 1 ? `Log time · ${chosen.length}` : "Log time"}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function LogTimeSheet({
  open,
  onOpenChange,
  people,
  onLog,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: LogTimePerson[];
  /** Resolves true when something was logged (the sheet then closes). */
  onLog: (values: CrewTimeEntryFormValues, people: LogTimePerson[]) => Promise<boolean>;
}) {
  const isMobile = useIsMobile();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? "bottom" : "right"} className="overflow-y-auto sm:max-w-md">
        {open && (
          <LogTimeForm
            people={people}
            onCancel={() => onOpenChange(false)}
            onSave={async (values, chosen) => {
              if (await onLog(values, chosen)) onOpenChange(false);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
