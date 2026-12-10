/**
 * The facts line on a quote revision row (spec §8b): `sent 4 Nov to Priya Shah
 * · accepted 6 Nov · ref PO 77812`, or `never sent` for a draft that has no
 * send history. Pure and locale-free: the caller formats dates. A recalled
 * draft (sent once, now a draft again) is NOT "never sent" — it keeps its sent
 * date, which the client may still be holding.
 */
export function quoteFactsLine(
  quote: {
    effectiveStatus: string;
    sentAt?: number | null;
    publishedAt?: number | null;
    acceptedAt?: number | null;
    acceptanceRef?: string | null;
    recalledAt?: number | null;
  },
  recipientName: string | undefined,
  fmt: (ms: number) => string,
): string {
  const sentAt = quote.sentAt ?? quote.publishedAt ?? null;
  if (sentAt == null) return quote.effectiveStatus === "DRAFT" ? "never sent" : "";
  const parts = [`sent ${fmt(sentAt)}${recipientName ? ` to ${recipientName}` : ""}`];
  // A recalled revision reads `Draft` beside its sent date: say why (`sent 10 Dec · recalled 10 Dec`).
  if (quote.recalledAt != null) parts.push(`recalled ${fmt(quote.recalledAt)}`);
  if (quote.acceptedAt != null) parts.push(`accepted ${fmt(quote.acceptedAt)}`);
  if (quote.acceptanceRef) parts.push(`ref ${quote.acceptanceRef}`);
  return parts.join(" · ");
}
