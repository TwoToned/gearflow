import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";

/**
 * The smart scanner's words (FEATUREDOCS/12 "Smart scanner"): what the live card over the camera says about the
 * last scan, from the ONE lookup (`smartScan.lookup`). Pure, so the card and its tests read one copy. It only
 * WORDS the server's verdict; what a scan did is the scan pipeline's own strip entry (its tone wins when present).
 */
export type SmartScanResult = FunctionReturnType<typeof api.smartScan.lookup>;
export type SmartVerdict = SmartScanResult["verdict"];
export type SmartScanMode = "pick" | "loadout" | "returns" | "lookup";
export type CardTone = "success" | "warning" | "error" | "neutral" | "info";

export interface SmartCard {
  tone: CardTone;
  /** The small first line (`Packed`, `Not on this job`, `Can't go out`). */
  kicker: string;
  /** Tag and name. */
  headline: string;
  detail: string | null;
}

const MODE_DONE: Record<SmartScanMode, string> = { pick: "packed", loadout: "out", returns: "back", lookup: "packed" };

/** `13 of 22 packed` — the one progress line, by mode. Done = packed + out + back (a unit that left was packed). */
export function progressWords(p: SmartScanResult["progress"], mode: SmartScanMode): { done: number; total: number; text: string } {
  const done = mode === "loadout" ? p.out + p.back : mode === "returns" ? p.back : Math.min(p.total, p.packed + p.out + p.back);
  return { done, total: p.total, text: `${done} of ${p.total} ${MODE_DONE[mode]}` };
}

/** All packed: the Done card's trigger (To pick only, and only once there is gear on the job). */
export function pickDone(r: SmartScanResult, mode: SmartScanMode): boolean {
  return mode === "pick" && r.progress.total > 0 && r.progress.toPickLines === 0;
}

function lineDone(done: number, of: number, lineName: string): string {
  return `That's ${done} of ${of} ${lineName}${done >= of ? ", so the line is done." : "."}`;
}

type Words = { headline: string; name: string; job: string };
type Kind = SmartVerdict["kind"];
type CardFor<K extends Kind> = (v: Extract<SmartVerdict, { kind: K }>, w: Words) => SmartCard;

const card = (tone: CardTone, kicker: string, headline: string, detail: string | null): SmartCard => ({ tone, kicker, headline, detail });

function alreadyCard(v: Extract<SmartVerdict, { kind: "already" }>, w: Words): SmartCard {
  if (v.state === "out") return card("info", "Already out", w.headline, `${v.lineName} is out on this job.`);
  if (v.state === "back") return card("info", "Back in", w.headline, `${v.lineName} came back from this job.`);
  const into = v.caseLabel ? `Into case ${v.caseLabel}. ` : "";
  return card("success", "Packed", w.headline, `${into}${lineDone(v.done, v.of, v.lineName)}`);
}

function notOnJobCard(v: Extract<SmartVerdict, { kind: "not_on_job" }>, w: Words): SmartCard {
  if (v.reason === "full") return card("warning", "Not needed", w.headline, "This job already has every one it asks for.");
  return card("warning", "Not on this job", w.headline, v.asks ? `${w.job} asks for ${v.asks}, not ${w.name}.` : "This job doesn't ask for it.");
}

function guardCard(v: Extract<SmartVerdict, { kind: "guard" }>, w: Words): SmartCard {
  const tag = v.parentTag;
  return v.guard === "kit_member"
    ? card("warning", "Part of a kit", w.headline, tag ? `Scan the kit, ${tag}.` : "Scan its kit.")
    : card("warning", "Goes with its parent", w.headline, tag ? `Scan ${tag}; it travels with it.` : "Scan its parent; it travels with it.");
}

function infoCard(v: Extract<SmartVerdict, { kind: "info" }>, w: Words): SmartCard {
  const first = v.activity[0];
  if (!first) return card("info", "Look up", w.headline, "Not on a job right now.");
  const verb = first.state === "out" ? "Out on" : first.state === "packed" ? "Packed for" : "To pick for";
  return card("info", "Look up", w.headline, `${verb} #${first.projectNumber} ${first.projectName}.`);
}

const CARDS: { [K in Kind]: CardFor<K> } = {
  unknown: (_v, w) => card("error", "Not one of our tags", w.headline, "Check the label, or type the tag."),
  pack: (v, w) => card("neutral", "Packing", w.headline, `${v.lineName}: ${v.done} of ${v.of} so far.`),
  already: alreadyCard,
  not_on_job: notOnJobCard,
  blocked: (v, w) => card("error", "Can't go out", w.headline, v.words),
  guard: guardCard,
  kit: (v, w) => v.onJob
    ? card("neutral", "Kit", w.headline, "Its contents are checked on the job list.")
    : card("warning", "Not on this job", w.headline, "This job doesn't ask for this kit."),
  case: (v, w) => card("info", v.sealed ? "Case · sealed" : "Case opened", w.headline, `Scans now pack into ${v.label}. ${v.packed} of ${v.expected} already scanned in.`),
  deploy: (v, w) => card("neutral", "Loading out", w.headline, `${v.lineName} is prepped and goes on the truck.`),
  not_ready: (v, w) => card("warning", "Not prepped yet", w.headline, `${v.lineName} hasn't been packed, so it can't load out.`),
  return: (v, w) => card("neutral", "Receiving", w.headline, `${v.lineName} is out on this job.`),
  info: infoCard,
};

/** The card for the last scan, or null before any (the Ready state). */
export function smartCard(r: SmartScanResult, projectNumber: string | null): SmartCard | null {
  const id = r.identity;
  if (!id) return null;
  const w: Words = {
    headline: id.kind === "unknown" ? id.tag : `${id.tag} · ${id.name}`,
    name: id.name,
    job: projectNumber ? `#${projectNumber}` : "This job",
  };
  return (CARDS[r.verdict.kind] as CardFor<Kind>)(r.verdict as never, w);
}
