"use client";
// use-client: interactive — routes readiness fixes to tabs/pages (R-8.1.1)

import { useReadinessFix } from "@/components/projects/use-readiness-fix";
import { useProjectReadiness } from "@/hooks/use-project-readiness";
import { useStableNow } from "@/hooks/use-stable-now";
import { readinessVerdict, type ReadinessVerdict } from "@/lib/job-readiness-verdict";
import { jobNow, type JobNowInput } from "@/lib/job-now";
import { formatWeekdayDayMonth } from "@/lib/formatters";
import type { ProjectContextProject } from "@/lib/project-context";
import type { JobTabTarget } from "@/lib/job-tabs";
import { NowCard, type NowCardJob } from "./now-card";
import { ReadinessSection } from "./readiness-section";
import { quoteDetailWords, useQuoteView, type QuoteView } from "./quote-card";
import { useInvoicingView, type InvoicingView } from "./invoicing-card";
import { OverviewFacts, OverviewRecent } from "./context-cards";
import { CardStack } from "@/components/ui/record-cards/card";

export interface OverviewTabProject extends ProjectContextProject {
  projectNumber: string;
  /** The job's name, so its Recent says `the job` rather than naming itself. */
  name?: string | null;
  status: string;
  clientId?: string | null;
  subtotal?: number | null;
  taxAmount?: number | null;
  total?: number | null;
}

const dayLabel = (d: string | null | undefined) => (d ? formatWeekdayDayMonth(new Date(d)) : null);

/** `jobNow`'s input from the Overview's own reads (nothing re-derived here). */
function nowInput(
  project: OverviewTabProject,
  quote: QuoteView | null,
  money: InvoicingView | "no-client" | null,
  verdict: ReadinessVerdict | null,
  clock: number,
): JobNowInput {
  return {
    status: project.status,
    clientName: clientNameOf(project, money),
    quote: quote ? { liveStatus: quote.live ? quote.status : null, hasOpenDraft: quote.hasOpenDraft, detail: quoteDetailWords(quote, clock) } : null,
    money: money === "no-client" || money === null ? money : { state: money.state, words: money.words },
    verdict,
    startLabel: dayLabel(project.rentalStartDate),
    endLabel: dayLabel(project.rentalEndDate),
  };
}

/** Who the Now card names: the job's client, or `null` when it has none (so it says to add one). */
function clientNameOf(project: OverviewTabProject, money: InvoicingView | "no-client" | null): string | null {
  if (!project.clientId) return null;
  const fromInvoicing = money && money !== "no-client" ? money.clientName : undefined;
  return project.client?.name ?? fromInvoicing ?? "the client";
}

function nowCardJob(projectId: string, orgId: string, project: OverviewTabProject): NowCardJob {
  return {
    projectId,
    orgId,
    projectNumber: project.projectNumber,
    clientId: project.clientId ?? null,
    status: project.status,
    subtotal: project.subtotal ?? null,
    taxAmount: project.taxAmount ?? null,
    total: project.total ?? null,
  };
}

/**
 * The job's home (approved direction A, "Verdict and one next step"): the Now card (where the job is, in one
 * sentence, and its one next step), `Before the gear leaves` (the readiness checklist), When · Where · Who · Money,
 * then Recent folded to one line. No tile strip and no margin: each figure lives on the tab that owns it
 * (FEATUREDOCS/69's keep · move · remove table). A template has no Now, readiness, money or activity: only its facts.
 *
 * Every read happens ONCE here and is handed down, so the Now card and the facts can't disagree: readiness
 * (`useProjectReadiness`, whose double-booking read is one-shot per mount), the quote, and the invoicing.
 */
export function OverviewTab({
  projectId,
  orgId,
  project,
  isTemplate,
  onOpenTab,
  onOpenDiscussion,
  onNowPrimaryShown,
}: {
  projectId: string;
  orgId: string | undefined;
  project: OverviewTabProject;
  isTemplate: boolean;
  onOpenTab: (tab: JobTabTarget) => void;
  onOpenDiscussion: () => void;
  /** Told whether the Now card is showing its red primary verb, so the page can quiet the header's `Advance to …`. */
  onNowPrimaryShown?: (shown: boolean) => void;
}) {
  const live = !isTemplate;
  const onFix = useReadinessFix(projectId, onOpenTab, onOpenDiscussion);
  const openFinance = () => onOpenTab("finance");
  const openLogistics = () => onOpenTab("labour");
  // Frozen at mount: it only feeds DERIVED reads (quote expiry, overdue invoices), never a ticking query arg.
  const clock = useStableNow();
  const total = project.total ?? null;

  const { checks } = useProjectReadiness(projectId, orgId, live, project.status);
  const verdict = checks ? readinessVerdict(checks, project.status) : null;
  const quote = useQuoteView(projectId, orgId, total, clock, live);
  const money = useInvoicingView(projectId, orgId, project.clientId, total, clock, live);

  const now = live ? jobNow(nowInput(project, quote, money, verdict, clock)) : null;

  return (
    <CardStack className="max-w-[1080px]">
      {live && orgId ? (
        <NowCard job={nowCardJob(projectId, orgId, project)} now={now} quote={quote} money={money} clock={clock} onFix={onFix} onOpenFinance={openFinance} onPrimaryShown={onNowPrimaryShown} />
      ) : null}
      {live && <ReadinessSection verdict={verdict} onFix={onFix} />}
      <OverviewFacts
        projectId={projectId}
        orgId={orgId}
        project={project}
        isTemplate={isTemplate}
        quote={quote}
        money={money}
        onOpenLogistics={openLogistics}
        onOpenFinance={openFinance}
      />
      {live && <OverviewRecent projectId={projectId} orgId={orgId} self={{ number: project.projectNumber, name: project.name }} onOpenDiscussion={onOpenDiscussion} />}
    </CardStack>
  );
}
