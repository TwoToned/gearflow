/**
 * A list row's second line must not repeat its first. Many records are named after the person or company behind them
 * (job "The Romeos Band" for client "The Romeos Band"; client "Adam Player" whose contact is Adam Player), so a row
 * printing both says the same words twice, and the copy is the one a narrow column truncates. A ROW drops the repeat;
 * a labelled fact (`Client: …` in a sheet, a record's Contacts) always prints it. Pure, shared by every list.
 */

/** `text`, or `undefined` when it is blank or only repeats `name` (trimmed, case-insensitive). */
export function unlessSameName(text: string | null | undefined, name: string | null | undefined): string | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  return t.toLocaleLowerCase() === (name ?? "").trim().toLocaleLowerCase() ? undefined : t;
}

/** The client a job row prints under its title: the Jobs list, the Finance hub's Job cell, the Schedule's rows. */
export function clientUnderJob(jobName: string | null | undefined, clientName: string | null | undefined): string | undefined {
  return unlessSameName(clientName, jobName);
}
