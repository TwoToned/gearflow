"use client";
// use-client: reads the route param and drives tab / dialog state (R-8.1.1)

import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { createId } from "@paralleldrive/cuid2";
import { Archive, FilePlus, GitMerge, Link2, Pencil, RotateCcw, Users } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../../convex/_generated/api";

import { RequirePermission } from "@/components/auth/require-permission";
import { newJobForClientHref } from "@/lib/new-job-url";
import { ClientMergeDialog } from "@/components/clients/client-merge-dialog";
import { ClientContactsTab } from "@/components/clients/client-contacts-tab";
import { ClientFilesTab, type ClientFile } from "@/components/clients/client-files-tab";
import { ClientJobsTab, ClientMoneyTab, type AccountInvoice, type AccountQuote, type ClientJob } from "@/components/clients/client-record-tabs";
import { XeroContactCard } from "@/components/clients/xero-contact-card";
import { Column, FactsBand, LinkButton, LowerBand, Line, NotesBlock, OverviewHero, OverviewRows, RailBlock, RecentBlock } from "@/components/people/record-overview";
import { CardStack } from "@/components/ui/record-cards/card";
import { RecordHistory } from "@/components/people/record-history";
import { RecordShell, type HealthItem, type RecordTab } from "@/components/people/record-shell";
import { StatusWord } from "@/components/ui/status-word";
import { AddressDisplay } from "@/components/ui/address-display";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FadeIn } from "@/components/ui/motion";
import { NotesEditor } from "@/components/ui/notes-editor";
import { useXeroLinked } from "@/hooks/use-xero-linked";
import { jobDates } from "@/components/clients/client-record-tabs";
import { DetailPageSkeleton } from "@/components/ui/skeleton";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useClientWrites } from "@/hooks/use-native-client-writes";
import { useStableNow } from "@/hooks/use-stable-now";
import { useActiveOrganization, useSession } from "@/lib/auth-client";
import { getPrimaryContact } from "@/lib/client-contact-helpers";
import { formatCurrency } from "@/lib/formatters";
import { dayLabel } from "@/lib/list-views/people";
import type { ActionMenuSpec, StatusValue } from "@/lib/primitives/types";
import { clientTypeLabels, projectStatusLabels } from "@/lib/status-labels";
import { getStatusIntent } from "@/lib/status-colors";
import { useCanDo } from "@/lib/use-permissions";
import { invoiceOverdueDays } from "../../../../../convex/lib/invoiceOverdue";

const DAY_MS = 86_400_000;
const day = (ms: number) => dayLabel(Math.floor(ms / DAY_MS));

export default function ClientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <RequirePermission resource="client" action="read">
      <FadeIn>
        <ClientRecord params={params} />
      </FadeIn>
    </RequirePermission>
  );
}

type Account = NonNullable<ReturnType<typeof useAccount>>;
function useAccount(orgId: string | undefined, id: string, now: number) {
  return useAuthedQuery(api.clientRecord.clientAccount, orgId ? { orgId, clientId: id, now } : "skip");
}

/** Health rows (derived on read): invoices past due and quotes about to lapse, each with its one action. */
function healthOf(account: Account | null | undefined, open: (tab: string) => void, now: number, extra: { xeroLinked: boolean; xeroMapped: boolean; hasPrimary: boolean; onMap?: () => void }): HealthItem[] {
  const items: HealthItem[] = [];
  for (const i of (account?.invoices ?? []).filter((x) => x.status === "ISSUED" && x.paymentStatus !== "PAID")) {
    const days = i.dueDate == null ? 0 : invoiceOverdueDays(i.dueDate, now);
    const late = days > 0;
    const due = i.dueDate == null ? "" : late ? ` · ${days}d overdue` : ` · due ${day(i.dueDate)}`;
    items.push({ key: i.id, tone: late ? "error" : "neutral", text: `${i.invoiceNumber ?? "Invoice"} ${formatCurrency(i.total - i.amountPaid)}${due}${i.projectNumber ? ` · ${i.projectNumber}` : ""}`, action: { label: late ? "Chase" : "Invoices", onSelect: () => open("money") } });
  }
  for (const q of (account?.quotes ?? []).filter((x) => x.status === "SENT" && x.validUntil != null && x.validUntil >= now && x.validUntil - now < 14 * DAY_MS)) {
    items.push({ key: q.id, tone: "warning", text: `${q.projectNumber} v${q.version} not accepted · expires in ${Math.max(1, Math.ceil(((q.validUntil as number) - now) / DAY_MS))} days`, action: { label: "Quotes", onSelect: () => open("money") } });
  }
  if (extra.xeroLinked && !extra.xeroMapped) items.push({ key: "xero", tone: "warning", text: "Not mapped to a Xero contact · invoices cannot sync", action: extra.onMap ? { label: "Map", onSelect: extra.onMap } : undefined });
  if (!extra.hasPrimary) items.push({ key: "primary", tone: "neutral", text: "No primary contact · quotes have no one to go to", action: { label: "Contacts", onSelect: () => open("contacts") } });
  return items;
}


