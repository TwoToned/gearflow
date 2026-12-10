"use client";

/** One muted line under the table (only when there is something to say), and the two print links on the right (spec §9.2). */
export function JobFooter({ text, onPullSlip, onCaseLabels }: { text: string | null; onPullSlip: () => void; onCaseLabels?: () => void }) {
  const link = "text-caption text-muted underline-offset-2 hover:text-ink hover:underline";
  return (
    <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3" data-testid="job-footer">
      {text && <span className="text-caption text-muted">{text}</span>}
      <span className="flex-1" />
      <span className="hidden items-center gap-2 md:flex">
        <button type="button" className={link} onClick={onPullSlip}>Print pull slip</button>
        {onCaseLabels && (
          <>
            <span aria-hidden="true" className="text-muted">·</span>
            <button type="button" className={link} onClick={onCaseLabels}>Case labels</button>
          </>
        )}
      </span>
    </footer>
  );
}
