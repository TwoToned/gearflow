import type { ReadinessVerdict } from "@/lib/job-readiness-verdict";
import type { ReadinessFix } from "@/lib/project-readiness-checks";
import type { InvoicingState } from "@/lib/project-invoicing-state";
import type { InvoicingWords } from "@/lib/project-invoicing-words";

/**
 * The job Overview's `Now` card (approved direction A, "Verdict and one next step"): where the job is, in one
 * sentence, with the facts that sentence rests on and the ONE next step (a second, quieter verb at most).
 *
 * PURE and read-only. It invents no rule: the quote words come from the quote reads (`effectiveStatus`, the
 * frozen amount), the money from `deriveInvoicingState` / `invoicingMoneyWords`, prep from `readinessVerdict`
 * (so `unknown` is never "Ready"), and a readiness verb is the check's own `fix`. This only decides which of
 * those the job's phase puts first:
 *
 * - Enquiry → Quoted: the quote (send it, record the yes, or revise an expired / declined one);
 * - Awaiting payment, or an accepted quote: the money (record the payment, raise the deposit or the balance);
 * - Confirmed, Prepping: the readiness verdict and its first fix, or the warehouse when everything is clear;
 * - Out, On site: the state sentence and the return date;
 * - Returned → Invoiced: gear still out first, then any money left to collect or raise.
 *
 * `null` while an input the phase needs is still loading (the card says it is loading, never guesses).
 */

export type NowVerbKey =
  | "send-quote"
  | "accept-quote"
  | "copy-chase"
  | "new-version"
  | "record-payment"
  | "raise-deposit"
  | "raise-invoice"
  | "open-finance"
  | "fix"
  | "edit";

export interface NowVerb {
  key: NowVerbKey;
  label: string;
  /** For `fix`: where the readiness check's fix goes (the tab or page that owns it). */
  fix?: ReadinessFix;
}

export interface JobNow {
  headline: string;
  /** Prep is held by a blocker: the one place the card's headline is red. */
  held: boolean;
  detail: string | null;
  /** The headline is about a sent quote, so "this job no longer matches vN" belongs under it. */
  aboutQuote: boolean;
  primary: NowVerb | null;
  secondary: NowVerb | null;
}

interface JobNowQuote {
  /** The live revision's `effectiveStatus`, or `null` when nothing has been sent. */
  liveStatus: string | null;
  hasOpenDraft: boolean;
  /** `quoteDetailWords`: `v2 · $337.15 incl. GST · sent 10 Dec · valid until 9 Jan`. */
  detail: string;
}

interface JobNowMoney {
  state: InvoicingState;
  words: InvoicingWords;
}

export interface JobNowInput {
  status: string;
  /** The client's name, or `null` when the job has none. */
  clientName: string | null;
  quote: JobNowQuote | null;
  money: JobNowMoney | "no-client" | null;
  verdict: ReadinessVerdict | null;
  /** Formatted rental start / end (`Thu 31 Dec`), or null with no dates. */
  startLabel: string | null;
  endLabel: string | null;
}

const QUOTE_PHASE = new Set(["ENQUIRY", "QUOTING", "QUOTED"]);
const PREP_PHASE = new Set(["CONFIRMED", "PREPPING"]);
const OUT_PHASE = new Set(["CHECKED_OUT", "ON_SITE"]);
const BACK_PHASE = new Set(["RETURNED", "COMPLETED", "INVOICED"]);
const HALF_CENT = 0.005;

const verb = (key: NowVerbKey, label: string, fix?: ReadinessFix): NowVerb => (fix ? { key, label, fix } : { key, label });

function step(headline: string, detail: string | null, primary: NowVerb | null = null, secondary: NowVerb | null = null): JobNow {
  return { headline, held: false, detail, aboutQuote: false, primary, secondary };
}

/** An expired or declined quote moves on with a new version (or by sending the draft already open). */
function reviseVerb(quote: JobNowQuote): NowVerb {
  return quote.hasOpenDraft ? verb("send-quote", "Send the new version") : verb("new-version", "New version");
}