const sumUnpaid = (a: Account | null | undefined) => (a ? a.invoices.filter((i) => i.status === "ISSUED" && i.paymentStatus !== "PAID").reduce((s, i) => s + i.total - i.amountPaid, 0) : 0);

function ClientRecord({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const now = useStableNow();
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const client = useAuthedQuery(api.clients.detail, orgId ? { orgId, id } : "skip");
  const account = useAccount(orgId, id, now);
  const merged = useAuthedQuery(api.clientMergeWrites.mergedInto, orgId ? { orgId, id } : "skip");
  const writes = useClientWrites();
  const xeroLinked = useXeroLinked();
  const [editNotes, setEditNotes] = useState(false);
  const updateOne = useMutation(api.clientWrites.updateNative);
  const { data: session } = useSession();
  const canUpdate = useCanDo("client", "update");
  const canCreateJob = useCanDo("project", "create");
  const canMerge = useCanDo("invoice", "update");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [xeroOpen, setXeroOpen] = useState(false);

  if (client === undefined) return <DetailPageSkeleton />;
  if (!client) return <p className="py-10 text-center text-ui-text text-muted">Client not found. It may have been archived, or you don&apos;t have access to it.</p>;

  const active = (client.isActive ?? true) === true;
  const contacts = client.contacts ?? [];
  const primary = getPrimaryContact(contacts);
  const status: StatusValue = active ? { label: "Active", intent: "success" } : { label: merged ? "Merged" : "Archived", intent: "neutral", outline: true };
  const openJobs = client.projects.filter((p) => !["CANCELLED", "COMPLETED", "INVOICED"].includes(p.status ?? ""));
  const reactivate = () =>
    void updateOne({ id, orgId: orgId!, patch: { isActive: true }, actor: { userId: session?.user.id ?? "", userName: session?.user.name ?? "" }, auditId: createId(), now: Date.now() }).then(() => toast.success("Client reactivated"));

  const menu: ActionMenuSpec = {
    items: [
      ...(canUpdate ? [{ key: "edit", label: "Edit client…", group: "edit" as const, icon: Pencil, onSelect: () => router.push(`/clients/${id}?edit=1`) }] : []),
      ...(canCreateJob && active ? [{ key: "new-job", label: "New job for this client", group: "edit" as const, icon: FilePlus, onSelect: () => router.push(newJobForClientHref(id)) }] : []),
      ...(canUpdate && xeroLinked ? [{ key: "xero", label: client.xeroContactId ? "Change Xero mapping…" : "Map to Xero…", group: "organise" as const, icon: Link2, onSelect: () => setXeroOpen(true) }] : []),
      ...(canUpdate && canMerge && active ? [{ key: "merge", label: "Merge into another client…", group: "organise" as const, icon: GitMerge, onSelect: () => setMergeOpen(true) }] : []),
      { key: "list", label: "Clients", group: "reporting" as const, icon: Users, onSelect: () => router.push("/clients") },
      ...(canUpdate && !active && !merged ? [{ key: "reactivate", label: "Restore client", group: "organise" as const, icon: RotateCcw, onSelect: reactivate }] : []),
      ...(canUpdate && active
        ? [{
            key: "archive", label: "Archive client…", group: "danger" as const, icon: Archive, danger: true,
            onSelect: () => void writes.archive(id).then(() => toast.success("Client archived")),
            confirm: { title: `Archive ${client.name}?`, body: "The client leaves pickers and the active list. Its jobs, quotes, invoices and history stay exactly as they were, and you can reactivate it.", confirmLabel: "Archive" },
          }]
        : []),
    ],
  };

  const open = (tab: string) => router.replace(`/clients/${id}?tab=${tab}`, { scroll: false });
  const unpaid = sumUnpaid(account);
  const xeroMapped = !!client.xeroContactId;
  const health = healthOf(account, open, now, { xeroLinked, xeroMapped, hasPrimary: !!primary || (contacts.length === 0 && !!client.contactName), onMap: canUpdate ? () => setXeroOpen(true) : undefined });
  const lifetime = account?.facts.lifetime ?? 0;
  const quoted = account?.facts.quoted ?? 0;
  const jobsTotal = client.projects.length;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const email = primary?.email ?? client.contactEmail;
  const xeroWord = xeroMapped ? <StatusWord status={{ label: "Mapped", intent: "success" }} /> : <StatusWord status={{ label: "Not mapped", intent: "warning" }} />;
  // A default is absent (the org's own terms apply): only what this client overrides is a fact worth a line.
  const profile = client.paymentProfile === "DEPOSIT_BALANCE" ? `Deposit and balance${client.profileDepositPercent != null ? ` · ${client.profileDepositPercent}%` : ""}` : client.paymentProfile === "FULL_UPFRONT" ? "Full upfront" : null;
  const billingDefault = !client.taxId && !client.paymentTerms && !profile && !client.defaultDiscount && !client.taxExempt;
  // Each figure once: `1 open job` when every job is open, and `quoted` only when it differs from lifetime.
  const accountLead = [
    jobsTotal === openJobs.length ? plural(openJobs.length, "open job") : `${plural(jobsTotal, "job")} · ${openJobs.length} open`,
    account ? `${formatCurrency(lifetime)} lifetime` : null,
    account && quoted > 0 && quoted !== lifetime ? `${formatCurrency(quoted)} quoted` : null,
  ].filter(Boolean).join(" · ");

  const overview = (
    <CardStack className="max-w-[1080px]">
      <OverviewHero
        overline="Account"
        headline={account && unpaid > 0 ? `${formatCurrency(unpaid)} outstanding` : account ? "Nothing outstanding" : plural(openJobs.length, "open job")}
        lead={accountLead}
        items={health}
        allClear={account ? "Nothing needs a look." : "Nothing to show."}
      />
      <FactsBand>
        <Column title="Billing">
          <Line label="ABN">{client.taxId}</Line>
          <Line label="Payment terms">{client.paymentTerms}</Line>
          <Line label="Payment profile">{profile}</Line>
          <Line label="Default discount">{client.defaultDiscount ? `${Number(client.defaultDiscount)}%` : null}</Line>
          <Line label="Tax exempt">{client.taxExempt ? `Yes${client.taxExemptReason ? ` · ${client.taxExemptReason}` : ""}` : null}</Line>
          {billingDefault ? <Line><span className="text-muted">Org defaults</span></Line> : null}
        </Column>
        <Column title="Addresses" links={canUpdate ? <LinkButton href={`/clients/${id}?edit=1`}>Edit addresses</LinkButton> : undefined}>
          <Line label="Billing">{client.billingAddress ? <AddressDisplay address={client.billingAddress} latitude={client.billingLatitude} longitude={client.billingLongitude} label={`${client.name} — Billing`} compact /> : null}</Line>
          <Line label="Shipping">{client.shippingAddress ? <AddressDisplay address={client.shippingAddress} latitude={client.shippingLatitude} longitude={client.shippingLongitude} label={`${client.name} — Shipping`} compact /> : null}</Line>
          {!client.billingAddress && !client.shippingAddress ? <Line><span className="text-muted">No address</span></Line> : null}
        </Column>
        {/* Unmapped is the health row's job (with its Map ›): the column only names the contact once mapped. */}
        {xeroLinked && xeroMapped ? (
          <Column title="Xero" links={canUpdate ? <LinkButton onClick={() => setXeroOpen(true)}>{xeroMapped ? "Change mapping" : "Map to Xero"}</LinkButton> : undefined}>
            <Line label="Contact">{xeroWord}</Line>
            <Line label="Xero name">{client.xeroContactName}</Line>
          </Column>
        ) : null}
      </FactsBand>
      <OverviewRows
        title="Open jobs"
        count={openJobs.length}
        empty={<>No open jobs.{canCreateJob && active ? <> <LinkButton href={newJobForClientHref(id)}>New job</LinkButton></> : null}</>}
        action={jobsTotal > Math.min(openJobs.length, 5) ? <LinkButton onClick={() => open("jobs")}>All {jobsTotal} jobs ›</LinkButton> : undefined}
        rows={openJobs.slice(0, 5).map((j) => ({
          id: j.id, code: j.projectNumber, title: j.name, meta: [jobDates(j as ClientJob)], href: `/projects/${j.id}`,
          status: { label: projectStatusLabels[j.status ?? ""] ?? j.status ?? "", intent: getStatusIntent("project", j.status ?? "") },
        }))}
      />
      <LowerBand>
        <NotesBlock
          notes={client.notes}
          canEdit={canUpdate}
          onEdit={() => setEditNotes(true)}
          editor={editNotes ? <NotesEditor title="" initialNotes={client.notes || ""} onChanged={() => setEditNotes(false)} onSave={(notes) => writes.updateNotes(id, notes)} placeholder="Add notes about this client..." /> : undefined}
        />
        <Column title="Other contacts" links={<LinkButton onClick={() => open("contacts")}>Contacts ›</LinkButton>}>
          {contacts.filter((c) => !c.isPrimary).slice(0, 3).map((c) => <Line key={c.id}>{c.name || c.email}{c.role ? <span className="text-muted"> · {c.role}</span> : null}</Line>)}
          {contacts.filter((c) => !c.isPrimary).length === 0 ? <p className="text-muted">None yet</p> : null}
        </Column>
      </LowerBand>
      <RecentBlock card entityType="client" entityId={id} onHistory={() => open("history")} />
    </CardStack>
  );

  const tabs: RecordTab[] = [
    { value: "overview", label: "Overview", panel: overview },
    {
      value: "jobs", label: "Jobs", count: client.projects.length,
      panel: <ClientJobsTab jobs={client.projects as ClientJob[]} jobTotals={account?.jobTotals ?? null} canCreateJob={canCreateJob && active} canSeeFinance={!!account} newJobHref={newJobForClientHref(id)} />,
    },
    ...(account ? [{
      value: "money", label: "Quotes & invoices", count: account.invoices.length + account.quotes.length,
      panel: <ClientMoneyTab invoices={account.invoices as AccountInvoice[]} quotes={account.quotes as AccountQuote[]} truncated={account.truncated} now={now} canSeeFinance />,
    }] : []),
    {
      value: "contacts", label: "Contacts", count: contacts.length,
      panel: <ClientContactsTab clientId={id} contacts={contacts} legacy={client} canUpdate={canUpdate} />,
    },
    {
      value: "files", label: "Files", count: client.media?.length ?? 0,
      panel: <ClientFilesTab clientId={id} files={(client.media ?? []) as ClientFile[]} canUpdate={canUpdate} />,
    },
    { value: "history", label: "History", panel: <RecordHistory entityType="client" entityId={id} /> },
  ];

  const banner = !active ? (
    <span>{merged ? `Merged into ${merged.name}. Its jobs, invoices, contacts and files moved there.` : "Archived. Hidden from pickers and new jobs; its jobs, invoices and history stay as they were."}</span>
  ) : undefined;

  return (
    <>
      <RecordShell
        title={client.name}
        status={status}
        meta={[client.type ? clientTypeLabels[client.type] : null, primary?.name ?? client.contactName, email, primary?.phone ?? client.contactPhone, client.tags?.length ? client.tags.join(" · ") : null].filter(Boolean)}
        banner={banner}
        onEdit={canUpdate ? () => router.push(`/clients/${id}?edit=1`) : undefined}
        phonePrimary={canUpdate ? { label: "Edit", onSelect: () => router.push(`/clients/${id}?edit=1`) } : undefined}
        menu={menu}
        tabs={tabs}
        rail={
          <>
            {account ? (
              <RailBlock title="Account">
                <Line><b className="t-mono">{formatCurrency(unpaid)}</b> <span className="text-muted">outstanding</span></Line>
                <Line><span className="text-muted">{formatCurrency(lifetime)} lifetime · {plural(jobsTotal, "job")}</span></Line>
                {quoted > 0 && quoted !== lifetime ? <Line><span className="text-muted">{formatCurrency(quoted)} quoted</span></Line> : null}
              </RailBlock>
            ) : null}
            <RailBlock title="Billing">
              <Line label="ABN">{client.taxId}</Line>
              <Line label="Terms">{client.paymentTerms}</Line>
              <Line label="Discount">{client.defaultDiscount ? `${Number(client.defaultDiscount)}%` : null}</Line>
              {xeroLinked ? <Line label="Xero">{xeroWord}</Line> : null}
              {canUpdate ? <LinkButton href={`/clients/${id}?edit=1`}>Edit client</LinkButton> : null}
            </RailBlock>
            {client.billingAddress ? <RailBlock title="Billing address"><Line><AddressDisplay address={client.billingAddress} latitude={client.billingLatitude} longitude={client.billingLongitude} label={`${client.name} — Billing`} compact /></Line></RailBlock> : null}
          </>
        }
      />
      <ClientMergeDialog open={mergeOpen} onOpenChange={setMergeOpen} orgId={orgId} loser={{ id, name: client.name }} />
      <Dialog open={xeroOpen} onOpenChange={setXeroOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Xero contact</DialogTitle></DialogHeader>
          <XeroContactCard clientId={id} xeroContactId={client.xeroContactId} xeroContactName={client.xeroContactName} />
        </DialogContent>
      </Dialog>
    </>
  );
}
