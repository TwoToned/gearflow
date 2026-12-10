"use client";

import type { ReactNode } from "react";
import { useFormatters } from "@/components/providers/format-provider";
import { cn } from "@/lib/utils";
import { jobTypeLabel } from "@/lib/project-type-labels";
import { useJobTypes } from "@/hooks/use-job-types";
import { rentalDayCount, rentalRangeLabel, rentalDatesLabel } from "@/lib/job-header";
import { ActionMenu } from "@/components/ui/action-menu";
import { StatusWord } from "@/components/ui/status-word";
import { getStatusIntent } from "@/lib/status-colors";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { categoryCount, unpricedCount } from "./wizard-sections";
import type { ProjectFormValues } from "@/lib/validations/project";
import { AvailabilityLine, type Overlap } from "./availability-line";
import type { WizardLines } from "./step-what";

/** The statuses a new job can START as. Confirmed and later stay on the Overview stepper (its gates). */
export type StartStatus = "ENQUIRY" | "QUOTING";
const STARTS: { value: StartStatus; label: string }[] = [
  { value: "ENQUIRY", label: "Enquiry" },
  { value: "QUOTING", label: "Quoting" },
];

/**
 * Wizard step 3, Review: read-out sections, each with an `Edit` word, then `Starts
 * as`. Money is read, never computed here: hire is the sum of the lines' server-
 * derived totals and the discount is the server's `discountAmount` (no cents).
 */
export function StepReview({
  values, clientName, contactName, locationName, managerCount, managerNames, number, data, discountAmount, others, startsAs, onStartsAs, onEdit,
}: {
  values: ProjectFormValues;
  clientName?: string;
  /** The picked client contact's name. */
  contactName?: string;
  locationName?: string;
  managerCount: number;
  /** The managers' names, when the wizard resolved them (else the count prints). */
  managerNames?: string[];
  number?: string;
  data: WizardLines;
  discountAmount: number;
  others: Overlap | null;
  startsAs: StartStatus;
  onStartsAs: (s: StartStatus) => void;
  onEdit: (step: "who" | "what") => void;
}) {
  const jobTypes = useJobTypes();
  const rental = rentalDatesLabel(values.rentalStartDate as string | undefined, values.rentalEndDate as string | undefined);
  const hasDates = !!values.rentalStartDate;
  const short = data.lines.filter((l) => (data.overbooked[l.id]?.overBy ?? 0) > 0).length;
  return (
    <div className="space-y-6">
      <Section title="Job" onEdit={() => onEdit("who")}>
        <Row label="Name" value={values.name} />
        <Row label="Code" value={number ?? values.projectNumber} mono />
        <Row label="Client" value={[clientName, contactName].filter(Boolean).join(" · ") || undefined} />
        <Row label="Type" value={jobTypeLabel(values.type, jobTypes)} />
        <Row label="Managers" value={managerNames?.length ? managerNames.join(", ") : managerCount ? `${managerCount} assigned` : undefined} />
        <Row label="Tags" value={values.tags?.length ? values.tags.join(", ") : undefined} />
      </Section>
      <Section title="When" onEdit={() => onEdit("who")}>
        <Row label="Rental" value={rental || undefined} />
        <Row label="Job window" value={windowText(values)} />
        <AvailabilityLine hasDates={hasDates} others={others} shortLines={short} lineCount={data.lines.length} />
      </Section>
      <Section title="Where" onEdit={() => onEdit("who")}>
        <Row label="Location" value={locationName} />
        <Row label="Site contact" value={[values.siteContactName, values.siteContactPhone].filter(Boolean).join(" · ") || undefined} />
      </Section>
      <Section title={`What ${data.lines.length}`} onEdit={() => onEdit("what")}>
        <WhatBody data={data} discountAmount={discountAmount} days={rentalDayCount(values.rentalStartDate as string | undefined, values.rentalEndDate as string | undefined)} />
      </Section>
      <StartsAs value={startsAs} onChange={onStartsAs} />
      <p className="t-micro text-muted">Status moves on from the Overview stepper once the job exists.</p>
      <p className="text-table-cell text-ink-2">
        <span className="text-muted">Creates</span> Job {number ?? values.projectNumber ?? ""} as {STARTS.find((s) => s.value === startsAs)?.label} · {data.lines.length} line
        {data.lines.length === 1 ? "" : "s"}
        {managerCount > 0 ? ` · ${managerCount} manager${managerCount === 1 ? "" : "s"}` : ""}. Finishes the draft you already have.
      </p>
    </div>
  );
}

