"use client";

import { useRouter } from "next/navigation";

import { RecordRows, type RecordRow } from "@/components/people/record-rows";
import { copyText } from "@/lib/copy-text";
import { formatCurrency } from "@/lib/formatters";
import { dayLabel } from "@/lib/list-views/people";
import type { StatusValue } from "@/lib/primitives/types";
import { buildClientJobActions, buildClientMoneyActions, buildCopyNumbersBulk } from "@/lib/row-actions/people-record";
import { getStatusIntent } from "@/lib/status-colors";
import { projectStatusLabels } from "@/lib/status-labels";

const DAY_MS = 86_400_000;
const day = (ms: number) => dayLabel(Math.floor(ms / DAY_MS));
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// ─── Jobs ────────────────────────────────────────────────────────────────

export interface ClientJob {
  id: string;
  name: string;
  projectNumber: string;
  status?: string | null;
  rentalStartDate?: number | null;
  rentalEndDate?: number | null;
}

const JOB_WORDS = [
  { key: "open", label: "Open" },
  { key: "completed", label: "Completed" },
];
const CLOSED = new Set(["CANCELLED", "COMPLETED", "INVOICED"]);

/** `11 Nov – 13 Nov` from the rental window, blank when the job has no dates yet. */
export function jobDates(j: Pick<ClientJob, "rentalStartDate" | "rentalEndDate">): string | null {
  if (j.rentalStartDate == null) return null;
  const a = day(j.rentalStartDate);
  const b = j.rentalEndDate != null ? day(j.rentalEndDate) : a;
  return a === b ? a : `${a} – ${b}`;
}

/**
 * Jobs (spec §9m, C7): words Open / Completed, a row per job with its dates and status word, the row ⋯ (Open,
 * Equipment, Finance, Copy job number), bulk `Copy n numbers`, `+ New job`. Job money is not on this tab: the
 * job totals come from `clientAccount.jobTotals` (behind the job-cost line): `null` = the caller may not see money, so the
 * Total column and the footer are absent; a job with no stored total is a blank cell, never $0.
 */
export function ClientJobsTab({ jobs, jobTotals, canCreateJob, canSeeFinance, newJobHref }: { jobs: ClientJob[]; jobTotals?: { projectId: string; total: number }[] | null; canCreateJob: boolean; canSeeFinance: boolean; newJobHref: string }) {
  const router = useRouter();
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const totals = jobTotals ? new Map(jobTotals.map((t) => [t.projectId, t.total])) : null;
  const rows: RecordRow[] = jobs.map((j) => ({
    id: j.id,
    title: `${j.projectNumber} · ${j.name}`,
    href: `/projects/${j.id}`,
    meta: [jobDates(j)],
    status: { label: projectStatusLabels[j.status ?? ""] ?? j.status ?? "", intent: getStatusIntent("project", j.status ?? "") } satisfies StatusValue,
    words: [CLOSED.has(j.status ?? "") ? (j.status === "CANCELLED" ? "" : "completed") : "open"].filter(Boolean),
    ...(totals ? { amount: totals.get(j.id) ?? null } : {}),
    menu: buildClientJobActions({
      onOpen: () => router.push(`/projects/${j.id}`),
      onOpenEquipment: () => router.push(`/projects/${j.id}?tab=equipment`),
      onOpenFinance: canSeeFinance ? () => router.push(`/projects/${j.id}?tab=finance`) : undefined,
      onCopyNumber: () => void copyText(j.projectNumber, "job number"),
    }),
  }));
  return (
    <RecordRows
      noun="job"
      itemHeader="Job"
      empty="No jobs yet. Jobs for this client appear here."
      rows={rows}
      words={JOB_WORDS}
      action={canCreateJob ? { label: "+ New job", onSelect: () => router.push(newJobHref) } : undefined}
      bulk={(ids) => buildCopyNumbersBulk(() => void copyText(ids.map((id) => byId.get(id)?.projectNumber).filter(Boolean).join("\n"), "job numbers"))}
      bulkNoun="job"
      amountHeader="Total"
      footer={totals ? (shown) => `Totals ${formatCurrency(shown.reduce((sum, r) => sum + (totals.get(r.id) ?? 0), 0))} · ${plural(shown.length, "job")}` : undefined}
    />
  );
}

// ─── Quotes & invoices ───────────────────────────────────────────────────

export interface AccountInvoice {
  id: string;
  invoiceNumber: string | null;
  projectId: string | null;
  projectNumber: string | null;
  status: string;
  paymentStatus: string | null;
  total: number;
  amountPaid: number;
  dueDate: number | null;
  hasPdf?: boolean;
}
export interface AccountQuote {
  id: string;
  projectId: string;
  projectNumber: string;
  version: number;
  label: string | null;
  status: string;
  validUntil: number | null;
  /** The total frozen onto the revision at send; `null` = none recorded. */
  total?: number | null;
}

