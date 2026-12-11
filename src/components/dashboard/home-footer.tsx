"use client";

import { useId, useState } from "react";
import { CardTextLink } from "@/components/ui/record-cards/card";
import { SetupPanelBody, useSetupPanel } from "@/components/dashboard/setup-panel";
import type { HomeData } from "@/components/dashboard/use-home-data";
import { useActivationMilestoneAnalytics } from "@/hooks/use-activation-milestones";
import { DASHBOARD_LINKS, canOpenLink } from "@/lib/dashboard-links";
import { crewBookedWords, recentReturnsWords } from "@/lib/home-words";
import { cn, focusRing } from "@/lib/utils";

/** A footer item on a phone stacks as its own 44px line. */
const phoneLine = (compact: boolean) => cn(compact && "flex min-h-11 items-center");

/** `9 returns in the last 3 days ›`, opening Activity when the role can; plain words otherwise. */
function ReturnsItem({ words, data, compact }: { words: string; data: HomeData; compact: boolean }) {
  if (!canOpenLink(DASHBOARD_LINKS.activity, data.permissions)) return <span className={phoneLine(compact)}>{words}</span>;
  return (
    <CardTextLink href={DASHBOARD_LINKS.activity.href} title={DASHBOARD_LINKS.activity.tip} className={cn("self-start font-normal text-muted hover:text-ink", phoneLine(compact))}>
      {words} ›
    </CardTextLink>
  );
}

/** `Finish setup · 1 of 4 ›`: folds and unfolds the setup rows under the footer. */
function SetupToggle({ setup, open, onToggle, panelId, compact }: {
  setup: ReturnType<typeof useSetupPanel>;
  open: boolean;
  onToggle: () => void;
  panelId: string;
  compact: boolean;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className={cn("tap-area rounded-sm text-left text-muted hover:text-ink hover:underline", compact && "min-h-11", focusRing)}
    >
      {setup.title} · {setup.done} of {setup.items.length} {open ? "‹" : "›"}
    </button>
  );
}

/**
 * Home's quiet footer (Home B): `Finish setup · 6 of 8 ›` while setup is unfinished (it unfolds the setup rows in
 * place, Dismiss with Undo included), `6 crew booked`, and `9 returns in the last 3 days ›`. Each item is absent
 * while it has nothing to say; with none, the footer is absent.
 */
export function HomeFooter({ data, orgId, compact }: { data: HomeData; orgId: string | undefined; compact: boolean }) {
  const setup = useSetupPanel(orgId);
  // D4 (#1108): milestone analytics report while Home is open, whether or not the setup item shows.
  useActivationMilestoneAnalytics(orgId);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const crew = crewBookedWords(data.stats?.activeCrew);
  const returns = recentReturnsWords(data.returns);
  const showSetup = !setup.loading && setup.visible;
  if (![showSetup, crew, returns].some(Boolean)) return null;
  return (
    <footer className="border-t border-line pt-3 text-table-cell text-muted">
      <div className={cn("flex", compact ? "flex-col items-start gap-1" : "flex-wrap items-center gap-x-6 gap-y-2")}>
        {showSetup && <SetupToggle setup={setup} open={open} onToggle={() => setOpen((o) => !o)} panelId={panelId} compact={compact} />}
        {crew && <span className={phoneLine(compact)}>{crew}</span>}
        {returns && <ReturnsItem words={returns} data={data} compact={compact} />}
      </div>
      {showSetup && open && <SetupPanelBody panel={setup} id={panelId} className="mt-4" />}
    </footer>
  );
}
