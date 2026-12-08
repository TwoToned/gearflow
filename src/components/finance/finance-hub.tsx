"use client";
// use-client: URL-driven list, live queries, row menus (R-8.1.1)

import type { FormatConfig } from "@/lib/formatters";
import { useFormatters } from "@/components/providers/format-provider";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";

import { JobPickerDialog } from "@/components/finance/job-picker-dialog";
import { invoiceCells, quoteCells } from "@/components/finance/hub-cells";
import { useHubActions } from "@/components/finance/use-hub-actions";
import { ListPage } from "@/components/ui/list-page";
import { UrlSavedViewsMenu } from "@/components/ui/url-saved-views";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useListUrlState } from "@/hooks/use-list-url-state";
import { useStableNow } from "@/hooks/use-stable-now";
import { useXeroIntegration } from "@/hooks/use-xero-linked";
import { XeroSyncDialog } from "./xero-sync-dialog";
import { useActiveOrganization } from "@/lib/auth-client";
import { downloadCsv } from "@/lib/download-csv";
import { invoicesCsv, quotesCsv } from "@/lib/finance-export";
import type { ActionMenuSpec } from "@/lib/primitives/types";
import { buildFinanceNewMenu, buildToRaiseActions } from "@/lib/row-actions/finance";
import {
  hubFilters,
  hubHeadWords,
  hubQueryArgs,
  hubSegments,
  hubSubline,
  invoiceColumns,
  invoiceRow,
  moneyWords,
  parseHubTab,
  quoteColumns,
  quoteRow,
  specFor,
  toRaiseRow,
  type HubMoney,
  type HubTab,
  type InvoiceSource,
  type QuoteSource,
  type ToRaiseSource,
} from "@/lib/list-views/finance";
import { useCanDo } from "@/lib/use-permissions";
import { cn } from "@/lib/utils";

/** The four money words, each a link to the list it counts; absent for a caller below the job-cost line. */
function MoneyStrip({ money, approx }: { money: HubMoney | undefined; approx?: Partial<Record<keyof HubMoney, boolean>> }) {
  const { config } = useFormatters();
  const words = moneyWords(money, approx, config);
  if (words.length === 0) return null;
  return (
    <span role="group" className="grid grid-cols-2 gap-x-6 gap-y-3 md:flex md:flex-wrap md:gap-x-10" aria-label="Money">
      {words.map((w) => (
        <Link key={w.key} href={w.href} className="min-w-0 rounded-[var(--r)] py-1 hover:bg-elev focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red">
          <span className="t-micro block text-muted">{w.label}</span>
          <span className={cn("block font-mono text-ui-text font-medium tabular-nums", w.tone === "error" ? "text-t-out" : "text-ink")}>{w.amount}</span>
        </Link>
      ))}
    </span>
  );
}

/**
 * The org Finance hub (UX Phase 17, spec §9j): Quotes and Invoices as head words with their own
 * strips, four money words that deep-link, ONE list at a time on `ListPage`. Statuses are the
 * server's DERIVED ones (the quote's effective status, the invoice's one pill: Overdue outranks Part
 * paid); money columns and words exist only when the server sent them. Stored finance documents are
 * never rendered here: a row opens the job's Finance tab, where the stored PDF lives.
 */
export function FinanceHub() {
  const { data: activeOrg } = useActiveOrganization();
  return <FinanceHubInner key={activeOrg?.id ?? "none"} orgId={activeOrg?.id} />;
}

type HubPage = { total?: number; truncated?: boolean; moneyVisible?: boolean; kind?: string; items?: unknown[]; timezone?: string | null; clients?: { id: string; name: string }[] } | null | undefined;

/** The page, strip counts and tab for the URL's current state: one place that knows which query feeds which tab. */
function useHubData(orgId: string | undefined, tab: HubTab) {
  const now = useStableNow();
  const { state, setState } = useListUrlState(specFor(tab));
  const counts = useAuthedQuery(api.financeHub.hubCounts, orgId ? { orgId, now } : "skip");
  const args = orgId ? { orgId, ...hubQueryArgs(tab, state, now) } : "skip";
  const quotes = useAuthedQuery(api.financeHub.quotesPage, tab === "quotes" ? args : "skip");
  const invoices = useAuthedQuery(api.financeHub.invoicesPage, tab === "invoices" ? args : "skip");
  return { state, setState, counts, page: (tab === "quotes" ? quotes : invoices) as HubPage };
}

