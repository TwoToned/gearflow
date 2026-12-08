/**
 * The client name a job ROW prints under its title, or `undefined` when it adds nothing.
 *
 * Many jobs are named after their client (a band hiring for its own gig: job "The Romeos Band",
 * client "The Romeos Band"), so a row printing both says the same words twice and the second copy
 * is the one a narrow column truncates. A row hides the client only when it repeats the job's own
 * name (trimmed, case-insensitive); a labelled fact (`Client: …` in a sheet or record) always
 * prints it. Pure: shared by the Jobs list and the Schedule's rows, cards and day sheet.
 */
export function clientUnderJob(jobName: string | null | undefined, clientName: string | null | undefined): string | undefined {
  const client = clientName?.trim();
  if (!client) return undefined;
  return client.toLocaleLowerCase() === (jobName ?? "").trim().toLocaleLowerCase() ? undefined : client;
}
