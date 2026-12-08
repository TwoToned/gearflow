"use client";

import { useState } from "react";
import { toast } from "sonner";

import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useStableNow } from "@/hooks/use-stable-now";
import { useQuoteWrites } from "@/hooks/use-quote-writes";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { api } from "../../../../convex/_generated/api";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { financePositionTiles, type PositionTile, type PositionTileAction } from "@/lib/finance-position";
import { clientDepositPercent, deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { intentStyles } from "@/lib/status-colors";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusWord } from "@/components/ui/status-word";
import { CanDo } from "@/components/auth/permission-gate";
import { SendQuoteDialog } from "@/components/projects/finance/send-quote-dialog";
import { AcceptQuoteDialog } from "@/components/projects/finance/accept-quote-dialog";
import { RecordPaymentDialog } from "@/components/projects/finance/record-payment-dialog";
import { CreatePartialInvoiceDialog } from "@/components/projects/finance/create-partial-invoice-dialog";
import { InvoiceMenu } from "@/components/projects/finance/invoice-menu";
import { useCreateRemainingInvoice } from "@/components/projects/finance/use-create-remaining-invoice";

/**
 * The position in four tiles at the top of the Finance tab (UX Phase 10, spec
 * §8b): Quote · Invoiced · Paid · Margin ex GST. Every figure is derived by
 * `financePositionTiles` from the same subscriptions the strips below hold
 * (Convex dedupes identical queries), so a tile can never disagree with its
 * strip. Each tile carries the NEXT ACTION as a button that opens the same
 * dialog the strip does (`Send quote vN`, `Mark accepted`, `Create quote vN+1`,
 * `Invoice ▾`, `Record payment`): no second write path, only a second entry.
 * Actions are absent while a historical version is on screen.
 *
 * The Margin tile exists only when the server sent a margin: `null` is absent
 * (owner ruling 2026-11-24), never a `$0`.
 */
type TilesProps = {
  projectId: string;
  orgId: string | undefined;
  clientId?: string | null;
  projectNumber?: string;
  projectStatus?: string | null;
  subtotal?: number | null;
  total: number | null;
  taxAmount: number | null;
  /** The ONE margin, ex GST; `null`/`undefined` = the caller does not see job cost. */
  margin: number | null | undefined;
};

type QuotesRead = NonNullable<ReturnType<typeof useAuthedQuery<typeof api.quotes.listForProject>>>;
type RevisionRead = NonNullable<ReturnType<typeof useAuthedQuery<typeof api.quotes.revisionStateForProject>>>;

/** The live quote as the tiles read it: sent/accepted facts from its row, or a bare draft. */
function liveQuoteInput(revision: RevisionRead, liveDoc: QuotesRead[number] | undefined) {
  if (revision.liveQuote) {
    const frozenTotal = (liveDoc?.snapshot as { total?: number } | null | undefined)?.total ?? null;
    return {
      version: revision.liveQuote.version,
      status: revision.liveQuote.status,
      validUntil: revision.liveQuote.validUntil,
      frozenTotal,
      acceptedAt: liveDoc?.acceptedAt ?? null,
      acceptanceRef: liveDoc?.acceptanceRef ?? null,
    };
  }
  return revision.draftQuoteId ? { version: revision.liveRevision, status: "DRAFT", validUntil: null } : null;
}

type Reads = {
  invoices: InvoiceLike[];
  revision: RevisionRead;
  quotes: QuotesRead;
  client: Parameters<typeof clientDepositPercent>[0];
  now: number;
};

/**
 * The reads the four tiles and their actions share with the strips (Convex dedupes
 * identical queries). `null` while any is loading. The client's deposit default is
 * read the way the ledger and the Overview card read it: never a second copy of the setting.
 */
function usePositionReads({ projectId, orgId, clientId }: TilesProps): Reads | null {
  const now = useStableNow();
  const invoices = useAuthedQuery(api.invoices.listForProject, orgId ? { orgId, projectId } : "skip");
  const revision = useAuthedQuery(api.quotes.revisionStateForProject, orgId ? { orgId, projectId, now } : "skip");
  const quotes = useAuthedQuery(api.quotes.listForProject, orgId ? { orgId, projectId, now } : "skip");
  const client = useAuthedQuery(api.clients.getById, clientId ? { id: clientId } : "skip");
  const clientLoading = !!clientId && client === undefined;
  if (invoices === undefined || revision === undefined || quotes === undefined || clientLoading) return null;
  return { invoices: invoices as InvoiceLike[], revision, quotes, client, now };
}

