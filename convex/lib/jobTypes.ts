/**
 * Job TYPES (Dry hire, Wet hire, …) — the ONE definition of the list each org picks a job's type from.
 *
 * Every org starts with the nine BUILT-IN types below. An org's `jobTypes` rows hold ONLY what differs:
 *  - a built-in key with a row = that built-in renamed and/or removed (an override);
 *  - any other key = a type the org added (`custom_<cuid>`).
 * Absent = the built-in default, so no seeding and no backfill.
 *
 * A job stores the type's KEY (`projects.type`), never its label: a rename changes every job, template,
 * paperwork rule and WooCommerce default at once with nothing to migrate. "Remove" ARCHIVES the type: it
 * leaves the pickers, but a job that already has it keeps it and still prints its label.
 *
 * Pure (no Convex ctx), so `src/` imports it too; the ctx reads + the write gate are in `jobTypesRead.ts`.
 */

/** The built-in types in their shipped order (the keys are stored on jobs: never rename a key). */
export const BUILTIN_JOB_TYPES = [
  { key: "DRY_HIRE", label: "Dry hire" },
  { key: "WET_HIRE", label: "Wet hire" },
  { key: "INSTALLATION", label: "Installation" },
  { key: "TOUR", label: "Tour" },
  { key: "CORPORATE", label: "Corporate" },
  { key: "THEATRE", label: "Theatre" },
  { key: "FESTIVAL", label: "Festival" },
  { key: "CONFERENCE", label: "Conference" },
  { key: "OTHER", label: "Other" },
] as const;

export type BuiltinJobTypeKey = (typeof BUILTIN_JOB_TYPES)[number]["key"];

/** The type a new job starts on when the org has not removed it. */
export const DEFAULT_JOB_TYPE: BuiltinJobTypeKey = "OTHER";

export const JOB_TYPE_LABEL_MAX = 40;
/** Bound on the rows one org may hold (custom types + overrides), so every read is bounded. */
export const MAX_JOB_TYPE_ROWS = 100;
/** A key a job stores: a built-in key, or `custom_` + a client-minted cuid. */
export const JOB_TYPE_KEY_MAX = 64;
const CUSTOM_KEY = /^custom_[a-z0-9]{8,40}$/;

const BUILTIN_KEYS: ReadonlySet<string> = new Set(BUILTIN_JOB_TYPES.map((t) => t.key));
const BUILTIN_LABEL: ReadonlyMap<string, string> = new Map(BUILTIN_JOB_TYPES.map((t) => [t.key, t.label]));

export const isBuiltinJobType = (key: string): key is BuiltinJobTypeKey => BUILTIN_KEYS.has(key);
export const isCustomJobTypeKey = (key: string): boolean => CUSTOM_KEY.test(key);

/** The stored shape the resolver reads (a `jobTypes` row's own fields). */
export interface JobTypeRow {
  key: string;
  label?: string;
  archived?: boolean;
  createdAt?: number;
}

export interface JobType {
  key: string;
  label: string;
  /** Removed: absent from the pickers, still printed on the jobs that have it. */
  archived: boolean;
  builtin: boolean;
}

/**
 * The org's whole list: built-ins in shipped order (with any override applied), then the org's own types
 * oldest first. A custom row with no label is skipped (never a blank option).
 */
export function resolveJobTypes(rows: readonly JobTypeRow[]): JobType[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const builtins = BUILTIN_JOB_TYPES.map(({ key, label }) => {
    const o = byKey.get(key);
    return { key, label: o?.label || label, archived: o?.archived === true, builtin: true };
  });
  const custom = rows
    .filter((r) => !isBuiltinJobType(r.key) && !!r.label)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
    .map((r) => ({ key: r.key, label: r.label!, archived: r.archived === true, builtin: false }));
  return [...builtins, ...custom];
}

/**
 * The words for a stored key: the org's label when the list is known, else the built-in default, else a
 * neutral fallback (a custom key's cuid is never printed).
 */
export function jobTypeLabel(key: string | null | undefined, types?: readonly JobType[]): string | undefined {
  if (!key) return undefined;
  const found = types?.find((t) => t.key === key);
  if (found) return found.label;
  return BUILTIN_LABEL.get(key) ?? (isCustomJobTypeKey(key) ? "Custom type" : key);
}

/** The type a NEW job starts on: `Other` while it is in the list, else the first type still in it. */
export function defaultJobTypeKey(types: readonly JobType[]): string | undefined {
  const active = types.filter((t) => !t.archived);
  return (active.find((t) => t.key === DEFAULT_JOB_TYPE) ?? active[0])?.key;
}

/** A label as stored: trimmed, inner whitespace collapsed. */
export const normaliseJobTypeLabel = (label: string): string => label.trim().replace(/\s+/g, " ");

/** Why a label can't be used (`null` = fine). Two types still in the list never share a label (case-insensitive). */
export function jobTypeLabelProblem(label: string, types: readonly JobType[], selfKey?: string): string | null {
  if (label.length === 0) return "A type needs a name.";
  if (label.length > JOB_TYPE_LABEL_MAX) return `A type's name is at most ${JOB_TYPE_LABEL_MAX} characters.`;
  const lower = label.toLowerCase();
  const clash = types.find((t) => t.key !== selfKey && !t.archived && t.label.toLowerCase() === lower);
  return clash ? `There is already a type called ${clash.label}.` : null;
}
