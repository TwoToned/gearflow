import { describe, it, expect } from "vitest";
import {
  formatCurrency,
  formatDate,
  formatDateDayMonth,
  formatDateInTimezone,
  documentDueDateText,
  formatDateLong,
  formatDateWithTime,
  formatMonthYear,
  formatTime,
  formatNumber,
  formatWeekdayDayMonth,
  weekdayLabels,
  formatLabel,
  roundCurrency,
  formatConfigFromOrgSettings,
  DEFAULT_FORMAT_CONFIG,
} from "./formatters";

describe("short months are three letters in English", () => {
  it("June, July and Sept print as Jun, Jul and Sep, like every other month (en-AU)", () => {
    const au = { locale: "en-AU", currency: "AUD" };
    expect(formatDateDayMonth(new Date(2026, 5, 7), au)).toBe("7 Jun");
    expect(formatDateDayMonth(new Date(2026, 6, 20), au)).toBe("20 Jul");
    expect(formatDateDayMonth(new Date(2026, 8, 11), au)).toBe("11 Sep");
    expect(formatDateDayMonth(new Date(2026, 1, 10), au)).toBe("10 Feb");
    expect(formatDate(new Date(2026, 8, 11), au)).toBe("11 Sep 2026");
    expect(formatWeekdayDayMonth(new Date(2026, 5, 7), au)).toMatch(/7 Jun$/);
  });
});

describe("formatCurrency", () => {
  it('cents: "whenNeeded" prints whole dollars unless the amount has cents', () => {
    expect(formatCurrency(1800, undefined, { cents: "whenNeeded" })).toBe("$1,800");
    expect(formatCurrency(37.5, undefined, { cents: "whenNeeded" })).toBe("$37.50");
    expect(formatCurrency(-12.5, undefined, { cents: "whenNeeded" })).toMatch(/12\.50/);
    expect(formatCurrency(37.5, undefined, { cents: false })).toBe("$38");
  });

  it("formats positive whole number", () => {
    expect(formatCurrency(1500)).toBe("$1,500.00");
  });

  it("formats zero", () => {
    expect(formatCurrency(0)).toBe("$0.00");
  });

  it("formats decimal value", () => {
    expect(formatCurrency(99.5)).toBe("$99.50");
  });

  it("formats negative value", () => {
    // en-AU locale places minus after currency symbol: $-250.00
    expect(formatCurrency(-250)).toBe("$-250.00");
  });

  it("returns em dash for null", () => {
    expect(formatCurrency(null)).toBe("\u2014");
  });

  it("returns em dash for undefined", () => {
    expect(formatCurrency(undefined)).toBe("\u2014");
  });

  it("formats large number with comma separators", () => {
    expect(formatCurrency(1234567.89)).toBe("$1,234,567.89");
  });

  it("rounds to 2 decimal places", () => {
    expect(formatCurrency(99.999)).toBe("$100.00");
  });

  it("pads single decimal place", () => {
    expect(formatCurrency(50.1)).toBe("$50.10");
  });
});

describe("formatCurrency — locale-aware (I2, #1081)", () => {
  it("defaults to the exact pre-#1081 AU behaviour when no config is passed", () => {
    expect(formatCurrency(1500)).toBe(formatCurrency(1500, DEFAULT_FORMAT_CONFIG));
  });

  it("renders GBP with the £ symbol", () => {
    expect(formatCurrency(1234.5, { locale: "en-GB", currency: "GBP" })).toBe("£1,234.50");
  });

  it("renders USD with the $ symbol", () => {
    expect(formatCurrency(1234.5, { locale: "en-US", currency: "USD" })).toBe("$1,234.50");
  });

  it("renders EUR with the € symbol, grouped per the locale (Ireland vs Germany)", () => {
    expect(formatCurrency(1234.5, { locale: "en-IE", currency: "EUR" })).toBe("€1,234.50");
    // German locale: decimal comma, thousands dot — the exact "1.234,56" case
    // that motivated keeping decimalSeparator locale-keyed, not currency-keyed.
    expect(formatCurrency(1234.5, { locale: "de-DE", currency: "EUR" })).toBe("€1.234,50");
  });

  it("falls back to the ISO code for an unrecognised currency rather than guessing a symbol", () => {
    expect(formatCurrency(10, { locale: "en-US", currency: "JPY" })).toBe("JPY 10.00");
  });

  it("still returns the em dash for null/undefined regardless of config", () => {
    expect(formatCurrency(null, { locale: "en-US", currency: "USD" })).toBe("—");
    expect(formatCurrency(undefined, { locale: "en-US", currency: "USD" })).toBe("—");
  });
});

