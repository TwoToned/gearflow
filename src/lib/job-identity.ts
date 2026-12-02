/**
 * The job page's PHONE header identity line (shell prototype `PAGES.job.sub`): `Equipment · Confirmed · 12 – 14 Nov`.
 * Pure, so the words and the date collapse are testable. The tab and status words come from their one owners
 * (`jobTabLabel`, `projectStatusLabels`); this only joins them.
 */
export function jobIdentityLine(parts: { tab: string; status: string; dates?: string | null }): string {
  return [parts.tab, parts.status, parts.dates].filter((p): p is string => !!p).join(" · ");
}
