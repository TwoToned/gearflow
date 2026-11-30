#!/usr/bin/env bash
# Inline display-date-format ratchet (I3, #1082). Before this, `date-fns` `format(date, "…")`
# calls were scattered ad hoc across the app and CONTRADICTED each other at the same (AU)
# locale — both day-first ("d MMM") and month-first ("MMM d, yyyy") for what was conceptually
# the same kind of date field. `src/lib/formatters.ts` now has named roles (formatDate,
# formatDateDayMonth, formatDateLong, formatDateWithTime, formatMonthYear) built on `Intl`, so
# every display date should route through one of those instead of a new inline format string.
#
# The count of such inline calls MUST NOT grow. Fails CI if it does. When it drops (a call site
# gets migrated to a named role), lower the baseline to lock in the gain.
#
# Heuristic: a call to `format(x, "…")` whose format string contains a WORD-based date token
# (MMM/MMMM month name, EEE/EEEE weekday name) is a display format — the exact axis that
# flips order per locale. `"yyyy-MM-dd"` / `"yyyy-MM"` MACHINE formats (keys, query params,
# filenames, ical) use only numeric tokens and never match this pattern — correctly left alone,
# per #1082's own scope note. (Every current call site quotes its format string with double
# quotes, so the pattern only looks for those — a single-quoted/backtick one would need adding.)
set -euo pipefail
cd "$(dirname "$0")/.."

BASELINE_FILE=".date-format-ratchet-baseline"
PATTERN='format\([^)]*,[[:space:]]*"[^"]*(MMM|EEE)[^"]*"'
# Second axis (widened after #1447): a hard-coded or ambient locale — `toLocale(Date|Time)?String(`
# / `Intl.(DateTimeFormat|NumberFormat)(` whose first argument is a string-literal locale
# ("en-AU"), `undefined`, `[]`, or absent. Those render the same for every org instead of
# following the org's format settings (`useFormatters()` / `src/lib/formatters.ts`).
LOCALE_PATTERN='(toLocale(Date|Time)?String|Intl\.(DateTimeFormat|NumberFormat))\((\)|\[\]|undefined|"en(-[A-Za-z]+)?"|'"'"'en(-[A-Za-z]+)?'"'"')'
# `grep -c ... || true` (not `grep | wc -l`): under `pipefail`, a zero-match grep (exit 1)
# inside the pipeline would abort the script before it ever reports a 0 count.
count_matches() {
  local n
  n=$(grep -rInE "$1" src --include='*.ts' --include='*.tsx' 2>/dev/null \
    | grep -cE -v '\.test\.|\.spec\.|__tests__|src/lib/formatters\.ts' || true)
  echo "${n:-0}"
}
current=$(( $(count_matches "$PATTERN") + $(count_matches "$LOCALE_PATTERN") ))
baseline=$(cat "$BASELINE_FILE" 2>/dev/null || echo 0)

echo "inline display-date/locale-format count: current=$current baseline=$baseline"

if [ "$current" -gt "$baseline" ]; then
  echo "❌ Inline date/locale format calls grew ${baseline} -> ${current}. Route the new call(s)"
  echo "   through a named role in src/lib/formatters.ts (useFormatters() in components) instead of"
  echo "   a new format(x, \"…\") string or a hard-coded toLocale*String / Intl locale."
  exit 1
fi
if [ "$current" -lt "$baseline" ]; then
  echo "✅ Inline date/locale format calls dropped ${baseline} -> ${current}. Lock it in:"
  echo "   echo ${current} > ${BASELINE_FILE}"
fi
echo "✅ ratchet holds."