describe("formatDate", () => {
  it("formats Date object", () => {
    const d = new Date("2024-07-15T00:00:00Z");
    const result = formatDate(d);
    // Accept locale-specific format — just verify it contains the parts
    expect(result).toMatch(/15/);
    expect(result).toMatch(/Jul/);
    expect(result).toMatch(/2024/);
  });

  it("formats date string", () => {
    const result = formatDate("2024-12-25");
    expect(result).toMatch(/25/);
    expect(result).toMatch(/Dec/);
    expect(result).toMatch(/2024/);
  });

  it("returns em dash for null", () => {
    expect(formatDate(null)).toBe("\u2014");
  });

  it("returns em dash for undefined", () => {
    expect(formatDate(undefined)).toBe("\u2014");
  });

  it("returns em dash for empty string", () => {
    expect(formatDate("")).toBe("\u2014");
  });
});

describe("formatDateInTimezone \u2014 org-timezone-pinned dates (#989 follow-up)", () => {
  it("prints the org-local calendar day, not the render host's own day", () => {
    // An invoice due date stamped as midnight in an AEST org (UTC+10) \u2014 the
    // exact shape `startOfDayInTimezone` produces in convex/invoicesWrites.ts.
    // In absolute time this is the previous day in UTC.
    const dueDateMs = Date.UTC(2026, 9, 2, 14, 0, 0); // 2026-10-02T14:00Z == 2026-10-03T00:00 AEST
    expect(formatDateInTimezone(new Date(dueDateMs), "Australia/Sydney")).toBe("3 Oct 2026");
    // The bug this replaces: formatting the same instant with no timezone
    // pins it to the render host's own clock \u2014 a UTC host prints the wrong,
    // earlier day for exactly this instant.
    expect(formatDateInTimezone(new Date(dueDateMs), "UTC")).toBe("2 Oct 2026");
  });

  it("falls back to formatDate's exact behaviour when no timezone is given", () => {
    const d = new Date("2024-07-15T00:00:00Z");
    expect(formatDateInTimezone(d, undefined)).toBe(formatDate(d));
  });

  it("still returns the em dash for null/undefined/empty", () => {
    expect(formatDateInTimezone(null, "Australia/Sydney")).toBe("\u2014");
    expect(formatDateInTimezone(undefined, "Australia/Sydney")).toBe("\u2014");
    expect(formatDateInTimezone("", "Australia/Sydney")).toBe("\u2014");
  });
});

describe("formatDate \u2014 locale-aware (I2, #1081)", () => {
  it("defaults to the exact pre-#1081 AU behaviour when no config is passed", () => {
    const d = new Date("2024-07-15T00:00:00Z");
    expect(formatDate(d)).toBe(formatDate(d, DEFAULT_FORMAT_CONFIG));
  });

  it("US locale renders month-first \u2014 the whole point of threading locale through", () => {
    const d = new Date("2024-07-15T00:00:00Z");
    const result = formatDate(d, { locale: "en-US", currency: "USD" });
    // en-US with {day, month: "short", year}: "Jul 15, 2024" \u2014 month before day.
    expect(result.indexOf("Jul")).toBeLessThan(result.indexOf("15"));
  });

  it("still returns the em dash for null/undefined/empty regardless of config", () => {
    const config = { locale: "en-US", currency: "USD" };
    expect(formatDate(null, config)).toBe("\u2014");
    expect(formatDate(undefined, config)).toBe("\u2014");
    expect(formatDate("", config)).toBe("\u2014");
  });
});