function quoteStep(client: string | null, quote: JobNowQuote | null): JobNow | null {
  if (client === null) return step("Add a client to quote this job", null, verb("edit", "Add a client"));
  if (!quote) return null;
  const about = (s: JobNow): JobNow => ({ ...s, aboutQuote: true });
  switch (quote.liveStatus) {
    case null:
      return step(`Send ${client} the quote`, quote.detail, verb("send-quote", "Send quote"));
    case "SENT":
      return about(step(`Waiting on ${client} to accept the quote`, quote.detail, verb("accept-quote", "Mark accepted"), verb("copy-chase", "Copy a chase")));
    case "EXPIRED":
      return about(step(`The quote to ${client} has expired`, quote.detail, reviseVerb(quote), verb("copy-chase", "Copy a chase")));
    case "DECLINED":
      return about(step(`${client} declined the quote`, quote.detail, reviseVerb(quote)));
    case "ACCEPTED":
      return null;
    default:
      return step(`Send ${client} the quote`, quote.detail, reviseVerb(quote));
  }
}

const moneyLine = (words: InvoicingWords) => [words.line, words.detail].filter(Boolean).join(" · ");

/** The money's one next step, or a settled sentence with no verb. */
function moneyStep(client: string | null, money: JobNowMoney | "no-client" | null): JobNow | null {
  if (money === null) return null;
  if (money === "no-client") return step("Add a client to invoice this job", null, verb("edit", "Add a client"));
  return invoicingStep(client ?? "the client", money);
}

function invoicingStep(who: string, { state, words }: JobNowMoney): JobNow {
  if (state.outstanding > HALF_CENT && state.firstUnpaidIssued) {
    return step(`Waiting on ${who} to pay`, moneyLine(words), verb("record-payment", "Record payment"));
  }
  if (state.liveInvoices.some((i) => i.status === "DRAFT")) {
    return step("Issue the draft invoice", words.next, verb("open-finance", "Open Finance"));
  }
  if (state.issuedInvoices.length === 0 && state.partialStep.kind === "DEPOSIT") {
    return step(`Invoice ${who} the deposit`, moneyLine(words), verb("raise-deposit", "Raise the deposit"), verb("raise-invoice", "Invoice in full"));
  }
  if (state.remainingStep.kind !== "NONE") {
    return step(`Invoice ${who} the balance`, words.next ?? moneyLine(words), verb("raise-invoice", "Raise the balance"));
  }
  return step(words.line, words.detail ?? (state.remainingStep.kind === "NONE" ? state.remainingStep.reason : null));
}

function fixVerb(verdict: ReadinessVerdict): NowVerb | null {
  const first = verdict.failing.find((c) => c.fix && c.actionLabel);
  return first?.fix && first.actionLabel ? verb("fix", first.actionLabel, first.fix) : null;
}

const WAREHOUSE = verb("fix", "Open in warehouse", { kind: "warehouse" });

function prepStep(status: string, verdict: ReadinessVerdict | null, startLabel: string | null): JobNow | null {
  if (!verdict) return null;
  const goesOut = startLabel ? `Gear goes out ${startLabel}` : "No rental dates yet";
  if (verdict.tone === "clear") {
    return step(status === "PREPPING" ? "Prep is under way" : verdict.headline, goesOut, WAREHOUSE);
  }
  const held = verdict.tone === "held";
  return { ...step(verdict.headline, held ? verdict.lead : goesOut, fixVerb(verdict)), held };
}

function outStep(verdict: ReadinessVerdict | null, endLabel: string | null): JobNow | null {
  if (!verdict) return null;
  return step(verdict.headline, endLabel ? `Due back ${endLabel}` : null, fixVerb(verdict) ?? WAREHOUSE);
}

function backStep(client: string | null, verdict: ReadinessVerdict | null, money: JobNowMoney | "no-client" | null): JobNow | null {
  if (!verdict) return null;
  const gearOut = verdict.failing.find((c) => c.id === "gearOut");
  if (gearOut) return step(verdict.headline, gearOut.title, fixVerb({ ...verdict, failing: [gearOut] }));
  const owed = moneyStep(client, money);
  if (owed === null) return null;
  if (owed.primary) return owed;
  return step(verdict.headline, owed.detail ? `${owed.headline} · ${owed.detail}` : owed.headline);
}

export function jobNow(input: JobNowInput): JobNow | null {
  const { status, clientName, quote, money, verdict } = input;
  if (QUOTE_PHASE.has(status)) return quoteStep(clientName, quote) ?? (quote ? moneyStep(clientName, money) : null);
  if (status === "AWAITING_PAYMENT") return moneyStep(clientName, money);
  if (PREP_PHASE.has(status)) return prepStep(status, verdict, input.startLabel);
  if (OUT_PHASE.has(status)) return outStep(verdict, input.endLabel);
  if (BACK_PHASE.has(status)) return backStep(clientName, verdict, money);
  // Cancelled (or a status this table does not know): the state sentence, nothing to do.
  return verdict ? step(verdict.headline, null) : null;
}
