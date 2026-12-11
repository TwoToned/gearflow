import type { Whereabouts } from "@/lib/asset-whereabouts";

/**
 * The asset page's Now card as words (record cards, 2026-12-11): ONE sentence for where the unit is
 * (`Out on Active End Of Year Concert`), the lateness when it is late (`6 days overdue`, amber), the quiet facts it
 * rests on (`260701 · due back 5 Dec 2026`) and the job it names. Pure: where the unit is comes from
 * `whereaboutsOf` (the header's dot-word and the rail read the same), lateness from `daysOverdueBack` (the health
 * checklist's own rule), passed in, so the card can never disagree with either. Nothing here is stored.
 *
 * The header already names the model, category and place, so none of them is repeated here.
 */
export interface AssetNow {
  headline: string;
  /** `6 days overdue` while a unit out on a job is past its due-back day; null otherwise. */
  late: string | null;
  /** The headline's tone: red for a unit that can't be found, muted for one that has left the fleet. */
  tone: "ink" | "out" | "muted";
  /** The quiet facts under the headline, joined with ` · `. */
  detail: string[];
  /** The job the headline names (deployed, sold), so the card can link to it. */
  job: { projectId: string; name: string } | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Statuses that have left the fleet read muted; a missing unit reads red. */
const STATUS_TONE: Record<string, AssetNow["tone"]> = { LOST: "out", RETIRED: "muted", SOLD: "muted" };
const STATUS_HEADLINE: Record<string, string> = { LOST: "Missing" };

interface NowOpts {
  /** `daysOverdueBack(dueBackAt, now)` for a unit still out; 0 otherwise. */
  lateDays: number;
  /** The unit's due-back day, already formatted (`5 Dec 2026`), or null. */
  dueBack: string | null;
  statusLabel: (status: string) => string;
}

function deployedWords(job: { projectId: string; name: string; number: string }, o: NowOpts): AssetNow {
  const late = o.lateDays > 0;
  const due = o.dueBack ? `${late ? "was due" : "due back"} ${o.dueBack}` : null;
  return {
    headline: `Out on ${job.name}`,
    late: late ? `${plural(o.lateDays, "day")} overdue` : null,
    tone: "ink",
    detail: due ? [job.number, due] : [job.number],
    job: { projectId: job.projectId, name: job.name },
  };
}

export function assetNowWords(w: Whereabouts, o: NowOpts): AssetNow {
  switch (w.kind) {
    case "deployed":
      return deployedWords(w.job, o);
    case "sold":
      return { headline: `Sold on ${w.job.name}`, late: null, tone: "muted", detail: [w.job.number], job: { projectId: w.job.projectId, name: w.job.name } };
    case "maintenance":
      return { headline: "In maintenance", late: null, tone: "ink", detail: [], job: null };
    case "available":
      return { headline: "In the building", late: null, tone: "ink", detail: [], job: null };
    case "status":
      return { headline: STATUS_HEADLINE[w.status] ?? o.statusLabel(w.status), late: null, tone: STATUS_TONE[w.status] ?? "ink", detail: [], job: null };
  }
}