describe("formatConfigFromOrgSettings", () => {
  it("falls back to DEFAULT_FORMAT_CONFIG for an org with no country set", () => {
    expect(formatConfigFromOrgSettings({})).toEqual(DEFAULT_FORMAT_CONFIG);
    expect(formatConfigFromOrgSettings(null)).toEqual(DEFAULT_FORMAT_CONFIG);
    expect(formatConfigFromOrgSettings(undefined)).toEqual(DEFAULT_FORMAT_CONFIG);
  });

  it("derives locale + currency from the country table", () => {
    expect(formatConfigFromOrgSettings({ country: "GB" })).toEqual({ locale: "en-GB", currency: "GBP" });
    expect(formatConfigFromOrgSettings({ country: "US" })).toEqual({ locale: "en-US", currency: "USD" });
  });

  it("an explicit settings.currency overrides the country default currency, keeping its locale", () => {
    // An IE org that's been manually set to bill in USD, say \u2014 locale stays
    // Ireland's (date order etc.), only the currency symbol changes.
    expect(formatConfigFromOrgSettings({ country: "IE", currency: "USD" })).toEqual({
      locale: "en-IE",
      currency: "USD",
    });
  });

  it("falls back to DEFAULT_FORMAT_CONFIG for an unknown country code", () => {
    expect(formatConfigFromOrgSettings({ country: "ZZ" })).toEqual(DEFAULT_FORMAT_CONFIG);
  });
});

describe("named date-format roles (I3, #1082)", () => {
  const d = new Date("2024-07-15T14:32:00Z");

  it("formatDateDayMonth omits the year", () => {
    expect(formatDateDayMonth(d)).not.toMatch(/2024/);
    expect(formatDateDayMonth(d)).toMatch(/15/);
    const us = formatDateDayMonth(d, { locale: "en-US", currency: "USD" });
    // US month-first: "Jul" precedes "15".
    expect(us.indexOf("Jul")).toBeLessThan(us.indexOf("15"));
  });

  it("formatDateLong includes the weekday and always includes the year", () => {
    const result = formatDateLong(d);
    expect(result).toMatch(/Monday/);
    expect(result).toMatch(/15/);
    expect(result).toMatch(/2024/);
  });

  it("formatDateWithTime is pinned to a 24-hour clock regardless of locale", () => {
    // 14:32 UTC — never rendered as "2:32 PM" even for en-US, which
    // defaults to 12-hour without an explicit hour12 override.
    expect(formatDateWithTime(d)).toMatch(/14:32/);
    expect(formatDateWithTime(d, { locale: "en-US", currency: "USD" })).toMatch(/14:32/);
    expect(formatDateWithTime(d)).not.toMatch(/pm|PM/);
  });

  it("formatMonthYear has no day", () => {
    const result = formatMonthYear(d);
    expect(result).not.toMatch(/15/);
    expect(result).toMatch(/2024/);
    expect(result).toMatch(/Jul/); // substring of "July" too
  });

  it("every role returns the em dash for null/undefined, matching formatDate", () => {
    for (const fn of [formatDateDayMonth, formatDateLong, formatDateWithTime, formatMonthYear]) {
      expect(fn(null)).toBe("—");
      expect(fn(undefined)).toBe("—");
    }
  });

  it("every role accepts a string date the same way formatDate does", () => {
    expect(formatDateDayMonth("2024-12-25")).toMatch(/25/);
    expect(formatMonthYear("2024-12-25")).toMatch(/2024/);
  });
});

describe("formatLabel", () => {
  it("converts SCREAMING_SNAKE_CASE to Title Case", () => {
    expect(formatLabel("CHECKED_OUT")).toBe("Checked Out");
  });

  it("converts single word", () => {
    expect(formatLabel("ENQUIRY")).toBe("Enquiry");
  });

  it("handles multiple underscores", () => {
    expect(formatLabel("DRY_HIRE_EXTENDED")).toBe("Dry Hire Extended");
  });

  it("handles already-lowercase input", () => {
    expect(formatLabel("daily")).toBe("Daily");
  });

  it("handles empty string", () => {
    expect(formatLabel("")).toBe("");
  });
});

describe("roundCurrency", () => {
  it("rounds to 2 decimal places", () => {
    expect(roundCurrency(10.255)).toBe(10.26);
  });

  it("preserves exact 2 decimal values", () => {
    expect(roundCurrency(99.99)).toBe(99.99);
  });

  it("rounds down when appropriate", () => {
    expect(roundCurrency(10.254)).toBe(10.25);
  });

  it("handles zero", () => {
    expect(roundCurrency(0)).toBe(0);
  });

  it("handles negative values", () => {
    expect(roundCurrency(-5.555)).toBe(-5.55);
  });

  it("handles whole numbers", () => {
    expect(roundCurrency(100)).toBe(100);
  });

  it("handles very small fractions", () => {
    expect(roundCurrency(0.001)).toBe(0);
  });

  it("handles floating point edge case (0.1 + 0.2)", () => {
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);
  });
});