/** `Starts as ● Quoting ▾`: the status as a dot-word, its menu the two statuses a new job can start as. */
function StartsAs({ value, onChange }: { value: StartStatus; onChange: (s: StartStatus) => void }) {
  const spec: ActionMenuSpec = {
    items: STARTS.map((s) => ({ key: s.value, label: s.label, group: "edit" as const, onSelect: () => onChange(s.value) })),
  };
  const current = STARTS.find((s) => s.value === value) ?? STARTS[0];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-table-cell">
      <span className="text-muted">Starts as</span>
      <ActionMenu
        spec={spec}
        label="Starts as"
        trigger={
          <button type="button" aria-label={`Starts as ${current.label}`} className="inline-flex min-h-11 items-center gap-1 md:min-h-8">
            <StatusWord status={{ label: current.label, intent: getStatusIntent("project", current.value) }} />
            <span aria-hidden="true" className="text-faint">▾</span>
          </button>
        }
      />
    </div>
  );
}

function WhatBody({ data, discountAmount, days }: { data: WizardLines; discountAmount: number; days: number | null }) {
  const unpriced = unpricedCount(data.lines);
  const cats = categoryCount(data.sections);
  const { formatCurrency } = useFormatters();
  const money = (n: number) => formatCurrency(n, { cents: false });
  return (
    <>
      {data.lines.length === 0 ? (
        <p className="text-ui-text text-muted">No gear yet. You can add it from the job after it is created.</p>
      ) : (
        <>
          <p className="text-ui-text text-ink-2">
            {data.lines.length} line{data.lines.length === 1 ? "" : "s"} in {cats} categor{cats === 1 ? "y" : "ies"}
            {unpriced > 0 && <> · <span className="text-warn">{unpriced} unpriced</span></>}
          </p>
          <ul className="text-ui-text text-ink">
            {data.lines.slice(0, 8).map((l) => (
              <li key={l.id} className="truncate">{l.quantity} × {l.description}</li>
            ))}
            {data.lines.length > 8 && <li className="text-muted">+{data.lines.length - 8} more</li>}
          </ul>
          <p className="mt-2 font-mono text-table-cell text-ink-2">
            Hire{days ? ` (${days} day${days === 1 ? "" : "s"})` : ""} {money(data.total)} · Discount {money(discountAmount)} · Total ex GST {money(data.total - discountAmount)}
          </p>
        </>
      )}
      <p className="t-micro text-muted">Gear is pencilled, not held, until the job is Confirmed.</p>
    </>
  );
}

const windowText = (v: ProjectFormValues) =>
  v.projectStartDate || v.projectEndDate
    ? (rentalRangeLabel(v.projectStartDate as string | undefined, (v.projectEndDate || v.projectStartDate) as string | undefined) ?? `${v.projectStartDate ?? "…"} – ${v.projectEndDate ?? "…"}`)
    : "Same as rental";

function Section({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-line pb-4">
      <div className="flex items-baseline justify-between">
        <h3 className="t-overline text-muted">{title}</h3>
        <button type="button" onClick={onEdit} className="min-h-11 px-1 text-table-cell text-ink-2 underline-offset-4 hover:underline md:min-h-0">Edit</button>
      </div>
      {children}
    </section>
  );
}

function Row({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex gap-3 text-ui-text">
      <span className="w-28 shrink-0 text-muted">{label}</span>
      <span className={cn("min-w-0 flex-1", value ? "text-ink" : "text-muted", mono && "font-mono text-caption")}>{value || "Not set"}</span>
    </div>
  );
}