const MONEY_WORDS = [
  { key: "quotes", label: "Quotes" },
  { key: "invoices", label: "Invoices" },
  { key: "overdue", label: "Overdue" },
];

/** An invoice's one word (Void / Paid / Overdue / Issued) and whether it is late. */
export function invoiceWord(i: Pick<AccountInvoice, "status" | "paymentStatus" | "dueDate">, now: number) {
  const late = i.status === "ISSUED" && i.paymentStatus !== "PAID" && i.dueDate != null && i.dueDate < now;
  if (i.status === "VOID") return { label: "Void", late };
  if (i.paymentStatus === "PAID") return { label: "Paid", late };
  return { label: late ? "Overdue" : "Issued", late };
}

/** What the client still owes across issued, unpaid invoices, and how many are late. */
export function outstandingOf(invoices: AccountInvoice[], now: number): { amount: number; overdue: number } {
  let amount = 0;
  let overdue = 0;
  for (const i of invoices) {
    if (i.status !== "ISSUED" || i.paymentStatus === "PAID") continue;
    amount += i.total - i.amountPaid;
    if (invoiceWord(i, now).late) overdue += 1;
  }
  return { amount, overdue };
}

/**
 * Quotes & invoices (spec §9m, C8): ONE list, words Quotes / Invoices / Overdue, the invoice amount on the
 * right, a row ⋯ (Open in Finance, Open PDF when a stored copy exists, Copy number), bulk `Copy n numbers`, and
 * a footer `Outstanding $… · n overdue`. Finance owns the documents and every write (record payment, send,
 * void); this is the account view that links into it. The whole tab is absent without the job-cost line.
 */
export function ClientMoneyTab({ invoices, quotes, truncated, now, canSeeFinance }: { invoices: AccountInvoice[]; quotes: AccountQuote[]; truncated: boolean; now: number; canSeeFinance: boolean }) {
  const router = useRouter();
  const numbers = new Map<string, string>();
  const invoiceRows: RecordRow[] = invoices.map((i) => {
    const { label, late } = invoiceWord(i, now);
    const number = i.invoiceNumber ?? "Invoice";
    numbers.set(i.id, number);
    const finance = canSeeFinance && i.projectId ? () => router.push(`/projects/${i.projectId}?tab=finance`) : undefined;
    return {
      id: i.id,
      title: number,
      href: i.projectId ? `/projects/${i.projectId}?tab=finance` : undefined,
      meta: [i.projectNumber, i.dueDate ? `due ${day(i.dueDate)}` : null],
      status: { label, intent: late ? "error" : label === "Paid" ? "success" : "neutral" } satisfies StatusValue,
      amount: i.total,
      words: ["invoices", ...(late ? ["overdue"] : [])],
      menu: buildClientMoneyActions({
        onOpenFinance: finance,
        onOpenPdf: i.hasPdf && i.status !== "VOID" ? () => window.open(`/api/finance/invoice/${i.id}/pdf`, "_blank", "noopener") : undefined,
        onCopyNumber: () => void copyText(number, "invoice number"),
      }),
    };
  });
  const quoteRows: RecordRow[] = quotes.map((q) => {
    const number = `${q.projectNumber} v${q.version}`;
    numbers.set(q.id, number);
    return {
      id: q.id,
      title: `${q.projectNumber} · v${q.version}${q.label ? ` · ${q.label}` : ""}`,
      href: `/projects/${q.projectId}?tab=finance`,
      meta: [q.validUntil ? `valid to ${day(q.validUntil)}` : null],
      status: { label: q.status.charAt(0) + q.status.slice(1).toLowerCase(), intent: q.status === "ACCEPTED" ? "success" : q.status === "EXPIRED" ? "error" : "neutral" } satisfies StatusValue,
      amount: q.total ?? null,
      words: ["quotes"],
      menu: buildClientMoneyActions({
        onOpenFinance: canSeeFinance ? () => router.push(`/projects/${q.projectId}?tab=finance`) : undefined,
        onCopyNumber: () => void copyText(number, "quote number"),
      }),
    };
  });
  const out = outstandingOf(invoices, now);
  return (
    <div className="flex flex-col gap-3">
      <RecordRows
        noun="document"
        itemHeader="Document"
        empty="No quotes or invoices yet."
        rows={[...invoiceRows, ...quoteRows]}
        words={MONEY_WORDS}
        bulk={(ids) => buildCopyNumbersBulk(() => void copyText(ids.map((id) => numbers.get(id)).filter(Boolean).join("\n"), "numbers"))}
        bulkNoun="document"
        footer={`Outstanding ${formatCurrency(out.amount)} · ${plural(out.overdue, "invoice")} overdue`}
      />
      {truncated && <p className="text-caption text-muted">Showing the most recent records.</p>}
    </div>
  );
}