/** The tile facts, and what each tile's action needs to host its dialog. */
function positionData(p: TilesProps, r: Reads) {
  const depositPercent = clientDepositPercent(r.client);
  const invoicing = deriveInvoicingState(r.invoices, depositPercent, p.total, r.now);
  const liveDoc = r.revision.liveQuote ? r.quotes.find((q) => q.id === r.revision.liveQuote?.id) : undefined;
  const tiles = financePositionTiles({
    liveQuote: liveQuoteInput(r.revision, liveDoc),
    invoicing,
    total: p.total,
    margin: p.margin,
    revenueExGst: p.total != null && p.taxAmount != null ? p.total - p.taxAmount : null,
    draftInvoiceCount: r.invoices.filter((i) => i.status === "DRAFT").length,
    now: r.now,
    money: formatCurrency,
    date: (ms) => formatDate(new Date(ms)),
  });
  const host: TileHost = {
    projectId: p.projectId,
    orgId: p.orgId,
    clientId: p.clientId,
    projectNumber: p.projectNumber,
    projectStatus: p.projectStatus,
    subtotal: p.subtotal ?? null,
    total: p.total,
    taxAmount: p.taxAmount,
    liveQuote: r.revision.liveQuote ?? null,
    liveRevision: r.revision.liveRevision,
    revision: r.revision.revision,
    quoteLabel: liveDoc?.label ?? r.quotes.find((q) => q.id === r.revision.draftQuoteId)?.label,
    invoicing,
    depositPercent,
  };
  return { tiles, host };
}

function usePositionData(p: TilesProps) {
  const reads = usePositionReads(p);
  return reads ? positionData(p, reads) : null;
}

export function PositionTiles({ readOnly = false, ...props }: TilesProps & {
  /** A historical version is on screen: no tile offers a write. */
  readOnly?: boolean;
}) {
  const data = usePositionData(props);
  if (!data) return <div className="h-16" aria-hidden="true" />;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4" aria-label="Finance position">
      {data.tiles.map((t) => (
        <Tile key={t.key} tile={t}>
          {!readOnly && t.action ? <TileAction action={t.action} host={data.host} /> : null}
        </Tile>
      ))}
    </dl>
  );
}

/**
 * `$784.71 of $3,138.85`: the figure large, the `of …` reference smaller and muted on
 * the same line (the prototype's `.num` + `.t-micro.muted`). At every width it WRAPS
 * between the two rather than truncating: money is never cut off (a narrow 4-up row
 * once printed `$4,295.67 of $4,2…`). Presentation only: the words are `financePositionTiles`'.
 */
export function TileHeadline({ headline }: { headline: string }) {
  const at = headline.indexOf(" of ");
  const figure = at > 0 ? headline.slice(0, at) : headline;
  const reference = at > 0 ? headline.slice(at + 1) : null;
  return (
    <dd className="text-[20px] font-semibold leading-tight tabular-nums text-ink">
      <span className="whitespace-nowrap">{figure}</span>
      {reference ? (
        <>
          {" "}
          <span className="whitespace-nowrap text-caption font-normal text-muted">{reference}</span>
        </>
      ) : null}
    </dd>
  );
}

function Tile({ tile: t, children }: { tile: PositionTile; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="t-overline text-faint">{t.label}</dt>
      <TileHeadline headline={t.headline} />
      {t.pill ? (
        <dd>
          <StatusWord status={{ label: t.pill.label, intent: t.pill.intent }} />
        </dd>
      ) : null}
      {t.bar ? (
        <dd aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-full bg-line">
          <span className={cn("block h-full rounded-full", intentStyles[t.bar.intent].dot)} style={{ width: `${t.bar.pct}%` }} />
        </dd>
      ) : null}
      {t.detail ? <dd className={cn("text-caption", t.tone === "error" ? "text-red-text" : "text-muted")}>{t.detail}</dd> : null}
      {children ? <dd className="mt-1">{children}</dd> : null}
    </div>
  );
}