describe("documentDueDateText \u2014 invoice-only due date", () => {
  const due = new Date("2026-10-02T14:00:00.000Z");
  it("prints the org-timezone day for an invoice", () => {
    expect(documentDueDateText("invoice", due, "Australia/Sydney")).toBe("3 Oct 2026");
  });
  it("prints nothing for a quote (it has an expiry, not a due date)", () => {
    expect(documentDueDateText("quote", due, "Australia/Sydney")).toBe("");
  });
});

describe("weekdayLabels — calendar header follows the org's week start (I6)", () => {
  it("starts on Monday for weekStartsOn 1 and Sunday for 0", () => {
    const mon = weekdayLabels(1);
    const sun = weekdayLabels(0);
    expect(mon).toHaveLength(7);
    expect(mon[0]).toMatch(/^Mon/);
    expect(mon[6]).toMatch(/^Sun/);
    expect(sun[0]).toMatch(/^Sun/);
    expect(sun[6]).toMatch(/^Sat/);
  });

  it("is the same seven days in a different rotation", () => {
    expect([...weekdayLabels(0)].sort()).toEqual([...weekdayLabels(1)].sort());
  });

  it("localises the names to the org locale", () => {
    const de = weekdayLabels(1, { locale: "de-DE", currency: "EUR" });
    expect(de[0]).toMatch(/^Mo/);
    expect(de[6]).toMatch(/^So/);
  });
});

describe("timezone-pinned day roles + number/time roles (locale ratchet)", () => {
  const ms = Date.UTC(2024, 6, 14, 20, 0); // 14 Jul 20:00 UTC = 15 Jul in Sydney
  const US = { locale: "en-US", currency: "USD" };

  it("default config reproduces the old hard-coded en-AU output, with the month cut to three letters", () => {
    // The one deliberate change since: en-AU's four-letter `July` / `June` / `Sept` print as `Jul` / `Jun` / `Sep`.
    const three = (s: string) => s.replace(/\b(June|July|Sept)\b/, (m) => m.slice(0, 3));
    expect(formatDateDayMonth(ms, DEFAULT_FORMAT_CONFIG, "UTC")).toBe(
      three(new Date(ms).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" })),
    );
    expect(formatWeekdayDayMonth(ms, DEFAULT_FORMAT_CONFIG, "UTC")).toBe(
      three(new Date(ms).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })),
    );
    expect(formatDateDayMonth(ms)).toBe(three(new Date(ms).toLocaleDateString("en-AU", { day: "numeric", month: "short" })));
    expect(formatNumber(1234567)).toBe((1234567).toLocaleString("en-AU"));
    expect(formatNumber(1234.5, DEFAULT_FORMAT_CONFIG, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).toBe("1,234.50");
  });

  it("pins the calendar day to the given zone", () => {
    expect(formatDateDayMonth(ms, DEFAULT_FORMAT_CONFIG, "UTC")).toMatch(/^14 Jul/);
    expect(formatDateDayMonth(ms, DEFAULT_FORMAT_CONFIG, "Australia/Sydney")).toMatch(/^15 Jul/);
    expect(formatDateDayMonth(ms, DEFAULT_FORMAT_CONFIG, null)).toBeTruthy();
  });

  it("follows the org locale", () => {
    expect(formatDateDayMonth(ms, US, "UTC")).toMatch(/^Jul\w* 14$/);
    expect(formatNumber(1234567, { locale: "de-DE", currency: "EUR" })).toBe("1.234.567");
  });

  it("formatTime prints hour:minute; null prints an em dash", () => {
    expect(formatTime(Date.UTC(2024, 6, 14, 14, 5), { locale: "en-GB", currency: "GBP" })).toMatch(/\d{1,2}:\d{2}/);
    expect(formatTime(null)).toBe("\u2014");
    expect(formatNumber(null)).toBe("\u2014");
  });
});

describe("formatWeekdayDay", () => {
  it("is formatWeekdayDayMonth with the month cut out, punctuation kept", async () => {
    const { formatWeekdayDay, formatWeekdayDayMonth } = await import("./formatters");
    const d = new Date(2026, 11, 4);
    const full = formatWeekdayDayMonth(d);
    expect(formatWeekdayDay(d)).toBe(full.replace(/\s*Dec\.?$/, ""));
    expect(formatWeekdayDay(d, { ...DEFAULT_FORMAT_CONFIG, locale: "en-US" })).toBe("Fri, 4");
  });
});
