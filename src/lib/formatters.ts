/**
 * Shared formatting utilities. Use these instead of defining inline formatters.
 *
 * `formatCurrency`/`formatDate` take an OPTIONAL `FormatConfig` (I2, #1081) \u2014
 * omit it and you get the exact pre-#1081 AU behaviour (the "un-themed
 * fallback" every one of the 241 pre-existing call sites keeps getting for
 * free, byte-for-byte, until it's migrated). Pass one \u2014 via `useFormatters()`
 * client-side (`format-provider.tsx`) or `formatConfigFromOrgSettings()`
 * server/PDF-side \u2014 to render in the org's own country/currency instead.
 * Never add a second currency-formatting helper anywhere else (R-3.1) \u2014
 * extend this module's config surface instead.
 */
import { getCountry } from "./countries";
import type { OrgSettings } from "./org-settings-types";

export interface FormatConfig {
  /** BCP-47 locale tag \u2014 drives date order, decimal separator and number
   *  grouping via `Intl`. */
  locale: string;
  /** ISO 4217 currency code \u2014 drives the printed symbol. */
  currency: string;
}

/** The pre-#1081 hardcoded behaviour, kept as the explicit default so an
 *  org with no country configured yet (or a caller that hasn't threaded a
 *  config through) renders exactly as it always has. */
export const DEFAULT_FORMAT_CONFIG: FormatConfig = { locale: "en-AU", currency: "AUD" };

/** Currency symbols for the launch markets + the two M7-deferred EU rows
 *  (`countries.ts`). An unrecognised code (a currency the country table
 *  doesn't cover yet) falls back to the ISO code itself rather than
 *  guessing a symbol. */
const CURRENCY_SYMBOLS: Record<string, string> = {
  AUD: "$",
  NZD: "$",
  GBP: "\u00a3",
  USD: "$",
  EUR: "\u20ac",
};

function currencySymbol(currency: string): string {
  return CURRENCY_SYMBOLS[currency] ?? `${currency} `;
}

/** Derive a `FormatConfig` from an org's settings \u2014 `settings.country` (via
 *  the I1 country table) supplies the default locale/currency;
 *  `settings.currency` (an existing, previously-unread field) overrides just
 *  the currency when an operator has explicitly set one. No country on the
 *  org yet (not onboarded through the wizard) \u2192 `DEFAULT_FORMAT_CONFIG`, the
 *  same AU behaviour every screen already renders today. */
export function formatConfigFromOrgSettings(settings: OrgSettings | null | undefined): FormatConfig {
  const country = getCountry(settings?.country);
  return {
    locale: country?.locale ?? DEFAULT_FORMAT_CONFIG.locale,
    currency: settings?.currency || country?.currency || DEFAULT_FORMAT_CONFIG.currency,
  };
}

/** How many cents a figure prints: `false` none, `true`/absent two, `"whenNeeded"` two only when it has cents. */
export type CentsMode = boolean | "whenNeeded";

function centsDigits(value: number, mode: CentsMode | undefined): number {
  if (mode === "whenNeeded") return Math.round(value * 100) % 100 === 0 ? 0 : 2;
  return mode === false ? 0 : 2;
}

