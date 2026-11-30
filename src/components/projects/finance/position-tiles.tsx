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
export function PositionTiles({
  projectId,
  orgId,
  clientId,
  projectNumber,
  projectStatus,
  subtotal,
  total,
  taxAmount,
  margin,
  readOnly = false,
}: {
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
  /** A historical version is on screen: no tile offers a write. */
  readOnly?: boolean;
}) {
  const now = useStableNow();
  const invoices = useAuthedQuery(api.invoices.listForProject, orgId ? { orgId, projectId } : "skip");
  const revision = useAuthedQuery(api.quotes.revisionStateForProject, orgId ? { orgId, projectId, now } : "skip");
  const quotes = useAuthedQuery(api.quotes.listForProject, orgId ? { orgId, projectId, now } : "skip");
  // The client's own deposit default, read the same way the ledger and the
  // Overview card read it (one subscription, deduped): never a second copy of the setting.
  const client = useAuthedQuery(api.clients.getById, clientId ? { id: clientId } : "skip");
  if (invoices === undefined || revision === undefined || quotes === undefined || (clientId && client === undefined)) {
    return <div className="h-16" aria-hidden="true" />;
  }

  const depositPercent = clientDepositPercent(client);
  const invoicing = deriveInvoicingState(invoices as InvoiceLike[], depositPercent, total, now);
  const liveDoc = revision.liveQuote ? quotes.find((q) => q.id === revision.liveQuote?.id) : undefined;
  const frozenTotal = (liveDoc?.snapshot as { total?: number } | null | undefined)?.total ?? null;
  const tiles = financePositionTiles({
    liveQuote: revision.liveQuote
      ? {
          version: revision.liveQuote.version,
          status: revision.liveQuote.status,
          validUntil: revision.liveQuote.validUntil,
          frozenTotal,
          acceptedAt: liveDoc?.acceptedAt ?? null,
          acceptanceRef: liveDoc?.acceptanceRef ?? null,
        }
      : revision.draftQuoteId
        ? { version: revision.liveRevision, status: "DRAFT", validUntil: null }
        : null,
    invoicing,
    total,
    margin,
    revenueExGst: total != null && taxAmount != null ? total - taxAmount : null,
    draftInvoiceCount: (invoices as InvoiceLike[]).filter((i) => i.status === "DRAFT").length,
    now,
    money: formatCurrency,
    date: (ms) => formatDate(new Date(ms)),
  });

  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4" aria-label="Finance position">
        {tiles.map((t) => (
          <Tile key={t.key} tile={t}>
            {!readOnly && t.action ? (
              <TileAction
                action={t.action}
                host={{
                  projectId,
                  orgId,
                  clientId,
                  projectNumber,
                  projectStatus,
                  subtotal: subtotal ?? null,
                  total,
                  taxAmount,
                  liveQuote: revision.liveQuote ?? null,
                  liveRevision: revision.liveRevision,
                  revision: revision.revision,
                  quoteLabel: liveDoc?.label ?? quotes.find((q) => q.id === revision.draftQuoteId)?.label,
                  invoicing,
                  depositPercent,
                }}
              />
            ) : null}
          </Tile>
        ))}
      </dl>
    </>
  );
}

function Tile({ tile: t, children }: { tile: PositionTile; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="t-overline text-fg-4">{t.label}</dt>
      <dd className="truncate text-[20px] font-semibold leading-tight tabular-nums text-ink">{t.headline}</dd>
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
      {t.detail ? <dd className={cn("text-caption", t.tone === "error" ? "text-error" : "text-muted")}>{t.detail}</dd> : null}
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

/**
 * One tile's next-action button. Each action hosts the SAME existing dialog /
 * write the strips use (the strips keep their own copies of those dialogs; both
 * are closed until opened), so the tile adds an entry point, never a rule.
 */
function TileAction({ action, host }: { action: { key: PositionTileAction; label: string }; host: TileHost }) {
  const [open, setOpen] = useState<"send" | "accept" | "payment" | "partial" | null>(null);
  const quoteWrites = useQuoteWrites();
  const createRemaining = useCreateRemainingInvoice(host.projectId, host.clientId);
  const newVersion = useServerMutation({
    mutationFn: () => quoteWrites.newVersion(host.projectId),
    onSuccess: (r) => toast.success(`Started quote v${r.version}`),
    onError: (e) => toast.error(e.message),
  });
  const unpaid = host.invoicing.firstUnpaidIssued;

  if (action.key === "invoice") {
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

  const gate = action.key === "record-payment" ? "record_payment" : "publish";
  const onClick = () => {
    if (action.key === "send-quote") setOpen("send");
    else if (action.key === "accept-quote") setOpen("accept");
    else if (action.key === "record-payment") setOpen("payment");
    else newVersion.mutate(undefined);
  };
  return (
    <>
      <CanDo resource="invoice" action={gate}>
        <Button type="button" variant="line" size="sm" loading={newVersion.isPending} onClick={onClick}>
          {action.label}
        </Button>
      </CanDo>
      {open === "send" ? (
        <SendQuoteDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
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
      ) : null}
      {open === "accept" && host.liveQuote ? (
        <AcceptQuoteDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          quoteId={host.liveQuote.id}
          version={host.liveQuote.version}
          isExpired={host.liveQuote.status === "EXPIRED"}
        />
      ) : null}
      {open === "payment" && unpaid ? (
        <RecordPaymentDialog
          open
          onOpenChange={(o) => !o && setOpen(null)}
          invoiceId={unpaid.id}
          invoiceNumber={unpaid.invoiceNumber ?? unpaid.id}
          balanceRemaining={unpaid.total - (unpaid.amountPaid ?? 0)}
        />
      ) : null}
    </>
  );
}
