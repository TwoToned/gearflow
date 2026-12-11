/**
 * A keyboard event's `key`, lowercased — or `""` when the event has none.
 *
 * Chrome dispatches `keydown`/`keyup` with NO `key` when its password manager
 * or autofill fills a field (and some IME / virtual-keyboard paths do the
 * same), so `e.key.toLowerCase()` in a window-level shortcut listener throws
 * `TypeError: Cannot read properties of undefined (reading 'toLowerCase')`.
 * That exact crash took down `/projects/:id` four times in one session on
 * 2026-12-03 (PostHog error tracking, `job-header.tsx`'s `V` shortcut). Every
 * global shortcut listener reads the key through here; `""` matches no
 * shortcut, so a keyless event is simply ignored.
 */
export function eventKey(e: { key?: string | null }): string {
  return typeof e.key === "string" ? e.key.toLowerCase() : "";
}