export function formatCurrency(
  value: number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  /** `cents: false` prints whole dollars (`$23,880`) for lists (playbook §3.7);
   *  cents stay the default for finance documents and inline editors.
   *  `cents: "whenNeeded"` prints whole dollars unless the amount has cents (`$1,800`, `$37.50`): a surface
   *  that shows cents beside it (the Equipment tab's unit prices) must never round a total to a figure
   *  its own row contradicts. */
  opts: { cents?: CentsMode } = {},
): string {
  if (value == null) return "\u2014";
  const symbol = currencySymbol(config.currency);
  const digits = centsDigits(Number(value), opts.cents);
  return `${symbol}${Number(value).toLocaleString(config.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function formatDateWithOptions(
  date: string | Date | null | undefined,
  config: FormatConfig,
  options: Intl.DateTimeFormatOptions,
): string {
  if (!date) return "\u2014";
  const d = typeof date === "string" ? new Date(date) : date;
  if (options.month !== "short" || !/^en\b/i.test(config.locale)) return d.toLocaleDateString(config.locale, options);
  return new Intl.DateTimeFormat(config.locale, options)
    .formatToParts(d)
    .map((p) => (p.type === "month" ? threeLetterMonth(p.value) : p.value))
    .join("");
}

/**
 * English short months are three letters, every month: en-AU abbreviates `June`, `July` and `Sept` (4) beside
 * `Jun`'s neighbours `May`, `Aug` (3), so a column read `7 June` over `26 Oct`. Other languages keep the locale's form.
 */
function threeLetterMonth(month: string): string {
  return month.replace(/\.$/, "").slice(0, 3);
}

/** The "short" date role \u2014 day, short month, year (e.g. AU "15 Jul 2024",
 *  US "Jul 15, 2024"). Original `formatDate`; unchanged signature/behaviour. */
export function formatDate(
  date: string | Date | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date, config, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Same "short" role as `formatDate`, pinned to an explicit IANA `timezone`
 * instead of the render host's system default. For a date that was RESOLVED
 * as a calendar day in the org's own timezone (a stamped `invoiceDueDate`/
 * `quoteValidUntil`/`documentDate` — see `computeValidUntil`/
 * `startOfDayInTimezone` in convex/lib/quoteDates.ts), formatting with no
 * timezone uses whatever timezone the PDF render happened to run in (the
 * deploy container, UTC by default) — which silently prints the wrong day
 * whenever that differs from the org's timezone (e.g. an AEST org's "3 Oct
 * 00:00" invoice due date is "2 Oct 14:00" UTC, and `formatDate` on a UTC
 * host would print "2 Oct"). `timezone` undefined falls back to the exact
 * `formatDate` behaviour (Intl treats an undefined `timeZone` as "system
 * default").
 */
export function formatDateInTimezone(
  date: string | Date | null | undefined,
  timezone: string | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date, config, { day: "numeric", month: "short", year: "numeric", timeZone: timezone });
}

/**
 * The printed "Due Date" for a finance document. Invoice-only: a quote carries
 * an expiry (`quote_valid_until`), never a due date, so every other doc type
 * gets `""` (which the renderers treat as "print nothing").
 */
export function documentDueDateText(
  docType: string,
  dueDate: string | Date | null | undefined,
  timezone: string | undefined,
): string {
  return docType === "invoice" ? formatDateInTimezone(dueDate, timezone) : "";
}

/**
 * I3 (#1082) \u2014 named date-format ROLES, built on the one shared
 * `formatDateWithOptions` implementation, so a display date is one of a
 * small closed set of locale-correct shapes instead of an ad-hoc inline
 * `date-fns format(date, "\u2026")` string. Before this, the app used both
 * day-first ("d MMM") and month-first ("MMM d, yyyy") for what was
 * conceptually the same kind of date field, AT THE SAME (AU) LOCALE \u2014 a
 * consolidation bug independent of internationalisation, which gets worse
 * per country. `"yyyy-MM-dd"`/`"yyyy-MM"` MACHINE formats (keys, query
 * params, filenames, ical) are correctly locale-independent and are not
 * migrated to a role \u2014 those are a different concern from a display date.
 */

/** No year \u2014 a compact range/relative label (e.g. AU "15 Jul", US "Jul 15"). */
export function formatDateDayMonth(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  /** IANA zone (or "UTC") the calendar day is resolved in; omitted = the host's zone. */
  timeZone?: string | null,
): string {
  return formatDateWithOptions(date == null ? date : new Date(date), config, {
    day: "numeric",
    month: "short",
    timeZone: timeZone ?? undefined,
  });
}

/** Short weekday only \u2014 a near-term time label (e.g. "Tue" in `Truck Tue 06:30`). */
export function formatWeekday(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date == null ? date : new Date(date), config, { weekday: "short" });
}

/** Short weekday + day + short month, no year (e.g. AU "Tue 17 Nov"). */
export function formatWeekdayDayMonth(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  /** IANA zone (or "UTC") the calendar day is resolved in; omitted = the host's zone. */
  timeZone?: string | null,
): string {
  return formatDateWithOptions(date == null ? date : new Date(date), config, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timeZone ?? undefined,
  });
}

/** Long weekday + day + long month, no year (AU "Friday 11 December"): a page header's "today" (Home). */
export function formatWeekdayLongDayMonth(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date == null ? date : new Date(date), config, { weekday: "long", day: "numeric", month: "long" });
}

/**
 * The day number and the short month as two strings (AU `{ day: "31", month: "Dec" }`), for a stacked date block
 * (Home's Next rows). Cut from the SAME locale parts `formatDateDayMonth` prints, so the block and a range agree.
 */
export function formatDayMonthParts(
  date: string | Date | number,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): { day: string; month: string } {
  const parts = new Intl.DateTimeFormat(config.locale, { day: "numeric", month: "short" }).formatToParts(new Date(date));
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  return { day, month: /^en\b/i.test(config.locale) ? threeLetterMonth(month) : month };
}

/**
 * Short weekday + day with the month dropped (AU "Fri, 4"): the start of a same-month range that ends in
 * `formatWeekdayDayMonth` ("Fri, 4 – Sat, 5 Dec"). Cut from the SAME locale pattern, so both ends punctuate alike
 * (a hand-built `Fri 4` next to the locale's `Sat, 5 Dec` did not).
 */
export function formatWeekdayDay(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  if (date == null) return "\u2014";
  const parts = new Intl.DateTimeFormat(config.locale, { weekday: "short", day: "numeric", month: "short" }).formatToParts(new Date(date));
  const m = parts.findIndex((p) => p.type === "month");
  if (m < 0) return parts.map((p) => p.value).join("");
  // Drop the month and the one separator that joins it to its neighbour (before it when it is last).
  const sep = m === parts.length - 1 ? m - 1 : m + 1;
  return parts
    .filter((p, i) => i !== m && !(i === sep && p.type === "literal"))
    .map((p) => p.value)
    .join("")
    .trim();
}

/** Clock time only (e.g. AU "2:30 pm", or "14:30" for a 24-hour locale): the
 *  hour/minute part of a timestamp, in the org's locale. */
export function formatTime(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  opts: { hour?: "numeric" | "2-digit" } = {},
): string {
  if (date == null) return "\u2014";
  return new Date(date).toLocaleTimeString(config.locale, { hour: opts.hour ?? "numeric", minute: "2-digit" });
}

/** A plain number with the org locale's digit grouping (AU "12,345"). Counts and
 *  non-currency amounts; money goes through `formatCurrency`. */
export function formatNumber(
  value: number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  opts: Intl.NumberFormatOptions = {},
): string {
  if (value == null) return "\u2014";
  return Number(value).toLocaleString(config.locale, opts);
}

/** Weekday + full month + year \u2014 a page-header-style date (e.g. US "Monday,
 *  July 15, 2024"), always with the year (some pre-#1082 call sites dropped
 *  it inconsistently; the role always includes it). */
export function formatDateLong(
  date: string | Date | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date, config, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** The "short" role plus a 24-hour clock time (e.g. "15 Jul 2024, 14:32") —
 *  `hour12: false` pins the clock to 24-hour everywhere, matching the
 *  pre-#1082 `date-fns` `"HH:mm"` this replaces (date-fns's `HH` is always
 *  24-hour regardless of locale; `Intl`'s default isn't, so this is pinned
 *  explicitly rather than left to vary per locale). */
export function formatDateWithTime(
  date: string | Date | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date, config, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Clock time only, 24 hour (e.g. "09:14") \u2014 a transcript or feed row's mono time. */
export function formatClockTime(
  date: string | Date | number | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date == null ? date : new Date(date), config, { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** Month + year only \u2014 calendar headers (e.g. "July 2024"). */
export function formatMonthYear(
  date: string | Date | null | undefined,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
): string {
  return formatDateWithOptions(date, config, { month: "long", year: "numeric" });
}

/**
 * Short weekday names for a calendar header row, in the org's locale, ordered
 * from the org's first day of the week (`weekStartsOn`: 0 = Sunday, 1 =
 * Monday — the same value `useOrgWeekStartsOn()` returns and `date-fns`
 * takes). Derived with `Intl` from a fixed reference week, so the header can
 * never disagree with the day cells `startOfWeek(…, { weekStartsOn })` lays
 * out under it (I6, #1086).
 */
export function weekdayLabels(
  weekStartsOn: 0 | 1,
  config: FormatConfig = DEFAULT_FORMAT_CONFIG,
  weekday: "short" | "narrow" = "short",
): string[] {
  const fmt = new Intl.DateTimeFormat(config.locale, { weekday, timeZone: "UTC" });
  // 2024-07-07 is a Sunday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 6, 7 + weekStartsOn + i))));
}

export function formatLabel(value: string): string {
  return value
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}