function rowsOf(
  tab: HubTab,
  page: HubPage,
  menus: Pick<ReturnType<typeof useHubActions>, "quoteMenu" | "invoiceMenu">,
  tz: string | null | undefined,
  config: FormatConfig,
  openJob: (projectId: string) => void,
) {
  const items = (page?.items ?? []) as unknown[];
  if (tab === "quotes") {
    return (items as QuoteSource[]).map((q) => {
      const row = quoteRow(q, menus.quoteMenu(q), tz, config);
      return { ...row, cells: quoteCells(q, row, tz, config) };
    });
  }
  if (page?.kind === "toRaise") return (items as ToRaiseSource[]).map((r) => toRaiseRow(r, buildToRaiseActions({ onOpenJob: () => openJob(r.id) })));
  return (items as InvoiceSource[]).map((i) => {
    const row = invoiceRow(i, menus.invoiceMenu(i), tz, config);
    return { ...row, cells: invoiceCells(i, row, tz, config) };
  });
}

function hubNotice(page: HubPage, tab: HubTab, xeroKnown: boolean, xeroConnected: boolean): string | undefined {
  const parts = [
    page?.truncated ? "Showing the newest documents: older ones are left out of this view." : null,
    tab === "invoices" && xeroKnown && !xeroConnected ? "Xero isn't connected. Open Settings › Xero to connect it." : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

function columnsOf(tab: HubTab, seg: string, moneyVisible: boolean, xeroConnected: boolean) {
  if (tab === "quotes") return quoteColumns(moneyVisible);
  if (seg === "depositdue") return [{ id: "job", header: "Client" }, ...(moneyVisible ? [{ id: "total", header: "Deposit", align: "end" as const }] : [])];
  return invoiceColumns(moneyVisible, xeroConnected);
}

const TAB_COPY: Record<HubTab, { word: string; noun: string; bulkNoun: string; search: string; itemHeader: string; empty: string }> = {
  quotes: { word: "Quotes", noun: "quotes", bulkNoun: "quote", search: "Search job, client or quote number", itemHeader: "Quote", empty: "No quotes here" },
  invoices: { word: "Invoices", noun: "invoices", bulkNoun: "invoice", search: "Search invoice number, job or client", itemHeader: "Invoice", empty: "No invoices here" },
};

/** Everything the list needs that depends on the tab and the server's counts, in one place. */
function hubListProps(tab: HubTab, seg: string, counts: ReturnType<typeof useHubData>["counts"], page: HubPage, xero: { known: boolean; connected: boolean }) {
  // Deposit due lists JOBS still to invoice, not invoices: its footer and first column say so.
  const copy = seg === "depositdue" ? { ...TAB_COPY[tab], noun: "jobs", bulkNoun: "job", itemHeader: "Job" } : TAB_COPY[tab];
  const moneyVisible = page?.moneyVisible === true;
  return {
    noun: copy.noun,
    bulkNoun: copy.bulkNoun,
    searchPlaceholder: copy.search,
    itemHeader: copy.itemHeader,
    segments: hubSegments(tab, counts?.[tab] as Record<string, number> | undefined, { tab: counts?.approx[tab], depositdue: counts?.approx.depositdue }),
    filters: seg === "depositdue" ? [] : hubFilters(tab, { clients: page?.clients, xeroConnected: xero.connected }),
    columns: columnsOf(tab, seg, moneyVisible, xero.connected),
    subline: hubSubline(counts ? { quotes: counts.quotes, invoices: counts.invoices, approx: counts.approx } : undefined),
    headWords: hubHeadWords(tab, counts),
    notice: hubNotice(page, tab, xero.known, xero.connected),
    empty: { title: copy.empty, description: "Quotes and invoices raised from a job appear here." },
  };
}

/** The two default saved views per list (spec §9j): each is just a query string. */
const HUB_BUILT_INS = {
  quotes: [
    { id: "chase", name: "To chase", query: "seg=sent&sort=sent:asc" },
    { id: "expiring", name: "Expiring this week", query: "seg=sent&validity=7d" },
  ],
  invoices: [
    { id: "overdue", name: "Overdue", query: "seg=overdue" },
    { id: "unpaid", name: "Awaiting payment", query: "seg=issued" },
  ],
} as const;

/** The head's ⋯ (spec §9j): only what an existing action backs. */
function hubPageMenu(o: { tab: HubTab; exportable: boolean; onExport: () => void; onXeroSync?: () => void; onXeroSettings?: () => void }): ActionMenuSpec {
  const noun = o.tab === "quotes" ? "Quotes" : "Invoices";
  return {
    items: [
      ...(o.exportable ? [{ key: "export", label: `Export ${noun} (CSV)`, group: "reporting" as const, onSelect: o.onExport }] : []),
      ...(o.onXeroSync && o.tab === "invoices" ? [{ key: "xero-sync", label: "Xero sync…", group: "organise" as const, onSelect: o.onXeroSync }] : []),
      ...(o.onXeroSettings && o.tab === "invoices" ? [{ key: "xero-settings", label: "Xero settings", group: "organise" as const, onSelect: o.onXeroSettings }] : []),
    ],
  };
}

/** The sub line, then the four money words (under the head, above the strip). */
function HubSubline({ text, money, approx }: { text: React.ReactNode; money: HubMoney | undefined; approx?: Partial<Record<keyof HubMoney, boolean>> }) {
  return (
    <>
      {text}
      <span className="mt-3 block">
        <MoneyStrip money={money} approx={approx} />
      </span>
    </>
  );
}

function FinanceHubInner({ orgId }: { orgId: string | undefined }) {
  const tab: HubTab = parseHubTab(useSearchParams().get("tab"));
  const router = useRouter();
  const { state, setState, counts, page } = useHubData(orgId, tab);
  const canXeroManage = useCanDo("invoice", "xero_manage");
  const xero = useXeroIntegration();
  const { config } = useFormatters();
  const [pickerKind, setPickerKind] = React.useState<"quote" | "invoice" | null>(null);
  const [xeroSyncOpen, setXeroSyncOpen] = React.useState(false);
  const canXeroPush = useCanDo("invoice", "xero_push");
  const canNewInvoice = useCanDo("invoice", "create");
  const canNewQuote = useCanDo("invoice", "publish");
  const now = useStableNow();
  const actions = useHubActions({
    quotes: (tab === "quotes" ? (page?.items ?? []) : []) as unknown as QuoteSource[],
    invoices: (tab === "invoices" && page?.kind === "invoices" ? (page?.items ?? []) : []) as unknown as InvoiceSource[],
    xeroConnected: xero?.isConnected === true,
    now,
    timeZone: page?.timezone,
  });
  const list = hubListProps(tab, state.seg, counts, page, { known: xero !== undefined, connected: xero?.isConnected === true });
  const newMenu = buildFinanceNewMenu({
    onNewQuote: canNewQuote ? () => setPickerKind("quote") : undefined,
    onNewInvoice: canNewInvoice ? () => setPickerKind("invoice") : undefined,
  });
  const toRaise = page?.kind === "toRaise";
  const pageMenu = hubPageMenu({
    tab,
    exportable: !toRaise && (page?.items?.length ?? 0) > 0,
    onExport: () => {
      const items = (page?.items ?? []) as unknown[];
      if (tab === "quotes") downloadCsv(quotesCsv(items as QuoteSource[], page?.timezone), "quotes.csv");
      else downloadCsv(invoicesCsv(items as InvoiceSource[], page?.timezone), "invoices.csv");
      toast.success("Exported the rows on this page");
    },
    onXeroSync: (canXeroManage || canXeroPush) && xero?.isConnected ? () => setXeroSyncOpen(true) : undefined,
    onXeroSettings: canXeroManage && xero?.isConnected ? () => router.push("/settings/xero") : undefined,
  });

  return (
    <div className="space-y-5">
      <ListPage
        key={tab}
        spec={specFor(tab)}
        title="Finance"
        itemSortKey="number"
        rows={rowsOf(tab, page, actions, page?.timezone, config, (id) => router.push(`/projects/${id}?tab=finance`))}
        total={page?.total ?? 0}
        loading={page === undefined}
        primary={newMenu.items.length > 0 ? { label: "+ New", menu: newMenu } : undefined}
        pageMenu={pageMenu}
        columnsKey={`finance-${tab}`}
        toolbarExtra={<UrlSavedViewsMenu tableId={`finance-${tab}`} spec={specFor(tab)} state={state} setState={setState} builtIns={[...HUB_BUILT_INS[tab]]} />}
        bulk={toRaise ? undefined : tab === "quotes" ? actions.quoteBulk : actions.invoiceBulk}
        {...list}
        subline={<HubSubline text={list.subline} money={counts?.money as HubMoney | undefined} approx={counts?.approx.words} />}
      />
      {actions.dialogs}
      <XeroSyncDialog open={xeroSyncOpen} onOpenChange={setXeroSyncOpen} tenantName={xero?.tenantName} counts={counts?.xero} approx={counts?.approx.invoices === true} />
      {pickerKind ? <JobPickerDialog key={pickerKind} open onOpenChange={(o) => !o && setPickerKind(null)} orgId={orgId} kinds={[pickerKind]} /> : null}
    </div>
  );
}