interface TileHost {
  projectId: string;
  orgId: string | undefined;
  clientId?: string | null;
  projectNumber?: string;
  projectStatus?: string | null;
  subtotal: number | null;
  total: number | null;
  taxAmount: number | null;
  liveQuote: { id: string; version: number; status: string } | null;
  liveRevision: number;
  revision: number;
  quoteLabel?: string;
  invoicing: ReturnType<typeof deriveInvoicingState>;
  depositPercent: number;
}

type OpenDialog = "send" | "accept" | "payment" | "partial" | null;

/** The `Invoice ▾` tile action: the same menu the strip has, and its partial-invoice dialog. */
function InvoiceTileAction({ host }: { host: TileHost }) {
  const [open, setOpen] = useState<OpenDialog>(null);
  const createRemaining = useCreateRemainingInvoice(host.projectId, host.clientId);
  return (
    <>
      <InvoiceMenu
        state={host.invoicing}
        depositPercent={host.depositPercent}
        variant="line"
        onPartial={() => setOpen("partial")}
        onRemaining={() => void createRemaining(host.invoicing.remainingStep)}
      />
      {open === "partial" && host.clientId ? (
        <CreatePartialInvoiceDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          projectId={host.projectId}
          clientId={host.clientId}
          defaultDepositPercent={host.depositPercent}
          projectTotal={host.total ?? 0}
          remainingAmount={host.invoicing.notYetInvoiced ?? 0}
        />
      ) : null}
    </>
  );
}

/** The dialog a quote / payment tile action opened; closed until `open` names it. */
function TileDialogs({ open, onClose, host }: { open: OpenDialog; onClose: () => void; host: TileHost }) {
  const unpaid = host.invoicing.firstUnpaidIssued;
  const onOpenChange = (o: boolean) => !o && onClose();
  if (open === "send") {
    return (
      <SendQuoteDialog
        open
        onOpenChange={onOpenChange}
        projectId={host.projectId}
        projectNumber={host.projectNumber ?? ""}
        orgId={host.orgId}
        clientId={host.clientId}
        revision={host.liveRevision}
        currentLabel={host.quoteLabel}
        subtotal={host.subtotal}
        taxAmount={host.taxAmount}
        total={host.total}
        projectStatus={host.projectStatus}
        targetVersion={null}
      />
    );
  }
  if (open === "accept" && host.liveQuote) {
    return (
      <AcceptQuoteDialog
        open
        onOpenChange={onOpenChange}
        quoteId={host.liveQuote.id}
        version={host.liveQuote.version}
        isExpired={host.liveQuote.status === "EXPIRED"}
      />
    );
  }
  if (open === "payment" && unpaid) {
    return (
      <RecordPaymentDialog
        open
        onOpenChange={onOpenChange}
        invoiceId={unpaid.id}
        invoiceNumber={unpaid.invoiceNumber ?? unpaid.id}
        balanceRemaining={unpaid.total - (unpaid.amountPaid ?? 0)}
      />
    );
  }
  return null;
}

const DIALOG_FOR_ACTION: Partial<Record<PositionTileAction, OpenDialog>> = {
  "send-quote": "send",
  "accept-quote": "accept",
  "record-payment": "payment",
};

/**
 * One tile's next-action button. Each action hosts the SAME existing dialog /
 * write the strips use (the strips keep their own copies of those dialogs; both
 * are closed until opened), so the tile adds an entry point, never a rule.
 */
function TileAction({ action, host }: { action: { key: PositionTileAction; label: string }; host: TileHost }) {
  const [open, setOpen] = useState<OpenDialog>(null);
  const quoteWrites = useQuoteWrites();
  const newVersion = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(host.projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });
  if (action.key === "invoice") return <InvoiceTileAction host={host} />;

  const gate = action.key === "record-payment" ? "record_payment" : "publish";
  const dialog = DIALOG_FOR_ACTION[action.key];
  const onClick = () => (dialog ? setOpen(dialog) : newVersion.mutate(undefined));
  return (
    <>
      <CanDo resource="invoice" action={gate}>
        <Button type="button" variant="line" size="sm" loading={newVersion.isPending} onClick={onClick}>
          {action.label}
        </Button>
      </CanDo>
      <TileDialogs open={open} onClose={() => setOpen(null)} host={host} />
    </>
  );
}
